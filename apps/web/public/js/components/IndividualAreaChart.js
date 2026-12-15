import {
  ANALYTE_META,
  formatLocalDateTime,
  formatMillisecondDuration,
  getFieldAnalyteVisual,
} from "../lib/domain.js";
import { buildSmoothAreaPaths, computeAnimatedPoints, detectSeriesTransition } from "../lib/chart-animation.js";
import { el, svgEl } from "../lib/dom.js";

export function createIndividualAreaChart({ procCode, atomCode, procName, spec, headerValEl, containerBody, getState }) {
  let items = [];
  let completedItems = [];
  let activePlan = null;
  let animFrame = 0;
  let hoveredIdx = null;
  let lastSignature = "";

  const meta = ANALYTE_META[atomCode];
  const maxY = Math.max(spec.random_max, 1);

  const tooltip = el("div", "chart-tooltip hidden");
  tooltip.setAttribute("role", "tooltip");

  containerBody.addEventListener("mouseleave", () => {
    if (hoveredIdx !== null) {
      hoveredIdx = null;
      render(1);
    }
  });

  function render(progress) {
    const state = getState();
    const latest = items.length > 0 ? items[items.length - 1] : null;
    headerValEl.textContent = latest ? latest.result.toLocaleString() : "—";

    const rect = containerBody.getBoundingClientRect();
    const w = Math.max(Math.round(rect.width) - 12, 140);
    const h = Math.max(Math.round(rect.height) - 12, 68);

    if (items.length === 0) {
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
      tooltip.classList.add("hidden");
      return;
    }

    const padLeft = 36;
    const padRight = 8;
    const padTop = 8;
    const padBottom = 8;
    const plotW = Math.max(w - padLeft - padRight, 20);
    const plotH = Math.max(h - padTop - padBottom, 20);

    const isField = state.visualTheme === "field";
    const fieldVis = isField ? getFieldAnalyteVisual(atomCode, state.theme) : null;
    const gridStroke = isField
      ? state.theme === "dark" ? "#2E3440" : "#B0B6C2"
      : state.theme === "dark" ? "#434655" : "#C4C5D7";
    const labelFill = isField
      ? state.theme === "dark" ? "#9CA3AF" : "#4B5563"
      : state.theme === "dark" ? "#C4C5D7" : "#747686";
    const strokeColor = fieldVis ? fieldVis.stroke : (state.theme === "dark" ? meta.darkStroke : meta.lightStroke);
    const gradId = state.theme === "dark" ? meta.darkGrad : meta.lightGrad;
    const areaFill = fieldVis ? fieldVis.fill : "url(#" + gradId + ")";
    const dotBorder = isField
      ? state.theme === "dark" ? "#171A20" : "#EAECEF"
      : state.theme === "dark" ? "#0C0E16" : "#FFFFFF";

    const getY = (val) => {
      const clamped = Math.min(Math.max(val, 0), maxY);
      return padTop + plotH - (clamped / maxY) * plotH;
    };
    const getX = (idx, total) => (total <= 1 ? padLeft + plotW : padLeft + (idx / (total - 1)) * plotW);

    const svg = svgEl("svg", {
      viewBox: "0 0 " + w + " " + h,
      class: "chart-svg",
      role: "img",
      "aria-label": procName + " " + meta.name + " 영역 차트 (0~" + maxY + ")",
    });

    const clipId = "clip-ind-" + procCode + "-" + atomCode;
    const defs = svgEl("defs");
    const cp = svgEl("clipPath", { id: clipId });
    cp.appendChild(svgEl("rect", { x: padLeft, y: padTop - 6, width: plotW + 4, height: plotH + 12 }));
    defs.appendChild(cp);
    svg.appendChild(defs);

    svg.appendChild(
      svgEl("line", {
        x1: padLeft, y1: padTop, x2: padLeft + plotW, y2: padTop,
        stroke: gridStroke, "stroke-dasharray": "2 2", "stroke-width": 0.8,
      })
    );
    svg.appendChild(
      svgEl("line", {
        x1: padLeft, y1: padTop + plotH, x2: padLeft + plotW, y2: padTop + plotH,
        stroke: gridStroke, "stroke-width": 1,
      })
    );
    for (const [txt, yPos] of [
      [String(maxY), padTop + 4],
      ["0", padTop + plotH + 3],
    ]) {
      const t = svgEl("text", {
        x: padLeft - 4,
        y: yPos,
        "text-anchor": "end",
        "font-size": 9,
        fill: labelFill,
        "font-family": "var(--font-mono)",
      });
      t.textContent = txt;
      svg.appendChild(t);
    }

    const plan = activePlan || { mode: "idle", prevItems: [], nextItems: items, shiftCount: 0 };
    const { coords, dotCoords } = computeAnimatedPoints(plan, progress, padLeft, plotW, getY);
    const { linePath, areaPath } = buildSmoothAreaPaths(coords, padTop + plotH, padLeft);

    const plotGroup = svgEl("g", { "clip-path": "url(#" + clipId + ")" });
    if (areaFill !== "none") {
      plotGroup.appendChild(svgEl("path", { d: areaPath, fill: areaFill }));
    }
    if (coords.length >= 1) {
      const lineAttrs = {
        d: linePath,
        fill: "none",
        stroke: strokeColor,
        "stroke-width": 1.8,
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      };
      if (fieldVis && fieldVis.dashArray) {
        lineAttrs["stroke-dasharray"] = fieldVis.dashArray;
      }
      plotGroup.appendChild(svgEl("path", lineAttrs));
    }
    dotCoords.forEach((c, idx) => {
      const isLast = idx === dotCoords.length - 1;
      if (!isLast && dotCoords.length > 20) return;
      plotGroup.appendChild(
        svgEl("circle", {
          cx: c.x,
          cy: c.y,
          r: isLast ? 2.8 : 1.8,
          fill: strokeColor,
          stroke: dotBorder,
          "stroke-width": 1.1,
        })
      );
    });
    svg.appendChild(plotGroup);

    if (hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < items.length) {
      const hi = items[hoveredIdx];
      svg.appendChild(
        svgEl("circle", {
          cx: getX(hoveredIdx, items.length),
          cy: getY(hi.result),
          r: 3.5,
          fill: strokeColor,
          stroke: dotBorder,
          "stroke-width": 1.2,
        })
      );
    }

    items.forEach((item, idx) => {
      const cx = getX(idx, items.length);
      const sliceW = items.length > 1 ? plotW / (items.length - 1) : plotW;
      const rx = Math.max(padLeft, cx - sliceW / 2);
      const rw = Math.min(padLeft + plotW - rx, idx === 0 || idx === items.length - 1 ? sliceW / 2 : sliceW);
      const hit = svgEl("rect", {
        x: rx,
        y: padTop,
        width: Math.max(rw, 8),
        height: plotH,
        fill: "transparent",
        tabindex: "0",
      });
      hit.style.cursor = "crosshair";
      hit.addEventListener("mouseenter", () => {
        hoveredIdx = idx;
        render(1);
      });
      hit.addEventListener("focus", () => {
        hoveredIdx = idx;
        render(1);
      });
      svg.appendChild(hit);
    });

    containerBody.textContent = "";
    containerBody.appendChild(svg);

    if (hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < items.length) {
      const hi = items[hoveredIdx];
      tooltip.textContent = "";
      const topRow = el("div", "tooltip-row");
      topRow.appendChild(el("span", "legend-item", meta.name));
      topRow.appendChild(el("span", "chart-mono-val", hi.result.toLocaleString()));
      tooltip.appendChild(topRow);
      tooltip.appendChild(el("div", "tooltip-ts", formatLocalDateTime(hi.created_at)));
      tooltip.appendChild(el("div", "empty-sub", "개념 검증용 값 (단위 없음)"));
      tooltip.classList.remove("hidden");
      containerBody.appendChild(tooltip);
    } else {
      tooltip.classList.add("hidden");
    }
  }

  const ro = new ResizeObserver(() => render(1));
  ro.observe(containerBody);

  return {
    update(nextItems) {
      const state = getState();
      items = nextItems || [];
      const sig = items.map((r) => r.proc_result_id + ":" + r.result).join(",");
      if (sig === lastSignature) return;
      lastSignature = sig;

      if (animFrame) cancelAnimationFrame(animFrame);
      const intervalMs = state.settings.test_interval;

      if (state.reducedMotion || items.length === 0 || intervalMs < 60) {
        completedItems = items;
        activePlan = null;
        render(1);
        return;
      }

      const plan = detectSeriesTransition(completedItems, items);
      if (plan.mode === "idle") {
        completedItems = items;
        activePlan = null;
        render(1);
        return;
      }

      activePlan = plan;
      const duration = Math.min(340, Math.max(40, Math.round(intervalMs * 0.75)));
      const start = performance.now();

      const step = (now) => {
        const t = Math.min((now - start) / duration, 1);
        const eased = 1 - Math.pow(1 - t, 3);
        render(eased);
        if (t < 1) {
          animFrame = requestAnimationFrame(step);
        } else {
          completedItems = items;
          activePlan = null;
        }
      };
      animFrame = requestAnimationFrame(step);
    },
    redraw() {
      render(1);
    },
    destroy() {
      if (animFrame) cancelAnimationFrame(animFrame);
      ro.disconnect();
    },
  };
}
