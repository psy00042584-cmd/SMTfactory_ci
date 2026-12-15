export const SVG_NS = "http://www.w3.org/2000/svg";
export const PROCESS_ORDER = ["PROC001", "PROC002", "PROC003", "PROC004", "PROC005"];
export const ANALYTE_ORDER = ["ATOM004", "ATOM003", "ATOM001", "ATOM002"]; // THC, O2, Xe, Kr
export const SUMMARY_RENDER_ORDER = ["ATOM003", "ATOM004", "ATOM001", "ATOM002"]; // O2, THC, Xe, Kr
export const ALLOWED_CHART_COUNTS = [5, 10, 20, 30, 40, 50];
export const SUMMARY_CHART_MAX_Y = 11000;

export const ANALYTE_META = {
  ATOM004: {
    code: "ATOM004",
    name: "THC",
    lightStroke: "#E11D48",
    darkStroke: "#FB7185",
    lightGrad: "pqms-grad-thc-light",
    darkGrad: "pqms-grad-thc-dark",
  },
  ATOM003: {
    code: "ATOM003",
    name: "O₂",
    lightStroke: "#C026D3",
    darkStroke: "#E879F9",
    lightGrad: "pqms-grad-o2-light",
    darkGrad: "pqms-grad-o2-dark",
  },
  ATOM001: {
    code: "ATOM001",
    name: "Xe",
    lightStroke: "#2563EB",
    darkStroke: "#60A5FA",
    lightGrad: "pqms-grad-xe-light",
    darkGrad: "pqms-grad-xe-dark",
  },
  ATOM002: {
    code: "ATOM002",
    name: "Kr",
    lightStroke: "#0284C7",
    darkStroke: "#38BDF8",
    lightGrad: "pqms-grad-kr-light",
    darkGrad: "pqms-grad-kr-dark",
  },
};

export const DEFAULT_PROC_NAMES = {
  PROC001: "원료 투입 공정",
  PROC002: "메탄 제거 공정",
  PROC003: "수분 제거 공정",
  PROC004: "Kr 분리 정제 공정",
  PROC005: "Xe 분리 정제 공정",
};

export const DEFAULT_GAUGE_ATOMS = {
  PROC001: {},
  PROC002: { ATOM004: 105 },
  PROC003: { ATOM003: 105, ATOM004: 95 },
  PROC004: { ATOM001: 105, ATOM003: 95, ATOM004: 84 },
  PROC005: { ATOM002: 105, ATOM003: 95, ATOM004: 84 },
};

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function pad3(n) {
  return String(n).padStart(3, "0");
}

export function formatLocalDateTime(isoUtc) {
  if (!isoUtc) return "—";
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return "—";
  const ms = Math.min(999, Math.max(0, d.getMilliseconds()));
  return (
    d.getFullYear() +
    "-" +
    pad2(d.getMonth() + 1) +
    "-" +
    pad2(d.getDate()) +
    " " +
    pad2(d.getHours()) +
    ":" +
    pad2(d.getMinutes()) +
    ":" +
    pad2(d.getSeconds()) +
    " " +
    pad3(ms)
  );
}

export function formatLocalAxisTick(isoUtc) {
  if (!isoUtc) return "";
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return "";
  const ms = Math.min(999, Math.max(0, d.getMilliseconds()));
  return ":" + pad2(d.getSeconds()) + "." + pad3(ms);
}

export function formatMillisecondDuration(ms) {
  const seconds = ms / 1000;
  const text = Number.isInteger(seconds)
    ? String(seconds)
    : Number(seconds.toFixed(3)).toString();
  return text + "초";
}

export function validateSettingsInput(testIntervalRaw, refreshIntervalRaw, chartXCntRaw) {
  if (!Number.isInteger(testIntervalRaw) || testIntervalRaw < 1) {
    return {
      valid: false,
      field: "test_interval",
      message: "측정주기는 1(0.001초) 이상의 정수여야 합니다. 저장이 차단되었습니다.",
    };
  }
  if (!Number.isInteger(refreshIntervalRaw) || refreshIntervalRaw < 1) {
    return {
      valid: false,
      field: "refresh_interval",
      message: "조회주기는 1(0.001초) 이상의 정수여야 합니다. 저장이 차단되었습니다.",
    };
  }
  if (refreshIntervalRaw < testIntervalRaw) {
    return {
      valid: false,
      field: "refresh_interval",
      message:
        "조회주기(" +
        refreshIntervalRaw +
        ", " +
        formatMillisecondDuration(refreshIntervalRaw) +
        ")는 측정주기(" +
        testIntervalRaw +
        ", " +
        formatMillisecondDuration(testIntervalRaw) +
        ") 이상이어야 합니다. 저장이 차단되었습니다.",
    };
  }
  if (!ALLOWED_CHART_COUNTS.includes(chartXCntRaw)) {
    return {
      valid: false,
      field: "chart_x_cnt",
      message: "표시값 개수는 5, 10, 20, 30, 40, 50 중 하나여야 합니다.",
    };
  }
  return { valid: true };
}

