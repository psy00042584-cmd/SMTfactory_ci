import { pqmsAlarmAudio } from "../lib/alarm-audio.js";
import {
  DEFAULT_PROC_NAMES,
  PROCESS_ORDER,
  evaluateProcessAlarms,
  formatLocalDateTime,
  validateSettingsInput,
} from "../lib/domain.js";
import { apiFetch } from "../lib/api-client.js";
import {
  createLucideIcon,
  el,
  renderAlarmAudioIcon,
  renderThemeIcon,
  renderVisualThemeIcon,
  setValidationError,
  showToast,
} from "../lib/dom.js";
import { mountSharedSvgDefs } from "./SharedSvgDefs.js";
import { createProcessCard } from "./ProcessCard.js";
import { mountVerificationDrawer } from "./VerificationDrawer.js";

export function mountPqmsDashboard() {
  const state = {
    theme: "light",
    visualTheme: "elegant",
    alarmAudioEnabled: false,
    settings: { test_interval: 5000, refresh_interval: 5000, chart_x_cnt: 10 },
    specs: [],
    codeItems: [],
    seriesByProc: {},
    individualCache: {},
    collapsedProcs: {
      PROC001: false,
      PROC002: false,
      PROC003: false,
      PROC004: false,
      PROC005: false,
    },
    latestTimestamp: null,
    isLoading: true,
    storageError: null,
    specErrorActive: false,
    drawerOpen: false,
    busyAction: false,
    reducedMotion:
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  };

  const getState = () => state;
  const processCards = new Map();

  let tickTimerId = null;
  let pollTimerId = null;
  let drawerController = null;
  let lastAnnouncedBatchKey = "";

  function redrawAllCharts() {
    for (const card of processCards.values()) card.redraw();
  }

  function applyTheme(nextTheme) {
    state.theme = nextTheme;
    document.documentElement.classList.toggle("dark", nextTheme === "dark");
    document.documentElement.setAttribute("data-theme", nextTheme);
    try {
      localStorage.setItem("pqms-theme", nextTheme);
    } catch (_) {}
    renderThemeIcon(nextTheme);
    redrawAllCharts();
  }

  function syncAlarmAudio(dangerAlerts, warningAlerts) {
    if (
      state.visualTheme !== "field" ||
      !state.alarmAudioEnabled ||
      state.isLoading ||
      state.storageError
    ) {
      pqmsAlarmAudio.stop();
      lastAnnouncedBatchKey = "";
      return;
    }

    const alertTier =
      dangerAlerts.length > 0 ? "danger" : warningAlerts.length > 0 ? "warning" : "normal";
    const batchKey =
      (state.latestTimestamp || "none") +
      "|" +
      (state.specErrorActive ? "1" : "0") +
      "|" +
      state.visualTheme +
      "|" +
      (state.alarmAudioEnabled ? "1" : "0") +
      "|" +
      alertTier;

    if (lastAnnouncedBatchKey === batchKey) {
      return;
    }
    lastAnnouncedBatchKey = batchKey;

    if (dangerAlerts.length === 0 && warningAlerts.length === 0) {
      return;
    }

    pqmsAlarmAudio.triggerIfIdle(dangerAlerts, warningAlerts);
  }

  function renderPlantAlarmBanner() {
    const legendBar = document.getElementById("legendBar");
    const banner = document.getElementById("fieldAlarmBanner");
    if (!legendBar || !banner) return;

    if (state.visualTheme !== "field") {
      legendBar.classList.remove("hidden");
      banner.classList.add("hidden");
      banner.classList.remove("is-danger", "is-warning", "is-normal", "pqms-field-alarm-pulse");
      banner.textContent = "";
      syncAlarmAudio([], []);
      return;
    }

    legendBar.classList.add("hidden");
    banner.classList.remove("hidden", "is-danger", "is-warning", "is-normal", "pqms-field-alarm-pulse");
    banner.removeAttribute("role");
    banner.removeAttribute("aria-live");
    banner.textContent = "";

    const procNameMap = new Map();
    for (const m of state.codeItems) {
      if (m.code_group === "PROC") procNameMap.set(m.code, m.code_name);
    }

    const plantAlerts = [];
    if (!state.isLoading && !state.storageError) {
      for (const procCode of PROCESS_ORDER) {
        const procName = procNameMap.get(procCode) || DEFAULT_PROC_NAMES[procCode] || procCode;
        const procSeries = state.seriesByProc[procCode] || {};
        const collapsed = Boolean(state.collapsedProcs[procCode]);
        const alarmSeriesMap = collapsed
          ? procSeries
          : (state.individualCache[procCode] || procSeries);
        const summary = evaluateProcessAlarms(procCode, procName, state.specs, alarmSeriesMap);
        plantAlerts.push(...summary.alerts);
      }
    }

    const dangerAlerts = plantAlerts.filter(
      (a) => a.status === "danger" || a.status === "spec_error"
    );
    const warningAlerts = plantAlerts.filter((a) => a.status === "warning");

    if (dangerAlerts.length > 0) {
      banner.classList.add("is-danger", "pqms-field-alarm-pulse");
      banner.setAttribute("role", "alert");
      banner.setAttribute("aria-live", "assertive");

      const row = el("div", "field-alarm-row");
      const left = el("div", "field-alarm-left");

      const pill = el("span", "field-alarm-pill-danger pqms-field-beacon-pulse");
      pill.appendChild(createLucideIcon("alertCircle", 16));
      pill.appendChild(el("span", null, "긴급 이상 경보 " + dangerAlerts.length + "건"));
      left.appendChild(pill);

      const chips = el("div", "field-alarm-chips");
      for (const item of dangerAlerts.slice(0, 4)) {
        const suffix =
          item.result !== null && item.usl !== null && item.usl > 0
            ? " (" + Number(item.result).toFixed(1) + " > " + item.usl + ")"
            : "";
        chips.appendChild(
          el(
            "span",
            "field-alarm-chip-danger",
            "[" + item.procName + "] " + item.atomName + " · " + item.label + suffix
          )
        );
      }
      if (dangerAlerts.length > 4) {
        chips.appendChild(el("span", "field-alarm-cta", "외 " + (dangerAlerts.length - 4) + "건"));
      }
      if (warningAlerts.length > 0) {
        const subWarn = el("span", "field-alarm-sub-warning");
        subWarn.appendChild(createLucideIcon("alertTriangle", 12));
        subWarn.appendChild(el("span", null, "주의 " + warningAlerts.length + "건"));
        chips.appendChild(subWarn);
      }
      left.appendChild(chips);
      row.appendChild(left);
      row.appendChild(el("span", "field-alarm-cta", "즉시 공정 및 규격 확인 필요"));
      banner.appendChild(row);
      syncAlarmAudio(dangerAlerts, warningAlerts);
      return;
    }

    if (warningAlerts.length > 0) {
      banner.classList.add("is-warning");
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");

      const row = el("div", "field-alarm-row");
      const left = el("div", "field-alarm-left");

      const pill = el("span", "field-alarm-pill-warning");
      pill.appendChild(createLucideIcon("alertTriangle", 16));
      pill.appendChild(el("span", null, "주의 경보 " + warningAlerts.length + "건 (75~100% USL)"));
      left.appendChild(pill);

      const chips = el("div", "field-alarm-chips");
      for (const item of warningAlerts.slice(0, 4)) {
        const suffix =
          item.result !== null && item.usl !== null
            ? " (" + Number(item.result).toFixed(1) + " / " + item.usl + ")"
            : "";
        chips.appendChild(
          el("span", "field-alarm-chip-warning", "[" + item.procName + "] " + item.atomName + suffix)
        );
      }
      if (warningAlerts.length > 4) {
        chips.appendChild(el("span", "field-alarm-cta", "외 " + (warningAlerts.length - 4) + "건"));
      }
      left.appendChild(chips);
      row.appendChild(left);
      row.appendChild(el("span", "field-alarm-cta", "추이 감시 및 선제 점검 권고"));
      banner.appendChild(row);
      syncAlarmAudio(dangerAlerts, warningAlerts);
      return;
    }

    banner.classList.add("is-normal");
    const row = el("div", "field-alarm-row");
    const left = el("div", "legend-group");
    left.appendChild(createLucideIcon("shieldCheck", 16));
    left.appendChild(el("span", "legend-item", "전 공정 정상 운전 · 이상 경보 없음 (ISA-101 무채색 기준선)"));
    row.appendChild(left);

    const right = el("div", "legend-group");
    const itemNorm = el("span", "legend-item");
    itemNorm.appendChild(createLucideIcon("square", 12));
    itemNorm.appendChild(document.createTextNode("정상 (<75% USL)"));
    right.appendChild(itemNorm);

    const itemWarn = el("span", "legend-item");
    const warnBox = el("span", "field-legend-badge-warn");
    warnBox.appendChild(createLucideIcon("alertTriangle", 10));
    itemWarn.appendChild(warnBox);
    itemWarn.appendChild(document.createTextNode("경고 (75~100% USL)"));
    right.appendChild(itemWarn);

    const itemDanger = el("span", "legend-item");
    const dangerBox = el("span", "field-legend-badge-danger");
    dangerBox.appendChild(createLucideIcon("alertCircle", 10));
    itemDanger.appendChild(dangerBox);
    itemDanger.appendChild(document.createTextNode("부적합 (>USL / 규격오류)"));
    right.appendChild(itemDanger);

    right.appendChild(el("span", "mobile-scroll-hint", "← 좌우 스크롤 (5개 공정) →"));
    row.appendChild(right);
    banner.appendChild(row);
    syncAlarmAudio(dangerAlerts, warningAlerts);
  }

  function updateAlarmAudioBadge() {
    const badge = document.getElementById("alarmAudioBadge");
    if (badge) {
      badge.classList.toggle("hidden", !(state.visualTheme === "field" && state.alarmAudioEnabled));
    }
  }

  function applyVisualTheme(nextVisualTheme, notifyToast = false) {
    const isField = nextVisualTheme === "field";
    state.visualTheme = isField ? "field" : "elegant";
    document.documentElement.classList.toggle("pqms-field", isField);
    document.documentElement.setAttribute("data-visual-theme", state.visualTheme);
    try {
      localStorage.setItem("pqms-visual-theme", state.visualTheme);
    } catch (_) {}
    const alarmBtn = document.getElementById("alarmAudioToggleBtn");
    if (alarmBtn) {
      alarmBtn.classList.toggle("hidden", !isField);
    }
    if (!isField) {
      state.alarmAudioEnabled = false;
      try {
        localStorage.removeItem("pqms-alarm-audio-enabled");
      } catch (_) {}
      pqmsAlarmAudio.stop();
      lastAnnouncedBatchKey = "";
      renderAlarmAudioIcon(false);
    }
    const badge = document.getElementById("fieldModeBadge");
    if (badge) badge.classList.toggle("hidden", !isField);
    updateAlarmAudioBadge();
    renderVisualThemeIcon(state.visualTheme);
    renderPlantAlarmBanner();
    redrawAllCharts();
    if (notifyToast) {
      showToast(
        "success",
        isField
          ? "현장 테마(ISA-101 고시인성 이상인지 HMI)로 전환되었습니다."
          : "일반 테마(파스텔·그라데이션)로 전환되었습니다."
      );
    }
  }

  function applyAlarmAudio(nextEnabled, notifyToast = false) {
    const enabled = state.visualTheme === "field" && Boolean(nextEnabled);
    state.alarmAudioEnabled = enabled;
    try {
      localStorage.removeItem("pqms-alarm-audio-enabled");
    } catch (_) {}
    updateAlarmAudioBadge();
    renderAlarmAudioIcon(enabled);

    if (!enabled) {
      pqmsAlarmAudio.stop();
      lastAnnouncedBatchKey = "";
      if (notifyToast) {
        showToast("success", "경보음 및 음성안내 모드가 비활성화되었습니다.");
      }
      return;
    }

    pqmsAlarmAudio.unlock();
    lastAnnouncedBatchKey = "";
    renderPlantAlarmBanner();

    if (notifyToast) {
      if (!pqmsAlarmAudio.isBusy()) {
        pqmsAlarmAudio.playConfirmationBeep();
      }
      showToast("success", "현장 경보음 및 음성안내 모드가 활성화되었습니다.");
    }
  }

  function clearProcessCards() {
    for (const card of processCards.values()) card.destroy();
    processCards.clear();
  }

  function rebuildProcessGrid() {
    clearProcessCards();
    const grid = document.getElementById("processGrid");
    if (!grid) return;
    grid.textContent = "";

    const procNameMap = new Map();
    for (const m of state.codeItems) {
      if (m.code_group === "PROC") procNameMap.set(m.code, m.code_name);
    }

    PROCESS_ORDER.forEach((procCode, idx) => {
      const procName = procNameMap.get(procCode) || DEFAULT_PROC_NAMES[procCode] || procCode;
      const cardCtrl = createProcessCard({
        procCode,
        procIndex: idx,
        procName,
        getState,
        onToggleCollapse: handleToggleCollapse,
      });
      processCards.set(procCode, cardCtrl);
      grid.appendChild(cardCtrl.element);
    });
  }

  function updateGridData() {
    if (state.isLoading || state.storageError) {
      renderPlantAlarmBanner();
      return;
    }
    for (const procCode of PROCESS_ORDER) {
      const procSeries = state.seriesByProc[procCode] || {
        ATOM001: [],
        ATOM002: [],
        ATOM003: [],
        ATOM004: [],
      };
      const cardCtrl = processCards.get(procCode);
      if (cardCtrl) cardCtrl.update(procSeries);
    }
    renderPlantAlarmBanner();
  }

  async function refreshDashboardData(limitOverride, syncInputs) {
    const qs = limitOverride ? "?limit=" + encodeURIComponent(String(limitOverride)) : "";
    try {
      const payload = await apiFetch("/api/pqms/dashboard" + qs, { method: "GET" });
      state.settings = payload.settings;
      state.specs = payload.specs || [];
      state.codeItems = payload.codeItems || [];
      state.seriesByProc = payload.seriesByProc || {};
      state.latestTimestamp = payload.latestTimestamp;
      state.storageError = null;

      const proc2Thc = state.specs.find(
        (s) => s.proc_code === "PROC002" && s.atom_code === "ATOM004"
      );
      state.specErrorActive = !proc2Thc || !proc2Thc.usl || proc2Thc.usl <= 0;

      if (syncInputs) {
        document.getElementById("testInterval").value = String(state.settings.test_interval);
        document.getElementById("refreshInterval").value = String(state.settings.refresh_interval);
        document.getElementById("chartCount").value = String(state.settings.chart_x_cnt);
      }

      document.getElementById("refTimestamp").textContent =
        "기준시각: " + formatLocalDateTime(state.latestTimestamp);
      document.getElementById("storageErrorPanel").classList.add("hidden");
      document.getElementById("processGrid").classList.remove("hidden");

      if (drawerController) drawerController.updateToggleSpecBtnText();
      if (state.isLoading) {
        state.isLoading = false;
        rebuildProcessGrid();
      } else if (processCards.size === 0) {
        rebuildProcessGrid();
      }
      updateGridData();
      return payload;
    } catch (err) {
      state.storageError =
        err instanceof Error ? err.message : "MySQL 저장소 읽기 오류가 발생했습니다.";
      state.isLoading = false;
      document.getElementById("storageErrorMessage").textContent = state.storageError;
      document.getElementById("storageErrorPanel").classList.remove("hidden");
      document.getElementById("processGrid").classList.add("hidden");
      renderPlantAlarmBanner();
      return null;
    }
  }

  function restartTickLoop() {
    if (tickTimerId) clearTimeout(tickTimerId);
    const schedule = () => {
      const delay = Math.max(state.settings.test_interval, 1);
      tickTimerId = setTimeout(async () => {
        try {
          await apiFetch("/api/pqms/tick", { method: "POST", body: "{}" });
        } catch (_) {}
        schedule();
      }, delay);
    };
    schedule();
  }

  function restartPollLoop() {
    if (pollTimerId) clearTimeout(pollTimerId);
    const schedule = () => {
      const delay = Math.max(state.settings.refresh_interval, 1);
      pollTimerId = setTimeout(async () => {
        await refreshDashboardData(undefined, false);
        schedule();
      }, delay);
    };
    schedule();
  }

  function handleToggleCollapse(procCode) {
    const willExpand = state.collapsedProcs[procCode];
    state.collapsedProcs[procCode] = !willExpand;
    rebuildProcessGrid();
    updateGridData();
    if (willExpand) {
      refreshDashboardData(state.settings.chart_x_cnt, false);
    }
  }

  async function handleSaveSettings() {
    const testNum = Number(document.getElementById("testInterval").value.trim());
    const refreshNum = Number(document.getElementById("refreshInterval").value.trim());
    const countNum = Number(document.getElementById("chartCount").value.trim());

    const check = validateSettingsInput(testNum, refreshNum, countNum);
    if (!check.valid) {
      setValidationError(check.field, check.message);
      showToast("error", check.message);
      return;
    }

    try {
      const res = await apiFetch("/api/pqms/settings", {
        method: "POST",
        body: JSON.stringify({
          test_interval: testNum,
          refresh_interval: refreshNum,
          chart_x_cnt: countNum,
        }),
      });
      setValidationError(null, null);
      state.settings = res.settings;
      restartTickLoop();
      restartPollLoop();
      await refreshDashboardData(res.settings.chart_x_cnt, true);
      showToast("success", "설정이 MySQL DB에 저장되었습니다. 다음 주기부터 반영됩니다.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "설정 저장에 실패했습니다.";
      setValidationError(null, msg);
      showToast("error", msg);
    }
  }

  async function handleRestoreDefaultSettings() {
    try {
      const res = await apiFetch("/api/pqms/actions", {
        method: "POST",
        body: JSON.stringify({ action: "resetSettings" }),
      });
      state.settings = res.settings;
      setValidationError(null, null);
      restartTickLoop();
      restartPollLoop();
      await refreshDashboardData(res.settings.chart_x_cnt, true);
      showToast(
        "success",
        "기본 설정(측정 5000 [5초], 조회 5000 [5초], N=10)으로 복구되었습니다."
      );
    } catch (err) {
      showToast(
        "error",
        err instanceof Error ? err.message : "기본 설정 복구에 실패했습니다."
      );
    }
  }

  async function handleResetAll() {
    const res = await apiFetch("/api/pqms/actions", {
      method: "POST",
      body: JSON.stringify({ action: "resetAllData" }),
    });
    state.settings = res.settings;
    setValidationError(null, null);
    for (const k of PROCESS_ORDER) state.collapsedProcs[k] = false;
    restartTickLoop();
    restartPollLoop();
    rebuildProcessGrid();
    await refreshDashboardData(res.settings.chart_x_cnt, true);
    showToast("success", "MySQL 초기 규격·설정·샘플 데이터가 복원되었습니다.");
  }

  async function handleRecreateTables() {
    const res = await apiFetch("/api/pqms/actions", {
      method: "POST",
      body: JSON.stringify({ action: "recreateTables" }),
    });
    state.settings = res.settings;
    setValidationError(null, null);
    for (const k of PROCESS_ORDER) state.collapsedProcs[k] = false;
    restartTickLoop();
    restartPollLoop();
    rebuildProcessGrid();
    await refreshDashboardData(res.settings.chart_x_cnt, true);
    showToast("success", "MySQL DB 테이블을 삭제하고 최신 스키마·초기 데이터로 재생성했습니다.");
  }

  let savedTheme = "light";
  let savedVisualTheme = "elegant";
  try {
    const raw = localStorage.getItem("pqms-theme");
    if (raw === "dark" || raw === "light") savedTheme = raw;
    const rawVisual = localStorage.getItem("pqms-visual-theme");
    if (rawVisual === "field" || rawVisual === "elegant") savedVisualTheme = rawVisual;
    localStorage.removeItem("pqms-alarm-audio-enabled");
  } catch (_) {}

  mountSharedSvgDefs(document.getElementById("sharedSvgDefsRoot"));
  drawerController = mountVerificationDrawer(
    document.getElementById("verificationDrawerRoot"),
    {
      getState,
      onRefreshDashboard: refreshDashboardData,
      onSimulateLoading: () => {
        state.isLoading = true;
        renderPlantAlarmBanner();
        rebuildProcessGrid();
        setTimeout(() => {
          state.isLoading = false;
          rebuildProcessGrid();
          updateGridData();
        }, 1500);
      },
      onResetAll: handleResetAll,
      onRecreateTables: handleRecreateTables,
    }
  );

  applyTheme(savedTheme);
  applyVisualTheme(savedVisualTheme, false);
  applyAlarmAudio(false, false);
  rebuildProcessGrid();

  document.getElementById("visualThemeToggleBtn").addEventListener("click", () => {
    applyVisualTheme(state.visualTheme === "elegant" ? "field" : "elegant", true);
  });
  document.getElementById("alarmAudioToggleBtn").addEventListener("click", () => {
    if (state.visualTheme !== "field") return;
    applyAlarmAudio(!state.alarmAudioEnabled, true);
  });
  document.getElementById("themeToggleBtn").addEventListener("click", () => {
    applyTheme(state.theme === "light" ? "dark" : "light");
  });
  document.getElementById("saveSettingsBtn").addEventListener("click", handleSaveSettings);
  document.getElementById("restoreDefaultsBtn").addEventListener("click", handleRestoreDefaultSettings);
  document.getElementById("openDrawerBtn").addEventListener("click", () => drawerController.open());

  for (const id of ["testInterval", "refreshInterval", "chartCount"]) {
    document.getElementById(id).addEventListener("input", () => setValidationError(null, null));
  }

  document.getElementById("recoverAllBtn").addEventListener("click", handleResetAll);
  document.getElementById("retryStorageBtn").addEventListener("click", async () => {
    await apiFetch("/api/pqms/actions", {
      method: "POST",
      body: JSON.stringify({ action: "setSimulatedError", enabled: false }),
    });
    await refreshDashboardData(undefined, false);
    showToast("success", "MySQL 저장소 연결이 복구되어 최신 데이터를 다시 읽었습니다.");
  });

  refreshDashboardData(undefined, true).then(() => {
    restartTickLoop();
    restartPollLoop();
  });
}
