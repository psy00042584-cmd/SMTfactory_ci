const SPOKEN_ATOM_NAMES = {
  ATOM004: "티에이치씨",
  ATOM003: "산소",
  ATOM001: "제논",
  ATOM002: "크립톤",
};

function formatSpokenProcName(procName) {
  return String(procName || "")
    .replace(/\bXe\b/gi, "제논")
    .replace(/\bKr\b/gi, "크립톤")
    .replace(/O₂|\bO2\b/gi, "산소")
    .replace(/\bTHC\b/gi, "티에이치씨");
}

function buildSpokenMessage(dangerAlerts, warningAlerts) {
  if (dangerAlerts.length > 0) {
    const specErrors = dangerAlerts.filter((a) => a.status === "spec_error");
    const exceeds = dangerAlerts.filter((a) => a.status === "danger");

    if (exceeds.length === 0 && specErrors.length > 0) {
      const first = specErrors[0];
      const procSpoken = formatSpokenProcName(first.procName);
      const atomSpoken = SPOKEN_ATOM_NAMES[first.atomCode] || formatSpokenProcName(first.atomName);
      const extra = specErrors.length > 1 ? " 외 " + (specErrors.length - 1) + "건" : "";
      return {
        severity: "danger",
        text: "규격 오류 경보. " + procSpoken + ", " + atomSpoken + " 상한 규격 미설정" + extra + ". 확인 바랍니다.",
      };
    }

    const head = dangerAlerts.slice(0, 2).map((item) => {
      const procSpoken = formatSpokenProcName(item.procName);
      const atomSpoken = SPOKEN_ATOM_NAMES[item.atomCode] || formatSpokenProcName(item.atomName);
      const kind = item.status === "spec_error" ? "규격 오류" : "부적합";
      return procSpoken + " " + atomSpoken + " " + kind;
    });
    const extra = dangerAlerts.length > 2 ? " 외 " + (dangerAlerts.length - 2) + "건" : "";
    return {
      severity: "danger",
      text: "긴급 경보 " + dangerAlerts.length + "건. " + head.join(", ") + extra + ". 즉시 확인 바랍니다.",
    };
  }

  if (warningAlerts.length > 0) {
    const head = warningAlerts.slice(0, 2).map((item) => {
      const procSpoken = formatSpokenProcName(item.procName);
      const atomSpoken = SPOKEN_ATOM_NAMES[item.atomCode] || formatSpokenProcName(item.atomName);
      return procSpoken + " " + atomSpoken;
    });
    const extra = warningAlerts.length > 2 ? " 외 " + (warningAlerts.length - 2) + "건" : "";
    return {
      severity: "warning",
      text: "주의 경보 " + warningAlerts.length + "건. " + head.join(", ") + extra + " 경고 구간입니다.",
    };
  }

  return null;
}

class PqmsAlarmAudioController {
  constructor() {
    this.audioCtx = null;
    this.isSequenceActive = false;
    this.currentSeverity = null;
    this.sequenceToken = 0;
    this.activeOscillators = new Set();
    this.pendingTimers = new Set();
    this.activeUtterance = null;
  }

