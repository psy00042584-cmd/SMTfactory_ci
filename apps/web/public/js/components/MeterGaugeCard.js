import {
  ANALYTE_META,
  computeGaugeNeedleAngle,
  evaluateSpecStatus,
  formatLocalDateTime,
  formatMillisecondDuration,
} from "../lib/domain.js";
import { createLucideIcon, el, svgEl } from "../lib/dom.js";

export function createMeterGaugeCard({ procName, spec, cardEl, headerEl, titleEl, valEl, badgeEl, containerBody, getState }) {
  const meta = ANALYTE_META[spec.atom_code];
  let currentAngle = -90;
  let needleWrap = null;
  let needlePoly = null;
  let needleCenter = null;
  let hovered = false;
  let latestItem = null;
  let latestEval = evaluateSpecStatus(null, spec);
  const tooltip = el("div", "chart-tooltip gauge-tooltip hidden");

  containerBody.addEventListener("mouseenter", () => {
    hovered = true;
    updateTooltip();
  });
  containerBody.addEventListener("mouseleave", () => {
    hovered = false;
    updateTooltip();
  });

  function updateTooltip() {
    if (!hovered || !latestItem || latestEval.status === "spec_error") {
      tooltip.classList.add("hidden");
      return;
    }
    const pct = Math.round((latestItem.result / latestEval.usl) * 100);
    tooltip.textContent = "";
    const row = el("div", "tooltip-row");
    row.appendChild(el("span", "legend-item", meta.name + " · " + latestEval.label));
    row.appendChild(
      el(
        "span",
        "chart-mono-val",
        latestItem.result + " / USL " + latestEval.usl + " (" + pct + "%)"
      )
    );
    tooltip.appendChild(row);
    tooltip.appendChild(
      el("div", "tooltip-ts", formatLocalDateTime(latestItem.created_at) + " · 개념 검증용 값 (단위 없음)")
    );
    tooltip.classList.remove("hidden");
  }

  function applyNeedleAppearance(evaluation, theme) {
    if (!needlePoly || !needleCenter) return;
    const isDanger = evaluation && evaluation.status === "danger";
    const isDark = theme === "dark";
    const needleCls = isDanger ? "pqms-needle-danger" : "pqms-needle";
    const fillColor = isDark
      ? (isDanger ? "#F87171" : "#FFFFFF")
      : (isDanger ? "#B91C1C" : "#1A1B23");

    for (const node of [needlePoly, needleCenter]) {
      node.setAttribute("class", needleCls);
      node.setAttribute("fill", fillColor);
      if (isDark) {
        node.setAttribute("stroke", "#0C0E16");
        node.setAttribute("stroke-width", isDanger ? "1.6" : "1.8");
        node.setAttribute("paint-order", "stroke");
      } else {
        node.removeAttribute("stroke");
        node.removeAttribute("stroke-width");
        node.removeAttribute("paint-order");
      }
    }
  }

  function buildGaugeSvg(evaluation) {
    const state = getState();
    const isField = state.visualTheme === "field";
    containerBody.textContent = "";
    const greenGrad = isField
      ? (state.theme === "dark" ? "field-gauge-normal-dark" : "field-gauge-normal-light")
      : (state.theme === "dark" ? "dgauge-green" : "gauge-green");
    const orangeGrad = isField ? "field-gauge-warning" : (state.theme === "dark" ? "dgauge-orange" : "gauge-orange");
    const redGrad = isField ? "field-gauge-danger" : (state.theme === "dark" ? "dgauge-red" : "gauge-red");
    const tickStroke = isField
      ? (state.theme === "dark" ? "#F3F4F6" : "#111317")
      : (state.theme === "dark" ? "#E2E1ED" : "#1A1B23");
    const scaleFill = isField
      ? (state.theme === "dark" ? "#9CA3AF" : "#374151")
      : (state.theme === "dark" ? "#C4C5D7" : "#747686");

    const svg = svgEl("svg", {
      viewBox: "0 0 180 96",
      preserveAspectRatio: "xMidYMid meet",
      class: "gauge-svg",
      role: "img",
      "aria-label": procName + " " + meta.name + " 게이지",
    });

    svg.appendChild(
      svgEl("path", {
        d: "M 32 82 A 58 58 0 0 1 107.9 26.8",
        fill: "none",
        stroke: "url(#" + greenGrad + ")",
        "stroke-width": 26,
      })
    );
    svg.appendChild(
      svgEl("path", {
        d: "M 107.9 26.8 A 58 58 0 0 1 136.9 47.9",
        fill: "none",
        stroke: "url(#" + orangeGrad + ")",
        "stroke-width": 26,
      })
    );
    svg.appendChild(
      svgEl("path", {
        d: "M 136.9 47.9 A 58 58 0 0 1 148 82",
        fill: "none",
        stroke: "url(#" + redGrad + ")",
        "stroke-width": 26,
      })
    );
    svg.appendChild(
      svgEl("line", {
        x1: "136.9",
        y1: "47.9",
        x2: "147.4",
        y2: "40.3",
        stroke: tickStroke,
        "stroke-width": "1.6",
      })
    );

    const pivot = svgEl("g", { transform: "translate(90,82)" });
    needleWrap = svgEl("g", { class: "pqms-needle-transition" });
    needleWrap.style.transform = "rotate(" + currentAngle + "deg)";
    needlePoly = svgEl("polygon", { points: "-2.8,0 0,-53 2.8,0", class: "pqms-needle" });
    needleCenter = svgEl("circle", { cx: "0", cy: "0", r: "5.5", class: "pqms-needle" });
    applyNeedleAppearance(evaluation, state.theme);
    needleWrap.appendChild(needlePoly);
    needleWrap.appendChild(needleCenter);
    pivot.appendChild(needleWrap);
    svg.appendChild(pivot);

    const t0 = svgEl("text", { x: "14", y: "92", "font-size": "8", fill: scaleFill, "font-family": "var(--font-mono)" });
    t0.textContent = "0";
    const tMax = svgEl("text", {
      x: "166",
      y: "92",
      "text-anchor": "end",
      "font-size": "8",
      fill: scaleFill,
      "font-family": "var(--font-mono)",
    });
    tMax.textContent = String(evaluation.gaugeMax || "");
    svg.appendChild(t0);
    svg.appendChild(tMax);

    containerBody.appendChild(svg);
    containerBody.appendChild(tooltip);
  }

  function renderBadge(iconName, label) {
    badgeEl.textContent = "";
    if (iconName) {
      badgeEl.appendChild(createLucideIcon(iconName, 12));
    }
    badgeEl.appendChild(el("span", null, label));
  }

  function applyStatusStyles(ev) {
    const isField = getState().visualTheme === "field";
    cardEl.classList.remove("status-warning", "status-danger", "status-spec_error", "pqms-field-alarm-pulse");
    headerEl.classList.remove("chart-header-gauge", "chart-header-warning", "chart-header-danger");
    containerBody.classList.remove("gauge-body-warning", "gauge-body-danger");
    badgeEl.classList.remove("status-badge", "status-badge-plain", "status-badge-normal", "status-badge-warning", "status-badge-danger", "pqms-field-beacon-pulse");

    if (ev.status === "spec_error") {
      cardEl.classList.add("status-spec_error");
      if (isField) cardEl.classList.add("pqms-field-alarm-pulse");
      headerEl.classList.add("chart-header-danger");
      if (titleEl) titleEl.textContent = meta.name + " · SPTY003";
      valEl.textContent = "";
      badgeEl.classList.add("status-badge-plain");
      if (isField) badgeEl.classList.add("pqms-field-beacon-pulse");
      badgeEl.textContent = "규격 오류";
    } else if (ev.status === "danger") {
      cardEl.classList.add("status-danger");
      if (isField) cardEl.classList.add("pqms-field-alarm-pulse");
      headerEl.classList.add("chart-header-danger");
      containerBody.classList.add("gauge-body-danger");
      if (titleEl) titleEl.textContent = meta.name;
      badgeEl.classList.add("status-badge", "status-badge-danger");
      if (isField) badgeEl.classList.add("pqms-field-beacon-pulse");
      renderBadge("alertCircle", ev.label);
    } else if (ev.status === "warning") {
      cardEl.classList.add("status-warning");
      headerEl.classList.add("chart-header-warning");
      containerBody.classList.add("gauge-body-warning");
      if (titleEl) titleEl.textContent = meta.name;
      badgeEl.classList.add("status-badge", "status-badge-warning");
      renderBadge("alertTriangle", ev.label);
    } else {
      headerEl.classList.add("chart-header-gauge");
      if (titleEl) titleEl.textContent = meta.name;
      badgeEl.classList.add("status-badge", "status-badge-normal");
      renderBadge(isField ? "square" : "checkCircle2", ev.label);
    }
  }

  return {
    update(nextSpec, nextLatest) {
      const state = getState();
      spec = nextSpec;
      latestItem = nextLatest;
      latestEval = evaluateSpecStatus(latestItem ? latestItem.result : null, spec);
      applyStatusStyles(latestEval);

      if (latestEval.status === "spec_error") {
        needleWrap = null;
        containerBody.textContent = "";
        const wrap = el("div", "spec-error-wrap");
        wrap.appendChild(createLucideIcon("ruler", 20, "spec-error-icon"));
        wrap.appendChild(
          el("p", "spec-error-text", "USL 미설정 또는 0 이하입니다. 게이지를 표시할 수 없습니다.")
        );
        containerBody.appendChild(wrap);
        return;
      }

      valEl.textContent =
        "USL " +
        latestEval.usl +
        " · " +
        (latestItem ? latestItem.result + (latestEval.exceeded ? " (초과)" : "") : "—") +
        " ·";

      if (!latestItem) {
        needleWrap = null;
        currentAngle = -90;
        containerBody.textContent = "";
        const empty = el("div", "empty-box");
        empty.appendChild(
          el(
            "span",
            "empty-sub",
            "데이터 없음 (주기 " + formatMillisecondDuration(state.settings.test_interval) + ")"
          )
        );
        containerBody.appendChild(empty);
        return;
      }

      const wasUnmounted = !needleWrap || !containerBody.contains(needleWrap);
      if (wasUnmounted) {
        currentAngle = -90;
        buildGaugeSvg(latestEval);
      }

      const targetAngle = computeGaugeNeedleAngle(latestItem.result, latestEval.usl);
      const intervalMs = state.settings.test_interval;
      const dur =
        state.reducedMotion || intervalMs < 60
          ? 0
          : Math.min(350, Math.max(40, Math.round(intervalMs * 0.75)));

      applyNeedleAppearance(latestEval, state.theme);
      needleWrap.style.transitionDuration = dur + "ms";

      if (wasUnmounted && dur > 0) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            currentAngle = targetAngle;
            if (needleWrap) needleWrap.style.transform = "rotate(" + targetAngle + "deg)";
          });
        });
      } else {
        currentAngle = targetAngle;
        needleWrap.style.transform = "rotate(" + targetAngle + "deg)";
      }
      updateTooltip();
    },
    redraw() {
      const state = getState();
      applyStatusStyles(latestEval);
      if (latestItem && latestEval.status !== "spec_error") {
        buildGaugeSvg(latestEval);
        if (needleWrap) {
          applyNeedleAppearance(latestEval, state.theme);
          needleWrap.style.transform = "rotate(" + currentAngle + "deg)";
        }
      }
    },
    destroy() {},
  };
}
