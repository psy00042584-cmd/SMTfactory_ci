import {
  ANALYTE_META,
  formatLocalDateTime,
  formatMillisecondDuration,
} from "../lib/domain.js";
import { apiFetch } from "../lib/api-client.js";
import { el, showToast, svgEl } from "../lib/dom.js";

export function mountVerificationDrawer(
  mountEl,
  { getState, onRefreshDashboard, onSimulateLoading, onResetAll, onRecreateTables }
) {
  if (!mountEl) {
    return {
      open() {},
      close() {},
      loadSnapshot: async () => {},
      updateToggleSpecBtnText() {},
    };
  }

  mountEl.textContent = "";

  const backdrop = el("div", "drawer-backdrop hidden");
  backdrop.id = "verificationDrawer";
  backdrop.setAttribute("role", "dialog");
  backdrop.setAttribute("aria-modal", "true");
  backdrop.setAttribute("aria-label", "PQMS 프로토타입 동작 검증 도구");

  const panel = el("div", "drawer-panel");

  const header = el("header", "drawer-header");
  const titleWrap = el("div", "drawer-title-wrap");
  const dbIcon = svgEl("svg", {
    viewBox: "0 0 24 24",
    width: "16",
    height: "16",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "aria-hidden": "true",
  });
  dbIcon.appendChild(svgEl("ellipse", { cx: "12", cy: "5", rx: "9", ry: "3" }));
  dbIcon.appendChild(svgEl("path", { d: "M3 5V19A9 3 0 0 0 21 19V5" }));
  dbIcon.appendChild(svgEl("path", { d: "M3 12A9 3 0 0 0 21 12" }));
  titleWrap.appendChild(dbIcon);
  titleWrap.appendChild(el("h2", null, "프로토타입 동작 검증 및 MySQL 데이터 검사"));

  const closeBtn = el("button", "btn-icon-sm", "✕");
  closeBtn.id = "closeDrawerBtn";
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "검증 패널 닫기");

  header.appendChild(titleWrap);
  header.appendChild(closeBtn);
  panel.appendChild(header);

  const drawerBody = el("div", "drawer-body");

  const infoBar = el("div", "db-info-bar");
  infoBar.appendChild(el("span", null, "활성 DB 저장소"));
  const dbInfoLabel = el("strong", null, "Hyperflask + MySQL (localhost:3306 / pqms)");
  infoBar.appendChild(dbInfoLabel);
  drawerBody.appendChild(infoBar);

  const actionsSection = el("section", "drawer-section");
  actionsSection.appendChild(el("h3", null, "실시간 생성 · 상태 시뮬레이션"));
  const actionsGrid = el("div", "drawer-actions-grid");

  const actForceTick = el("button", "btn-primary-sm", "즉시 1회 샘플 생성 (Tick)");
  actForceTick.id = "actForceTick";
  actForceTick.type = "button";

  const actSimLoading = el("button", "btn-outline-sm", "로딩 스켈레톤 확인 (1.5초)");
  actSimLoading.id = "actSimLoading";
  actSimLoading.type = "button";

  const actClearResults = el("button", "btn-outline-sm", "빈 데이터 상태 (0건) 확인");
  actClearResults.id = "actClearResults";
  actClearResults.type = "button";

  const actToggleSpecError = el("button", "btn-outline-sm", "규격 오류 확인 (메탄 THC USL=0)");
  actToggleSpecError.id = "actToggleSpecError";
  actToggleSpecError.type = "button";

  const actSimStorageError = el("button", "btn-danger-outline-sm", "저장소 읽기 오류 테스트");
  actSimStorageError.id = "actSimStorageError";
  actSimStorageError.type = "button";

  const actResetAll = el("button", "btn-outline-sm", "전체 초기 데이터 복구");
  actResetAll.id = "actResetAll";
  actResetAll.type = "button";

  const actRecreateTables = el(
    "button",
    "btn-danger-outline-sm drawer-action-span-2",
    "DB 테이블 삭제 후 재생성"
  );
  actRecreateTables.id = "actRecreateTables";
  actRecreateTables.type = "button";

  actionsGrid.appendChild(actForceTick);
  actionsGrid.appendChild(actSimLoading);
  actionsGrid.appendChild(actClearResults);
  actionsGrid.appendChild(actToggleSpecError);
  actionsGrid.appendChild(actSimStorageError);
  actionsGrid.appendChild(actResetAll);
  actionsGrid.appendChild(actRecreateTables);
  actionsSection.appendChild(actionsGrid);
  drawerBody.appendChild(actionsSection);

  const settingsSection = el("section", "drawer-section");
  const settingsHead = el("div", "drawer-section-head");
  const settingsRowsTitle = el("h3", null, "app_settings (1행 유지 확인)");
  settingsRowsTitle.id = "settingsRowsTitle";
  const refreshSnapshotBtn = el("button", "link-btn", "새로고침");
  refreshSnapshotBtn.id = "refreshSnapshotBtn";
  refreshSnapshotBtn.type = "button";
  settingsHead.appendChild(settingsRowsTitle);
  settingsHead.appendChild(refreshSnapshotBtn);
  settingsSection.appendChild(settingsHead);

  const settingsTableWrap = el("div", "table-wrap");
  const settingsTable = el("table", "data-table");
  const sHead = el("thead");
  const sHeadTr = el("tr");
  for (const hText of ["app_settings_id", "test_interval", "refresh_interval", "chart_x_cnt"]) {
    sHeadTr.appendChild(el("th", null, hText));
  }
  sHead.appendChild(sHeadTr);
  const settingsTableBody = el("tbody");
  settingsTableBody.id = "settingsTableBody";
  settingsTable.appendChild(sHead);
  settingsTable.appendChild(settingsTableBody);
  settingsTableWrap.appendChild(settingsTable);
  settingsSection.appendChild(settingsTableWrap);
  drawerBody.appendChild(settingsSection);

  const resultsSection = el("section", "drawer-section");
  const resultsRowsTitle = el("h3", null, "test_result 최신 20건");
  resultsRowsTitle.id = "resultsRowsTitle";
  resultsSection.appendChild(resultsRowsTitle);

  const resultsTableWrap = el("div", "table-wrap table-scroll");
  const resultsTable = el("table", "data-table");
  const rHead = el("thead");
  const rHeadTr = el("tr");
  for (const [hText, cls] of [
    ["proc_result_id", null],
    ["공정", null],
    ["물질", null],
    ["결과", "text-right"],
    ["생성시각(로컬)", null],
  ]) {
    rHeadTr.appendChild(el("th", cls, hText));
  }
  rHead.appendChild(rHeadTr);
  const resultsTableBody = el("tbody");
  resultsTableBody.id = "resultsTableBody";
  resultsTable.appendChild(rHead);
  resultsTable.appendChild(resultsTableBody);
  resultsTableWrap.appendChild(resultsTable);
  resultsSection.appendChild(resultsTableWrap);
  drawerBody.appendChild(resultsSection);

  panel.appendChild(drawerBody);
  backdrop.appendChild(panel);
  mountEl.appendChild(backdrop);

  async function loadSnapshot() {
    try {
      const snap = await apiFetch("/api/pqms/snapshot", { method: "GET" });
      if (snap.dbInfo) {
        dbInfoLabel.textContent =
          "Hyperflask + MySQL (" +
          snap.dbInfo.host +
          ":" +
          snap.dbInfo.port +
          " / " +
          snap.dbInfo.database +
          ")";
      }
      settingsRowsTitle.textContent = "app_settings (" + snap.settingsRows.length + "행 유지 확인)";
      resultsRowsTitle.textContent =
        "test_result 최신 20건 (총 " + snap.resultsCount.toLocaleString() + "건 저장됨)";

      settingsTableBody.textContent = "";
      for (const r of snap.settingsRows) {
        const tr = el("tr");
        tr.appendChild(el("td", null, r.app_settings_id));
        tr.appendChild(el("td", null, r.test_interval + " (" + formatMillisecondDuration(r.test_interval) + ")"));
        tr.appendChild(el("td", null, r.refresh_interval + " (" + formatMillisecondDuration(r.refresh_interval) + ")"));
        tr.appendChild(el("td", null, r.chart_x_cnt));
        settingsTableBody.appendChild(tr);
      }

      resultsTableBody.textContent = "";
      if (!snap.latestResults || snap.latestResults.length === 0) {
        const tr = el("tr");
        const td = el("td", null, "저장된 결과 행이 없습니다.");
        td.colSpan = 5;
        td.style.textAlign = "center";
        tr.appendChild(td);
        resultsTableBody.appendChild(tr);
      } else {
        for (const r of snap.latestResults) {
          const tr = el("tr");
          tr.appendChild(el("td", null, r.proc_result_id));
          tr.appendChild(el("td", null, r.proc_code));
          tr.appendChild(el("td", null, (ANALYTE_META[r.atom_code] && ANALYTE_META[r.atom_code].name) || r.atom_code));
          tr.appendChild(el("td", "text-right", r.result));
          tr.appendChild(el("td", null, formatLocalDateTime(r.created_at)));
          resultsTableBody.appendChild(tr);
        }
      }
    } catch (_) {}
  }

  function updateToggleSpecBtnText() {
    const state = getState();
    actToggleSpecError.classList.toggle("is-active", state.specErrorActive);
    actToggleSpecError.textContent = state.specErrorActive
      ? "규격 오류 해제 (USL 105 복원)"
      : "규격 오류 확인 (메탄 THC USL=0)";
  }

  function open() {
    const state = getState();
    state.drawerOpen = true;
    backdrop.classList.remove("hidden");
    loadSnapshot();
  }

  function close() {
    const state = getState();
    state.drawerOpen = false;
    backdrop.classList.add("hidden");
  }

  async function runDrawerAction(fn) {
    const state = getState();
    if (state.busyAction) return;
    state.busyAction = true;
    try {
      await fn();
      await loadSnapshot();
    } finally {
      state.busyAction = false;
    }
  }

  closeBtn.addEventListener("click", close);
  refreshSnapshotBtn.addEventListener("click", loadSnapshot);
  backdrop.addEventListener("click", (evt) => {
    if (evt.target === backdrop) close();
  });

  actForceTick.addEventListener("click", () =>
    runDrawerAction(async () => {
      await apiFetch("/api/pqms/actions", {
        method: "POST",
        body: JSON.stringify({ action: "setSimulatedError", enabled: false }),
      });
      await apiFetch("/api/pqms/tick", { method: "POST", body: "{}" });
      await onRefreshDashboard(undefined, false);
      showToast("success", "새 샘플 1회(20개 조합)가 MySQL DB에 저장 및 반영되었습니다.");
    })
  );

  actSimLoading.addEventListener("click", () => {
    close();
    onSimulateLoading();
  });

  actClearResults.addEventListener("click", () =>
    runDrawerAction(async () => {
      await apiFetch("/api/pqms/actions", {
        method: "POST",
        body: JSON.stringify({ action: "clearResults" }),
      });
      await onRefreshDashboard(undefined, false);
      showToast("success", "측정 데이터가 0건으로 초기화되었습니다.");
    })
  );

  actToggleSpecError.addEventListener("click", () =>
    runDrawerAction(async () => {
      const nextEnable = !getState().specErrorActive;
      await apiFetch("/api/pqms/actions", {
        method: "POST",
        body: JSON.stringify({ action: "toggleSpecError", enable: nextEnable }),
      });
      await onRefreshDashboard(undefined, false);
      showToast(
        nextEnable ? "error" : "success",
        nextEnable
          ? "메탄 제거 공정 THC의 USL이 0으로 설정되어 규격 오류 상태가 표시됩니다."
          : "메탄 제거 공정 THC의 USL이 105로 복원되었습니다."
      );
    })
  );

  actSimStorageError.addEventListener("click", () =>
    runDrawerAction(async () => {
      await apiFetch("/api/pqms/actions", {
        method: "POST",
        body: JSON.stringify({ action: "setSimulatedError", enabled: true }),
      });
      close();
      await onRefreshDashboard(undefined, false);
    })
  );

  actResetAll.addEventListener("click", () => runDrawerAction(onResetAll));
  actRecreateTables.addEventListener("click", () => runDrawerAction(onRecreateTables));

  return {
    open,
    close,
    loadSnapshot,
    updateToggleSpecBtnText,
  };
}
