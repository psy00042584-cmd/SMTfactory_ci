import { svgEl } from "../lib/dom.js";

const AREA_GRADIENTS = [
  { id: "pqms-grad-thc-light", color: "#E11D48", topOpacity: "0.30", bottomOpacity: "0.03" },
  { id: "pqms-grad-o2-light", color: "#C026D3", topOpacity: "0.28", bottomOpacity: "0.03" },
  { id: "pqms-grad-xe-light", color: "#2563EB", topOpacity: "0.28", bottomOpacity: "0.03" },
  { id: "pqms-grad-kr-light", color: "#0284C7", topOpacity: "0.28", bottomOpacity: "0.03" },
  { id: "pqms-grad-thc-dark", color: "#FB7185", topOpacity: "0.35", bottomOpacity: "0.04" },
  { id: "pqms-grad-o2-dark", color: "#E879F9", topOpacity: "0.35", bottomOpacity: "0.04" },
  { id: "pqms-grad-xe-dark", color: "#60A5FA", topOpacity: "0.35", bottomOpacity: "0.04" },
  { id: "pqms-grad-kr-dark", color: "#38BDF8", topOpacity: "0.35", bottomOpacity: "0.04" },
];

const GAUGE_GRADIENTS = [
  { id: "gauge-green", x1: "0%", y1: "100%", x2: "100%", y2: "0%", c1: "#86EFAC", c2: "#16A34A" },
  { id: "gauge-orange", x1: "0%", y1: "0%", x2: "100%", y2: "100%", c1: "#FDE68A", c2: "#D97706" },
  { id: "gauge-red", x1: "0%", y1: "0%", x2: "0%", y2: "100%", c1: "#FCA5A5", c2: "#DC2626" },
  { id: "dgauge-green", x1: "0%", y1: "100%", x2: "100%", y2: "0%", c1: "#86EFAC", c2: "#16A34A" },
  { id: "dgauge-orange", x1: "0%", y1: "0%", x2: "100%", y2: "100%", c1: "#FDE68A", c2: "#D97706" },
  { id: "dgauge-red", x1: "0%", y1: "0%", x2: "0%", y2: "100%", c1: "#FCA5A5", c2: "#DC2626" },
  { id: "field-gauge-normal-light", x1: "0%", y1: "100%", x2: "100%", y2: "0%", c1: "#AEB4BF", c2: "#AEB4BF" },
  { id: "field-gauge-normal-dark", x1: "0%", y1: "100%", x2: "100%", y2: "0%", c1: "#3F4654", c2: "#3F4654" },
  { id: "field-gauge-warning", x1: "0%", y1: "0%", x2: "100%", y2: "100%", c1: "#F59E0B", c2: "#F59E0B" },
  { id: "field-gauge-danger", x1: "0%", y1: "0%", x2: "0%", y2: "100%", c1: "#DC2626", c2: "#DC2626" },
];

export function mountSharedSvgDefs(mountEl) {
  if (!mountEl) return;
  mountEl.textContent = "";

  const svg = svgEl("svg", { class: "sr-only", "aria-hidden": "true", width: "0", height: "0" });
  const defs = svgEl("defs");

  for (const g of AREA_GRADIENTS) {
    const grad = svgEl("linearGradient", { id: g.id, x1: "0", y1: "0", x2: "0", y2: "1" });
    grad.appendChild(svgEl("stop", { offset: "0%", "stop-color": g.color, "stop-opacity": g.topOpacity }));
    grad.appendChild(svgEl("stop", { offset: "100%", "stop-color": g.color, "stop-opacity": g.bottomOpacity }));
    defs.appendChild(grad);
  }

  for (const g of GAUGE_GRADIENTS) {
    const grad = svgEl("linearGradient", { id: g.id, x1: g.x1, y1: g.y1, x2: g.x2, y2: g.y2 });
    grad.appendChild(svgEl("stop", { offset: "0%", "stop-color": g.c1 }));
    grad.appendChild(svgEl("stop", { offset: "100%", "stop-color": g.c2 }));
    defs.appendChild(grad);
  }

  svg.appendChild(defs);
  mountEl.appendChild(svg);
}
