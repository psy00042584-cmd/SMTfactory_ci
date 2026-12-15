import {
  ANALYTE_META,
  ANALYTE_ORDER,
  evaluateProcessAlarms,
  findSpecInList,
  getFieldAnalyteVisual,
} from "../lib/domain.js";
import { createLucideIcon, el } from "../lib/dom.js";
import { createSummaryAreaChart } from "./SummaryAreaChart.js";
import { createIndividualAreaChart } from "./IndividualAreaChart.js";
import { createMeterGaugeCard } from "./MeterGaugeCard.js";

const ANALYTE_DOT_CLASS = {
  ATOM004: "dot-thc",
  ATOM003: "dot-o2",
  ATOM001: "dot-xe",
  ATOM002: "dot-kr",
};

export function createProcessCard({ procCode, procIndex, procName, getState, onToggleCollapse }) {
  const state = getState();
  const isCollapsed = Boolean(state.collapsedProcs[procCode]);

  const card = el("section", "process-card");
  card.setAttribute("aria-busy", state.isLoading ? "true" : "false");

  const header = el("header", "process-header");
  const titleWrap = el("div", "process-title-wrap");
  titleWrap.appendChild(el("span", "process-order", String(procIndex + 1).padStart(2, "0")));
  titleWrap.appendChild(el("h2", "process-name", procName));
  const alarmBadgeEl = el("span", "proc-alarm-badge hidden");
  titleWrap.appendChild(alarmBadgeEl);

  const collapseBtn = el("button", "collapse-btn");
  collapseBtn.type = "button";
  collapseBtn.setAttribute("aria-expanded", String(!isCollapsed));
  collapseBtn.setAttribute("aria-label", procName + " 개별 차트 " + (isCollapsed ? "펼치기" : "접기"));
  collapseBtn.appendChild(createLucideIcon(isCollapsed ? "chevronDown" : "chevronUp", 16));
  collapseBtn.addEventListener("click", () => onToggleCollapse(procCode));

  header.appendChild(titleWrap);
  header.appendChild(collapseBtn);
  card.appendChild(header);

  const body = el("div", "process-body");

  const sumCard = el("article", "chart-card");
  const sumHeader = el("header", "chart-card-header chart-header-area");
  const sumTitleLeft = el("span", "chart-title-left");
  sumTitleLeft.appendChild(createLucideIcon("layers", 14));
  sumTitleLeft.appendChild(el("span", "chart-title-text", "THC / O₂ / Xe / Kr"));
  sumHeader.appendChild(sumTitleLeft);
  sumHeader.appendChild(el("span", "chart-mono-val", "0~11,000"));
  sumCard.appendChild(sumHeader);

  let summaryController = null;
  let lastProcSeries = null;
  const individualControllers = new Map();
  const gaugeControllers = new Map();
  const dotEls = new Map();

  const sumBody = el("div", "chart-body summary-body");
  if (state.isLoading) {
    const box = el("div", "loading-box");
    box.appendChild(el("div", "spinner"));
    box.appendChild(el("span", "loading-title", "차트 데이터 로딩 중..."));
    sumBody.appendChild(box);
  } else {
    summaryController = createSummaryAreaChart({
      procCode,
      procName,
      containerBody: sumBody,
      getState,
    });
  }
  sumCard.appendChild(sumBody);
  body.appendChild(sumCard);

  if (isCollapsed) {
    if (!state.isLoading) {
      const pill = el("div", "collapsed-pill");
      pill.appendChild(createLucideIcon("pauseCircle", 16));
      pill.appendChild(el("span", null, "개별 차트 접힘 · 조회 일시정지"));
      body.appendChild(pill);
    }
  } else {
    if (!state.isLoading) {
      const dots = el("div", "divider-dots");
      dots.setAttribute("aria-hidden", "true");
      dots.appendChild(el("span"));
      dots.appendChild(el("span"));
      dots.appendChild(el("span"));
      body.appendChild(dots);
    }

    const indWrap = el("div", "process-individuals");
    for (const atomCode of ANALYTE_ORDER) {
      const spec = findSpecInList(state.specs, procCode, atomCode);
      const meta = ANALYTE_META[atomCode];
      const isGauge = spec.spectype_code === "SPTY003";

      const subCard = el("article", "chart-card");
      const subHeader = el(
        "header",
        "chart-card-header " + (isGauge ? "chart-header-gauge" : "chart-header-area")
      );
      const left = el("span", "chart-title-left");
      if (!isGauge || state.isLoading) {
        const dot = el("span", "analyte-dot " + (ANALYTE_DOT_CLASS[atomCode] || ""));
        if (state.visualTheme === "field") {
          dot.style.backgroundColor = getFieldAnalyteVisual(atomCode, state.theme).stroke;
        }
        dotEls.set(atomCode, dot);
        left.appendChild(dot);
      }
      left.appendChild(document.createTextNode(meta.name));

      const right = el("div", "chart-header-right");
      const valSpan = el("span", "chart-mono-val", state.isLoading ? "로딩 중" : "—");
      right.appendChild(valSpan);

      let badgeEl = null;
      if (isGauge && !state.isLoading) {
        badgeEl = el("span", "status-badge status-badge-normal");
        badgeEl.setAttribute("role", "status");
        badgeEl.appendChild(createLucideIcon("checkCircle2", 12));
        badgeEl.appendChild(el("span", null, "대기"));
        right.appendChild(badgeEl);
      }

      subHeader.appendChild(left);
      subHeader.appendChild(right);
      subCard.appendChild(subHeader);

      const subBody = el("div", "chart-body");
      if (state.isLoading) {
        const inline = el("div", "loading-inline");
        inline.appendChild(el("div", "spinner spinner-sm"));
        inline.appendChild(el("span", null, isGauge ? "게이지 로딩 중..." : "차트 로딩 중..."));
        subBody.appendChild(inline);
      } else if (isGauge) {
        const gCtrl = createMeterGaugeCard({
          procName,
          spec,
          cardEl: subCard,
          headerEl: subHeader,
          titleEl: left,
          valEl: valSpan,
          badgeEl,
          containerBody: subBody,
          getState,
        });
        gaugeControllers.set(atomCode, gCtrl);
      } else {
        const iCtrl = createIndividualAreaChart({
          procCode,
          atomCode,
          procName,
          spec,
          headerValEl: valSpan,
          containerBody: subBody,
          getState,
        });
        individualControllers.set(atomCode, iCtrl);
      }

      subCard.appendChild(subBody);
      indWrap.appendChild(subCard);
    }
    body.appendChild(indWrap);
  }

  card.appendChild(body);

  function syncFieldAppearance(procSeries) {
    const currentState = getState();
    const isField = currentState.visualTheme === "field";

    for (const [atomCode, dotEl] of dotEls.entries()) {
      dotEl.style.backgroundColor = isField
        ? getFieldAnalyteVisual(atomCode, currentState.theme).stroke
        : "";
    }

    card.classList.remove("is-field-danger", "is-field-warning", "pqms-field-alarm-pulse");
    alarmBadgeEl.className = "proc-alarm-badge hidden";
    alarmBadgeEl.textContent = "";

    if (!isField || currentState.isLoading || !procSeries) return;

    const collapsed = Boolean(currentState.collapsedProcs[procCode]);
    const alarmSeriesMap = collapsed
      ? procSeries
      : (currentState.individualCache[procCode] || procSeries);
    const alarmSummary = evaluateProcessAlarms(procCode, procName, currentState.specs, alarmSeriesMap);

    if (alarmSummary.worstStatus === "danger" || alarmSummary.worstStatus === "spec_error") {
      card.classList.add("is-field-danger", "pqms-field-alarm-pulse");
      alarmBadgeEl.className = "proc-alarm-badge is-danger pqms-field-beacon-pulse";
      alarmBadgeEl.appendChild(createLucideIcon("alertCircle", 12));
      alarmBadgeEl.appendChild(el("span", null, "위험 " + alarmSummary.dangerCount));
    } else if (alarmSummary.worstStatus === "warning") {
      card.classList.add("is-field-warning");
      alarmBadgeEl.className = "proc-alarm-badge is-warning";
      alarmBadgeEl.appendChild(createLucideIcon("alertTriangle", 12));
      alarmBadgeEl.appendChild(el("span", null, "주의 " + alarmSummary.warningCount));
    }
  }

  return {
    element: card,
    update(procSeries) {
      const currentState = getState();
      lastProcSeries = procSeries;
      if (summaryController) {
        summaryController.update(procSeries);
      }
      if (!currentState.collapsedProcs[procCode]) {
        currentState.individualCache[procCode] = procSeries;
        for (const atomCode of ANALYTE_ORDER) {
          const spec = findSpecInList(currentState.specs, procCode, atomCode);
          const items = procSeries[atomCode] || [];
          if (spec.spectype_code === "SPTY003") {
            const gCtrl = gaugeControllers.get(atomCode);
            if (gCtrl) gCtrl.update(spec, items.length ? items[items.length - 1] : null);
          } else {
            const iCtrl = individualControllers.get(atomCode);
            if (iCtrl) iCtrl.update(items);
          }
        }
      }
      syncFieldAppearance(procSeries);
    },
    redraw() {
      if (summaryController) summaryController.redraw();
      for (const c of individualControllers.values()) c.redraw();
      for (const c of gaugeControllers.values()) c.redraw();
      syncFieldAppearance(lastProcSeries || getState().seriesByProc[procCode]);
    },
    destroy() {
      if (summaryController) summaryController.destroy();
      for (const c of individualControllers.values()) c.destroy();
      for (const c of gaugeControllers.values()) c.destroy();
      individualControllers.clear();
      gaugeControllers.clear();
      dotEls.clear();
    },
  };
}