  getAudioContext() {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.audioCtx || this.audioCtx.state === "closed") {
      this.audioCtx = new AudioCtx();
    }
    return this.audioCtx;
  }

  scheduleTimer(fn, delayMs) {
    const id = setTimeout(() => {
      this.pendingTimers.delete(id);
      fn();
    }, delayMs);
    this.pendingTimers.add(id);
  }

  clearAllTimers() {
    for (const id of this.pendingTimers) {
      clearTimeout(id);
    }
    this.pendingTimers.clear();
  }

  stopActiveOscillators() {
    for (const osc of this.activeOscillators) {
      try {
        osc.stop();
      } catch (_) {}
      try {
        osc.disconnect();
      } catch (_) {}
    }
    this.activeOscillators.clear();
  }

  isBusy() {
    return this.isSequenceActive;
  }

  unlock() {
    const ctx = this.getAudioContext();
    if (ctx && ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch (_) {}
    }
  }

  playConfirmationBeep() {
    const ctx = this.getAudioContext();
    if (!ctx) return;
    const schedule = () => {
      const now = ctx.currentTime;
      this.scheduleTone(ctx, 660, "sine", now, 0.08, 0.08);
      this.scheduleTone(ctx, 880, "sine", now + 0.09, 0.1, 0.08);
    };
    if (ctx.state === "suspended") {
      ctx.resume().then(schedule).catch(() => {});
    } else {
      schedule();
    }
  }

  scheduleTone(ctx, freqHz, type, startTime, durationSec, peakGain) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqHz, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(peakGain, startTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);

    this.activeOscillators.add(osc);
    osc.onended = () => {
      this.activeOscillators.delete(osc);
      try {
        osc.disconnect();
        gain.disconnect();
      } catch (_) {}
    };

    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.02);
  }

  playAlarmTone(severity) {
    const ctx = this.getAudioContext();
    if (!ctx) return 0;

    const schedule = () => {
      const now = ctx.currentTime;
      if (severity === "danger") {
        const pulses = [
          [0.0, 880, 0.14],
          [0.16, 660, 0.14],
          [0.34, 880, 0.14],
          [0.5, 660, 0.14],
          [0.68, 988, 0.18],
        ];
        for (const [offset, freq, dur] of pulses) {
          this.scheduleTone(ctx, freq, "triangle", now + offset, dur, 0.18);
        }
        return;
      }

      this.scheduleTone(ctx, 587.33, "sine", now, 0.16, 0.14);
      this.scheduleTone(ctx, 739.99, "sine", now + 0.2, 0.18, 0.14);
    };

    if (ctx.state === "suspended") {
      ctx.resume().then(schedule).catch(() => {});
    } else {
      schedule();
    }

    return severity === "danger" ? 920 : 460;
  }

  speakKorean(text, severity, token, onDone) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      onDone();
      return;
    }

    const synth = window.speechSynthesis;
    try {
      if (synth.speaking || synth.pending) {
        synth.cancel();
      }
    } catch (_) {}

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "ko-KR";
    utterance.rate = severity === "danger" ? 1.05 : 1.0;
    utterance.pitch = severity === "danger" ? 1.08 : 1.0;
    utterance.volume = 1.0;

    const voices = synth.getVoices();
    const koVoice = voices.find((v) => v.lang.toLowerCase().startsWith("ko"));
    if (koVoice) {
      utterance.voice = koVoice;
    }

    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      if (this.activeUtterance === utterance) {
        this.activeUtterance = null;
      }
      if (this.sequenceToken === token) {
        onDone();
      }
    };

    utterance.onend = settle;
    utterance.onerror = settle;
    this.activeUtterance = utterance;

    this.scheduleTimer(settle, 11000);

    try {
      synth.speak(utterance);
    } catch (_) {
      settle();
    }
  }

  triggerIfIdle(dangerAlerts, warningAlerts) {
    const msg = buildSpokenMessage(dangerAlerts, warningAlerts);
    if (!msg) return false;

    if (this.isSequenceActive) {
      if (this.currentSeverity === "warning" && msg.severity === "danger") {
        this.stop();
      } else {
        return false;
      }
    }

    this.isSequenceActive = true;
    this.currentSeverity = msg.severity;
    const token = ++this.sequenceToken;

    const finish = () => {
      if (this.sequenceToken !== token) return;
      this.clearAllTimers();
      this.isSequenceActive = false;
      this.currentSeverity = null;
    };

    const toneDurationMs = this.playAlarmTone(msg.severity);

    this.scheduleTimer(() => {
      if (this.sequenceToken !== token) return;
      this.speakKorean(msg.text, msg.severity, token, finish);
    }, toneDurationMs || 60);

    return true;
  }

  stop() {
    this.sequenceToken += 1;
    this.clearAllTimers();
    this.stopActiveOscillators();
    this.activeUtterance = null;
    this.isSequenceActive = false;
    this.currentSeverity = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch (_) {}
    }
  }
}

export const pqmsAlarmAudio = new PqmsAlarmAudioController();
