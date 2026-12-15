export function detectSeriesTransition(prevItems, nextItems) {
  if (!nextItems || nextItems.length === 0) {
    return { mode: "idle", prevItems: [], nextItems: [], shiftCount: 0 };
  }
  if (!prevItems || prevItems.length === 0) {
    return { mode: "rise", prevItems: [], nextItems, shiftCount: 0 };
  }
  if (
    prevItems.length === nextItems.length &&
    prevItems.every((p, idx) => p.proc_result_id === nextItems[idx].proc_result_id)
  ) {
    return { mode: "idle", prevItems, nextItems, shiftCount: 0 };
  }

  const firstNextId = nextItems[0].proc_result_id;
  for (let shift = 1; shift < prevItems.length; shift++) {
    if (prevItems[shift].proc_result_id !== firstNextId) continue;
    const overlapLen = Math.min(prevItems.length - shift, nextItems.length);
    let match = true;
    for (let j = 0; j < overlapLen; j++) {
      if (prevItems[shift + j].proc_result_id !== nextItems[j].proc_result_id) {
        match = false;
        break;
      }
    }
    if (match && overlapLen > 0) {
      return { mode: "shift", prevItems, nextItems, shiftCount: shift };
    }
  }

  if (prevItems[prevItems.length - 1].proc_result_id === nextItems[nextItems.length - 1].proc_result_id) {
    return { mode: "idle", prevItems, nextItems, shiftCount: 0 };
  }
  return { mode: "rise", prevItems: [], nextItems, shiftCount: 0 };
}

export function computeAnimatedPoints(plan, progress, padLeft, plotW, getY) {
  const mode = plan.mode;
  const prevItems = plan.prevItems;
  const nextItems = plan.nextItems;
  const shiftCount = plan.shiftCount;
  const p = Math.min(Math.max(progress, 0), 1);

  const getX = (idx, total) => (total <= 1 ? padLeft + plotW : padLeft + (idx / (total - 1)) * plotW);

  if (nextItems.length === 0) return { coords: [], dotCoords: [] };

  if (mode === "idle" || p >= 1) {
    const coords = nextItems.map((item, idx) => ({
      x: getX(idx, nextItems.length),
      y: getY(item.result),
      item,
    }));
    return { coords, dotCoords: coords };
  }

  if (mode === "rise" || prevItems.length === 0 || shiftCount <= 0) {
    const coords = nextItems.map((item, idx) => ({
      x: getX(idx, nextItems.length),
      y: getY(item.result * p),
      item,
    }));
    return { coords, dotCoords: coords };
  }

  const prevLen = prevItems.length;
  const nextLen = nextItems.length;
  const overlapLen = Math.min(prevLen - shiftCount, nextLen);
  const stepX = nextLen > 1 ? plotW / (nextLen - 1) : plotW;
  const getShiftedEndX = (idx) =>
    nextLen <= 1 ? padLeft + plotW + idx * stepX : padLeft + (idx / (nextLen - 1)) * plotW;

  const coords = [];
  for (let i = 0; i < shiftCount; i++) {
    const item = prevItems[i];
    const startX = getX(i, prevLen);
    const endX = getShiftedEndX(i - shiftCount);
    coords.push({ x: startX + (endX - startX) * p, y: getY(item.result), item, isOutgoing: true });
  }
  for (let j = 0; j < overlapLen; j++) {
    const item = nextItems[j];
    const startX = getX(shiftCount + j, prevLen);
    const endX = getShiftedEndX(j);
    coords.push({ x: startX + (endX - startX) * p, y: getY(item.result), item });
  }
  const prevLastVal = prevItems[prevLen - 1].result;
  const prevLastX = getX(prevLen - 1, prevLen);
  for (let j = overlapLen; j < nextLen; j++) {
    const item = nextItems[j];
    const endX = getShiftedEndX(j);
    const x = j === nextLen - 1 ? endX : prevLastX + (endX - prevLastX) * p;
    const val = prevLastVal + (item.result - prevLastVal) * p;
    coords.push({ x, y: getY(val), item, isNew: true });
  }
  return { coords, dotCoords: coords.filter((c) => !c.isOutgoing) };
}

export function buildSmoothAreaPaths(coords, baselineY, padLeft) {
  const n = coords.length;
  if (n === 0) return { linePath: "", areaPath: "" };
  const fmt = (v) => v.toFixed(1);
  const baseStr = fmt(baselineY);

  if (n === 1) {
    const p = coords[0];
    const linePath = "M " + fmt(padLeft) + "," + fmt(p.y) + " L " + fmt(p.x) + "," + fmt(p.y);
    const areaPath = linePath + " L " + fmt(p.x) + "," + baseStr + " L " + fmt(padLeft) + "," + baseStr + " Z";
    return { linePath, areaPath };
  }

  const dx = new Array(n - 1);
  const slopes = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const h = coords[i + 1].x - coords[i].x;
    dx[i] = h;
    slopes[i] = h > 1e-6 ? (coords[i + 1].y - coords[i].y) / h : 0;
  }

  const tangents = new Array(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];

  for (let i = 1; i < n - 1; i++) {
    const sPrev = slopes[i - 1];
    const sNext = slopes[i];
    if (sPrev === 0 || sNext === 0 || sPrev * sNext <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = 2 * dx[i] + dx[i - 1];
      const w2 = dx[i] + 2 * dx[i - 1];
      tangents[i] = (w1 + w2) / (w1 / sPrev + w2 / sNext);
    }
  }

  for (let i = 0; i < n - 1; i++) {
    const s = slopes[i];
    if (Math.abs(s) < 1e-9) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / s;
      const b = tangents[i + 1] / s;
      const hyp = Math.hypot(a, b);
      if (hyp > 3) {
        const scale = 3 / hyp;
        tangents[i] = scale * a * s;
        tangents[i + 1] = scale * b * s;
      }
    }
  }

  const segs = ["M " + fmt(coords[0].x) + "," + fmt(coords[0].y)];
  for (let i = 0; i < n - 1; i++) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const h = dx[i];
    if (h <= 1e-6) {
      segs.push("L " + fmt(p1.x) + "," + fmt(p1.y));
    } else {
      const cp1x = p0.x + h / 3;
      const cp1y = p0.y + (tangents[i] * h) / 3;
      const cp2x = p1.x - h / 3;
      const cp2y = p1.y - (tangents[i + 1] * h) / 3;
      segs.push(
        "C " +
          fmt(cp1x) + "," + fmt(cp1y) + " " +
          fmt(cp2x) + "," + fmt(cp2y) + " " +
          fmt(p1.x) + "," + fmt(p1.y)
      );
    }
  }
  const linePath = segs.join(" ");
  const areaPath =
    linePath + " L " + fmt(coords[n - 1].x) + "," + baseStr + " L " + fmt(coords[0].x) + "," + baseStr + " Z";
  return { linePath, areaPath };
}
