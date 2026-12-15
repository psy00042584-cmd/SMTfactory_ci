import { SVG_NS } from "./domain.js";

let toastTimerId = null;

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
  }
  return node;
}

const LUCIDE_ICON_DEFS = {
  chevronDown: [["path", { d: "m6 9 6 6 6-6" }]],
  chevronUp: [["path", { d: "m18 15-6-6-6 6" }]],
  layers: [
    ["path", { d: "M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" }],
    ["path", { d: "M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" }],
    ["path", { d: "M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" }],
  ],
  pauseCircle: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["line", { x1: "10", x2: "10", y1: "15", y2: "9" }],
    ["line", { x1: "14", x2: "14", y1: "15", y2: "9" }],
  ],
  checkCircle2: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["path", { d: "m9 12 2 2 4-4" }],
  ],
  alertTriangle: [
    ["path", { d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" }],
    ["path", { d: "M12 9v4" }],
    ["path", { d: "M12 17h.01" }],
  ],
  alertCircle: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["line", { x1: "12", x2: "12", y1: "8", y2: "12" }],
    ["line", { x1: "12", x2: "12.01", y1: "16", y2: "16" }],
  ],
  ruler: [
    ["path", { d: "M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z" }],
    ["path", { d: "m14.5 12.5 2-2" }],
    ["path", { d: "m11.5 9.5 2-2" }],
    ["path", { d: "m8.5 6.5 2-2" }],
    ["path", { d: "m17.5 15.5 2-2" }],
  ],
  factory: [
    ["path", { d: "M2 20a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8l-7 5V8l-7 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" }],
    ["path", { d: "M17 18h1" }],
    ["path", { d: "M12 18h1" }],
    ["path", { d: "M7 18h1" }],
  ],
  palette: [
    ["circle", { cx: "13.5", cy: "6.5", r: ".5", fill: "currentColor" }],
    ["circle", { cx: "17.5", cy: "10.5", r: ".5", fill: "currentColor" }],
    ["circle", { cx: "8.5", cy: "7.5", r: ".5", fill: "currentColor" }],
    ["circle", { cx: "6.5", cy: "12.5", r: ".5", fill: "currentColor" }],
    ["path", { d: "M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" }],
  ],
  shieldCheck: [
    ["path", { d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" }],
    ["path", { d: "m9 12 2 2 4-4" }],
  ],
  square: [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2" }],
  ],
  volume2: [
    ["path", { d: "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" }],
    ["path", { d: "M16 9a5 5 0 0 1 0 6" }],
    ["path", { d: "M19.364 18.364a9 9 0 0 0 0-12.728" }],
  ],
  volumeX: [
    ["path", { d: "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" }],
    ["line", { x1: "22", x2: "16", y1: "9", y2: "15" }],
    ["line", { x1: "16", x2: "22", y1: "9", y2: "15" }],
  ],
};

export function createLucideIcon(name, size = 16, className = "") {
  const attrs = {
    viewBox: "0 0 24 24",
    width: String(size),
    height: String(size),
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  };
  if (className) attrs.class = className;
  const svg = svgEl("svg", attrs);
  svg.style.flexShrink = "0";
  const shapes = LUCIDE_ICON_DEFS[name] || [];
  for (const [tag, shapeAttrs] of shapes) {
    svg.appendChild(svgEl(tag, shapeAttrs));
  }
  return svg;
}

export function showToast(type, message) {
  const banner = document.getElementById("toastBanner");
  const textNode = document.getElementById("toastText");
  if (!banner || !textNode) return;
  if (toastTimerId) clearTimeout(toastTimerId);
  banner.classList.remove("hidden", "is-error");
  if (type === "error") banner.classList.add("is-error");
  textNode.textContent = message;
  toastTimerId = setTimeout(() => {
    banner.classList.add("hidden");
  }, 10000);
}

export function setValidationError(field, message) {
  const banner = document.getElementById("validationBanner");
  const textNode = document.getElementById("validationText");
  const testWrap = document.getElementById("testIntervalWrap");
  const refreshWrap = document.getElementById("refreshIntervalWrap");
  if (!banner || !textNode || !testWrap || !refreshWrap) return;

  testWrap.classList.remove("is-invalid");
  refreshWrap.classList.remove("is-invalid");

  if (!message) {
    banner.classList.add("hidden");
    textNode.textContent = "";
    return;
  }

  if (field === "test_interval") testWrap.classList.add("is-invalid");
  if (field === "refresh_interval") refreshWrap.classList.add("is-invalid");
  textNode.textContent = "설정 오류: " + message;
  banner.classList.remove("hidden");
}

export function renderThemeIcon(theme) {
  const slot = document.getElementById("themeIconSlot");
  if (!slot) return;
  slot.textContent = "";
  const icon = svgEl("svg", {
    viewBox: "0 0 24 24",
    width: "16",
    height: "16",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  });
  if (theme === "dark") {
    icon.appendChild(svgEl("circle", { cx: "12", cy: "12", r: "4" }));
    for (const [x1, y1, x2, y2] of [
      [12, 2, 12, 4],
      [12, 20, 12, 22],
      [4.93, 4.93, 6.34, 6.34],
      [17.66, 17.66, 19.07, 19.07],
      [2, 12, 4, 12],
      [20, 12, 22, 12],
      [6.34, 17.66, 4.93, 19.07],
      [19.07, 4.93, 17.66, 6.34],
    ]) {
      icon.appendChild(svgEl("path", { d: "M " + x1 + " " + y1 + " L " + x2 + " " + y2 }));
    }
  } else {
    icon.appendChild(svgEl("path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" }));
  }
  slot.appendChild(icon);
}

export function renderVisualThemeIcon(visualTheme) {
  const btn = document.getElementById("visualThemeToggleBtn");
  const slot = document.getElementById("visualThemeIconSlot");
  const isField = visualTheme === "field";
  if (btn) {
    btn.classList.toggle("is-field-active", isField);
    btn.setAttribute("aria-pressed", String(isField));
    btn.setAttribute(
      "aria-label",
      isField
        ? "현장 테마(ISA-101) 적용 중 · 일반 테마로 전환"
        : "일반 테마 적용 중 · 현장 테마(ISA-101)로 전환"
    );
    btn.setAttribute(
      "title",
      isField
        ? "현장 테마(ISA-101 고시인성) · 클릭하여 일반 테마로 전환"
        : "일반 테마(우아한 파스텔) · 클릭하여 현장 테마(ISA-101)로 전환"
    );
  }
  if (!slot) return;
  slot.textContent = "";
  slot.appendChild(createLucideIcon(isField ? "factory" : "palette", 16));
}

export function renderAlarmAudioIcon(enabled) {
  const btn = document.getElementById("alarmAudioToggleBtn");
  const slot = document.getElementById("alarmAudioIconSlot");
  const isOn = Boolean(enabled);
  if (btn) {
    btn.classList.toggle("is-audio-active", isOn);
    btn.setAttribute("aria-pressed", String(isOn));
    btn.setAttribute(
      "aria-label",
      isOn
        ? "경보음·음성안내 모드 활성 중 · 클릭하여 비활성화"
        : "경보음·음성안내 모드 꺼짐 · 클릭하여 활성화 (현장 테마 전용)"
    );
    btn.setAttribute(
      "title",
      isOn
        ? "경보음·음성안내 활성 (현장 테마 시 경고/부적합 음성 안내) · 클릭하여 끄기"
        : "경보음·음성안내 비활성 · 클릭하여 켜기 (현장 테마 시 동작)"
    );
  }
  if (!slot) return;
  slot.textContent = "";
  slot.appendChild(createLucideIcon(isOn ? "volume2" : "volumeX", 16));
}