export function evaluateSpecStatus(result, spec) {
  if (!spec || spec.usl === null || spec.usl === undefined || spec.usl <= 0) {
    return { status: "spec_error", label: "규격 오류", exceeded: false, usl: null, gaugeMax: null };
  }
  const usl = spec.usl;
  const gaugeMax = Math.round(usl / 0.8);
  if (result === null || result === undefined) {
    return { status: "normal", label: "대기", exceeded: false, usl, gaugeMax };
  }
  if (result > usl) {
    return { status: "danger", label: "부적합", exceeded: true, usl, gaugeMax };
  }
  if (result >= 0.75 * usl) {
    return { status: "warning", label: "경고", exceeded: false, usl, gaugeMax };
  }
  return { status: "normal", label: "정상", exceeded: false, usl, gaugeMax };
}

export function computeGaugeNeedleAngle(value, usl) {
  const gaugeScaleMax = usl / 0.8;
  if (gaugeScaleMax <= 0) return -90;
  const ratio = Math.min(Math.max(value / gaugeScaleMax, 0), 1);
  return -90 + ratio * 180;
}

export function findSpecInList(specs, procCode, atomCode) {
  const found = specs.find((s) => s.proc_code === procCode && s.atom_code === atomCode);
  if (found) return found;
  const defaultUsl =
    DEFAULT_GAUGE_ATOMS[procCode] && DEFAULT_GAUGE_ATOMS[procCode][atomCode]
      ? DEFAULT_GAUGE_ATOMS[procCode][atomCode]
      : null;
  return {
    proc_code: procCode,
    atom_code: atomCode,
    random_min: 0,
    random_max: defaultUsl ? Math.round(defaultUsl * 1.1) : 11000,
    spectype_code: defaultUsl ? "SPTY003" : "SPTY001",
    usl: defaultUsl,
  };
}

export function evaluateProcessAlarms(procCode, procName, specs, seriesMap) {
  const alerts = [];
  let dangerCount = 0;
  let warningCount = 0;
  let hasDanger = false;
  let hasSpecError = false;
  let hasWarning = false;

  for (const atomCode of ANALYTE_ORDER) {
    const spec = findSpecInList(specs, procCode, atomCode);
    if (!spec || spec.spectype_code !== "SPTY003") continue;
    const items = (seriesMap && seriesMap[atomCode]) || [];
    const latest = items.length > 0 ? items[items.length - 1] : null;
    const ev = evaluateSpecStatus(latest ? latest.result : null, spec);

    if (ev.status === "danger") {
      hasDanger = true;
      dangerCount += 1;
      alerts.push({
        procCode,
        procName,
        atomCode,
        atomName: ANALYTE_META[atomCode].name,
        status: "danger",
        label: ev.label,
        result: latest ? latest.result : null,
        usl: ev.usl,
      });
    } else if (ev.status === "spec_error") {
      hasSpecError = true;
      dangerCount += 1;
      alerts.push({
        procCode,
        procName,
        atomCode,
        atomName: ANALYTE_META[atomCode].name,
        status: "spec_error",
        label: ev.label,
        result: latest ? latest.result : null,
        usl: ev.usl,
      });
    } else if (ev.status === "warning") {
      hasWarning = true;
      warningCount += 1;
      alerts.push({
        procCode,
        procName,
        atomCode,
        atomName: ANALYTE_META[atomCode].name,
        status: "warning",
        label: ev.label,
        result: latest ? latest.result : null,
        usl: ev.usl,
      });
    }
  }

  const worstStatus = hasDanger
    ? "danger"
    : hasSpecError
    ? "spec_error"
    : hasWarning
    ? "warning"
    : "normal";

  return {
    worstStatus,
    dangerCount,
    warningCount,
    alerts,
  };
}

export function getFieldAnalyteVisual(atomCode, theme) {
  const isDark = theme === "dark";
  switch (atomCode) {
    case "ATOM004": // THC
      return {
        stroke: isDark ? "#F1F5F9" : "#111827",
        fill: isDark ? "rgba(241, 245, 249, 0.05)" : "rgba(17, 24, 39, 0.05)",
        dashArray: null,
      };
    case "ATOM003": // O2
      return {
        stroke: isDark ? "#94A3B8" : "#4B5563",
        fill: "none",
        dashArray: "4 2",
      };
    case "ATOM001": // Xe
      return {
        stroke: isDark ? "#7DD3FC" : "#1E40AF",
        fill: isDark ? "rgba(125, 211, 252, 0.05)" : "rgba(30, 64, 175, 0.05)",
        dashArray: null,
      };
    case "ATOM002": // Kr
    default:
      return {
        stroke: isDark ? "#CBD5E1" : "#6B7280",
        fill: "none",
        dashArray: "2 2",
      };
  }
}

