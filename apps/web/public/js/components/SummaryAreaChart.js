import {
  ANALYTE_META,
  ANALYTE_ORDER,
  SUMMARY_CHART_MAX_Y,
  SUMMARY_RENDER_ORDER,
  formatLocalAxisTick,
  formatLocalDateTime,
  formatMillisecondDuration,
  getFieldAnalyteVisual,
} from "../lib/domain.js";
import { buildSmoothAreaPaths, computeAnimatedPoints, detectSeriesTransition } from "../lib/chart-animation.js";
import { el, svgEl } from "../lib/dom.js";

export function createSummaryAreaChart({ procCode, procName, containerBody, getState }) {
  let series = { ATOM001: [], ATOM002: [], ATOM003: [], ATOM004: [] };
  let completedSeries = null;
  let plans = null;
  let animFrame = 0;
  let hoveredIdx = null;
  let lastSignature = "";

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
    const rect = containerBody.getBoundingClientRect();
    const isCollapsed = state.collapsedProcs[procCode];
    const w = Math.max(Math.round(rect.width) - 12, 140);
    const h = Math.max(Math.round(rect.height) - 12, isCollapsed ? 180 : 76);

    const pointCount = Math.max(0, ...ANALYTE_ORDER.map((a) => (series[a] || []).length));

    if (pointCount === 0) {
      containerBody.textContent = "";
      const empty = el("div", "empty-box");
      empty.appendChild(el("span", "empty-title", "측정 데이터 없음 (0건)"));
      empty.appendChild(
        el(
          "span",
          "empty-sub",
          "다음 측정 주기(" + formatMillisecondDuration(state.settings.test_interval) + ")에 생성됩니다."
        )
      );
      containerBody.appendChild(empty);
      tooltip.classList.add("hidden");
      return;
    }

    const padLeft = 34;
    const padRight = 8;
    const padTop = 8;
    const padBottom = 18;
    const plotW = Math.max(w - padLeft - padRight, 20);
    const plotH = Math.max(h - padTop - padBottom, 20);

    const isField = state.visualTheme === "field";
    const gridStroke = isField
      ? state.theme === "dark" ? "#2E3440" : "#B0B6C2"
      : state.theme === "dark" ? "#434655" : "#C4C5D7";
    const labelFill = isField
      ? state.theme === "dark" ? "#9CA3AF" : "#4B5563"
      : state.theme === "dark" ? "#C4C5D7" : "#747686";
    const dotBorder = isField
      ? state.theme === "dark" ? "#171A20" : "#EAECEF"
      : state.theme === "dark" ? "#0C0E16" : "#FFFFFF";

    const getX = (idx, total) => (total <= 1 ? padLeft + plotW : padLeft + (idx / (total - 1)) * plotW);
    const getY = (val) => {
      const clamped = Math.min(Math.max(val, 0), SUMMARY_CHART_MAX_Y);
      return padTop + plotH - (clamped / SUMMARY_CHART_MAX_Y) * plotH;
    };

    const svg = svgEl("svg", {
      viewBox: "0 0 " + w + " " + h,
      class: "chart-svg",
      role: "img",
      "aria-label": procName + " 종합 4물질 영역 차트 (0~11,000, 단위 없음)",
    });

    const clipId = "clip-sum-" + procCode;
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
        x1: padLeft, y1: padTop + plotH / 2, x2: padLeft + plotW, y2: padTop + plotH / 2,
        stroke: gridStroke, "stroke-dasharray": "2 2", "stroke-width": 0.8,
      })
    );
    svg.appendChild(
      svgEl("line", {
        x1: padLeft, y1: padTop + plotH, x2: padLeft + plotW, y2: padTop + plotH,
        stroke: gridStroke, "stroke-width": 1,
      })
    );

    for (const [textVal, yPos] of [
      ["11k", padTop + 4],
      ["5.5k", padTop + plotH / 2 + 3],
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
      t.textContent = textVal;
      svg.appendChild(t);
    }

    const refSeries =
      series.ATOM004 && series.ATOM004.length ? series.ATOM004 : series.ATOM003 || [];
    if (refSeries.length > 0) {
      const ticks =
        refSeries.length === 1
          ? [{ idx: 0, label: formatLocalAxisTick(refSeries[0].created_at), anchor: "end" }]
          : [
              { idx: 0, label: formatLocalAxisTick(refSeries[0].created_at), anchor: "start" },
              {
                idx: Math.floor((refSeries.length - 1) / 2),
                label: formatLocalAxisTick(refSeries[Math.floor((refSeries.length - 1) / 2)].created_at),
                anchor: "middle",
              },
              {
                idx: refSeries.length - 1,
                label: formatLocalAxisTick(refSeries[refSeries.length - 1].created_at),
                anchor: "end",
              },
            ];
      for (const tk of ticks) {
        const t = svgEl("text", {
          x: getX(tk.idx, pointCount),
          y: padTop + plotH + 12,
          "text-anchor": tk.anchor,
          "font-size": 9,
          fill: labelFill,
          "font-family": "var(--font-mono)",
        });
        t.textContent = tk.label;
        svg.appendChild(t);
      }
    }

    const plotGroup = svgEl("g", { "clip-path": "url(#" + clipId + ")" });
    for (const atom of SUMMARY_RENDER_ORDER) {
      const raw = series[atom] || [];
      if (raw.length === 0) continue;
      const meta = ANALYTE_META[atom];
      const fieldVis = isField ? getFieldAnalyteVisual(atom, state.theme) : null;
      const strokeColor = fieldVis ? fieldVis.stroke : (state.theme === "dark" ? meta.darkStroke : meta.lightStroke);
      const gradId = state.theme === "dark" ? meta.darkGrad : meta.lightGrad;
      const areaFill = fieldVis ? fieldVis.fill : "url(#" + gradId + ")";

      const plan = plans
        ? plans[atom]
        : { mode: "idle", prevItems: [], nextItems: raw, shiftCount: 0 };
      const { coords, dotCoords } = computeAnimatedPoints(plan, progress, padLeft, plotW, getY);
      if (coords.length === 0) continue;

      const { linePath, areaPath } = buildSmoothAreaPaths(coords, padTop + plotH, padLeft);
      const g = svgEl("g");
      if (areaFill !== "none") {
        g.appendChild(svgEl("path", { d: areaPath, fill: areaFill }));
      }
      const lineAttrs = {
        d: linePath,
        fill: "none",
        stroke: strokeColor,
        "stroke-width": 1.6,
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      };
      if (fieldVis && fieldVis.dashArray) {
        lineAttrs["stroke-dasharray"] = fieldVis.dashArray;
      }
      g.appendChild(svgEl("path", lineAttrs));
      const lastCoord = dotCoords.length > 0 ? dotCoords[dotCoords.length - 1] : coords[coords.length - 1];
      g.appendChild(
        svgEl("circle", {
          cx: lastCoord.x,
          cy: lastCoord.y,
          r: 2.5,
          fill: strokeColor,
          stroke: dotBorder,
          "stroke-width": 1,
        })
      );
      plotGroup.appendChild(g);
    }
    svg.appendChild(plotGroup);

    if (hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < pointCount) {
      const hx = getX(hoveredIdx, pointCount);
      svg.appendChild(
        svgEl("line", {
          x1: hx, y1: padTop, x2: hx, y2: padTop + plotH,
          stroke: isField ? (state.theme === "dark" ? "#E5E7EB" : "#111317") : (state.theme === "dark" ? "#B7C4FF" : "#0037B0"),
          "stroke-dasharray": "2 2",
          "stroke-width": 1,
        })
      );
      for (const atom of ANALYTE_ORDER) {
        const item = (series[atom] || [])[hoveredIdx];
        if (!item) continue;
        const meta = ANALYTE_META[atom];
        const fieldVis = isField ? getFieldAnalyteVisual(atom, state.theme) : null;
        const strokeColor = fieldVis ? fieldVis.stroke : (state.theme === "dark" ? meta.darkStroke : meta.lightStroke);
        svg.appendChild(
          svgEl("circle", {
            cx: hx,
            cy: getY(item.result),
            r: 3.2,
            fill: strokeColor,
            stroke: dotBorder,
            "stroke-width": 1.2,
          })
        );
      }
    }

    for (let idx = 0; idx < pointCount; idx++) {
      const cx = getX(idx, pointCount);
      const sliceW = pointCount > 1 ? plotW / (pointCount - 1) : plotW;
      const rx = Math.max(padLeft, cx - sliceW / 2);
      const rw = Math.min(padLeft + plotW - rx, idx === 0 || idx === pointCount - 1 ? sliceW / 2 : sliceW);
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
    }

    containerBody.textContent = "";
    containerBody.appendChild(svg);

    if (hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < pointCount) {
      const ts =
        (refSeries[hoveredIdx] && refSeries[hoveredIdx].created_at) ||
        ANALYTE_ORDER.map((a) => series[a] && series[a][hoveredIdx] && series[a][hoveredIdx].created_at).find(Boolean);
      tooltip.textContent = "";
      tooltip.appendChild(el("div", "tooltip-ts", formatLocalDateTime(ts)));
      const grid = el("div", "tooltip-grid");
      for (const atom of ANALYTE_ORDER) {
        const meta = ANALYTE_META[atom];
        const fieldVis = isField ? getFieldAnalyteVisual(atom, state.theme) : null;
        const item = (series[atom] || [])[hoveredIdx];
        const row = el("div", "tooltip-row");
        const left = el("span", "legend-item");
        const d = el("span", "analyte-dot");
        d.style.backgroundColor = fieldVis ? fieldVis.stroke : (state.theme === "dark" ? meta.darkStroke : meta.lightStroke);
        left.appendChild(d);
        left.appendChild(document.createTextNode(meta.name));
        const val = el("span", "chart-mono-val", item ? item.result.toLocaleString() : "—");
        row.appendChild(left);
        row.appendChild(val);
        grid.appendChild(row);
      }
      tooltip.appendChild(grid);
      tooltip.appendChild(el("div", "tooltip-foot", "개념 검증용 값 (단위 없음)"));
      tooltip.classList.remove("hidden");
      containerBody.appendChild(tooltip);
    } else {
      tooltip.classList.add("hidden");
    }
  }

  const ro = new ResizeObserver(() => render(1));
  ro.observe(containerBody);

  return {
    update(nextSeries) {
      const state = getState();
      series = nextSeries;
      const sig = ANALYTE_ORDER.map((a) =>
        (series[a] || []).map((r) => r.proc_result_id + ":" + r.result).join(",")
      ).join("|");
      if (sig === lastSignature) return;
      lastSignature = sig;

      if (animFrame) cancelAnimationFrame(animFrame);
      const pointCount = Math.max(0, ...ANALYTE_ORDER.map((a) => (series[a] || []).length));
      const intervalMs = state.settings.test_interval;

      if (state.reducedMotion || pointCount === 0 || intervalMs < 60) {
        completedSeries = series;
        plans = null;
        render(1);
        return;
      }

      const prev = completedSeries;
      const nextPlans = {};
      let needsAnim = false;
      for (const a of ANALYTE_ORDER) {
        const plan = detectSeriesTransition(prev ? prev[a] : [], series[a] || []);
        nextPlans[a] = plan;
        if (plan.mode !== "idle") needsAnim = true;
      }

      if (!needsAnim) {
        completedSeries = series;
        plans = null;
        render(1);
        return;
      }

      plans = nextPlans;
      const duration = Math.min(340, Math.max(40, Math.round(intervalMs * 0.75)));
      const start = performance.now();

      const step = (now) => {
        const t = Math.min((now - start) / duration, 1);
        const eased = 1 - Math.pow(1 - t, 3);
        render(eased);
        if (t < 1) {
          animFrame = requestAnimationFrame(step);
        } else {
          completedSeries = series;
          plans = null;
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
