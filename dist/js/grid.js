// Isometric grid geometry. All distances are millimetres.
//
// Cells are diamonds addressed by integer (u, v). +u runs south-east and +v
// runs south-west, so the cell centre is:
//   x = originX + (u - v) * W / 2
//   y = originY + (u + v) * H / 2
// where W and H are the diamond's full width and height.

export const DIRECTIONS = {
  UP: { du: -1, dv: 0, axis: 1, label: 'Up', compass: 'NW' },
  DOWN: { du: 1, dv: 0, axis: 1, label: 'Down', compass: 'SE' },
  LEFT: { du: 0, dv: 1, axis: 2, label: 'Left', compass: 'SW' },
  RIGHT: { du: 0, dv: -1, axis: 2, label: 'Right', compass: 'NE' },
};
export const DIRECTION_NAMES = Object.keys(DIRECTIONS);

export const cellKey = (u, v) => `${u},${v}`;

// Diamond size and lattice origin derived from the settings.
export function metrics(puzzle, grid) {
  const W = grid.cellWidth;
  const H = W * Math.tan((grid.angle * Math.PI) / 180);
  return {
    W,
    H,
    originX: puzzle.width / 2 + grid.offsetX,
    originY: puzzle.height / 2 + grid.offsetY,
  };
}

export function cellCentre(m, u, v) {
  return [m.originX + ((u - v) * m.W) / 2, m.originY + ((u + v) * m.H) / 2];
}

// Nearest cell to a point.
export function pointToCell(m, x, y) {
  const a = (x - m.originX) / (m.W / 2);
  const b = (y - m.originY) / (m.H / 2);
  return [Math.round((a + b) / 2), Math.round((b - a) / 2)];
}

export function diamondPoints(m, x, y) {
  return [
    [x, y - m.H / 2],
    [x + m.W / 2, y],
    [x, y + m.H / 2],
    [x - m.W / 2, y],
  ];
}

// Share of a diamond's area that lies inside the rectangle x0..x1, y0..y1.
function insideFraction(m, x, y, x0, y0, x1, y1) {
  let poly = diamondPoints(m, x, y);
  // Sutherland–Hodgman clip against each side; `axis` is 0 for x, 1 for y.
  for (const [axis, limit, sign] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]]) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const da = (a[axis] - limit) * sign, db = (b[axis] - limit) * sign;
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    poly = out;
    if (poly.length < 3) return 0;
  }
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / (m.W * m.H);
}

// Smallest inside share that edgeMode 'most' keeps.
export const MOST_FRACTION = 0.7;

// Every cell that belongs to the cropped puzzle, by edgeMode:
//   'bleed'  any part of the diamond is inside the rectangle
//   'centre' the cell centre is inside
//   'most'   at least 70% of the diamond is inside
//   'whole'  the entire diamond is inside
// margin shrinks the rectangle on all sides first. Each cell records `inside`,
// the share of its diamond within that rectangle; edge cells have inside < 1.
export function buildGrid(puzzle, grid) {
  const m = metrics(puzzle, grid);
  const margin = Math.max(0, grid.margin || 0);
  const eps = 1e-6;
  const x0 = margin, x1 = puzzle.width - margin;
  const y0 = margin, y1 = puzzle.height - margin;
  const reach = Math.ceil(puzzle.width / m.W + puzzle.height / m.H) + 4;
  const [cu, cv] = pointToCell(m, puzzle.width / 2, puzzle.height / 2);
  const cells = [];
  const index = new Map();
  for (let u = cu - reach; u <= cu + reach; u++) {
    for (let v = cv - reach; v <= cv + reach; v++) {
      const [x, y] = cellCentre(m, u, v);
      if (x < x0 - m.W / 2 || x > x1 + m.W / 2 || y < y0 - m.H / 2 || y > y1 + m.H / 2) continue;
      const inside = insideFraction(m, x, y, x0, y0, x1, y1);
      let keep;
      if (grid.edgeMode === 'bleed') keep = inside > eps;
      else if (grid.edgeMode === 'whole') keep = inside >= 1 - eps;
      else if (grid.edgeMode === 'most') keep = inside >= MOST_FRACTION - eps;
      else keep = x >= x0 - eps && x <= x1 + eps && y >= y0 - eps && y <= y1 + eps;
      if (!keep) continue;
      const cell = { u, v, x, y, key: cellKey(u, v), inside: Math.min(1, inside) };
      index.set(cell.key, cell);
      cells.push(cell);
    }
  }
  // Reading order: top to bottom, then left to right.
  cells.sort((a, b) => a.y - b.y || a.x - b.x);
  return { ...m, cells, index, width: puzzle.width, height: puzzle.height, margin };
}

// Liang–Barsky clip of the infinite line p + t*d to the rectangle.
function clipLine(px, py, dx, dy, w, h) {
  let t0 = -Infinity, t1 = Infinity;
  const edges = [[-dx, px], [dx, w - px], [-dy, py], [dy, h - py]];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
  }
  if (t0 >= t1) return null;
  return [px + t0 * dx, py + t0 * dy, px + t1 * dx, py + t1 * dy];
}

// Iso grid lines (the cell boundaries) clipped to the puzzle rectangle,
// as [x1, y1, x2, y2] segments.
export function gridLines(puzzle, grid) {
  const m = metrics(puzzle, grid);
  const reach = Math.ceil(puzzle.width / m.W + puzzle.height / m.H) + 4;
  const [cu, cv] = pointToCell(m, puzzle.width / 2, puzzle.height / 2);
  const lines = [];
  for (let k = -reach; k <= reach; k++) {
    // Boundary between u = cu+k and cu+k+1: runs along the v axis (SW).
    let [x, y] = cellCentre(m, cu + k + 0.5, cv);
    let seg = clipLine(x, y, -m.W / 2, m.H / 2, puzzle.width, puzzle.height);
    if (seg) lines.push(seg);
    // Boundary between v = cv+k and cv+k+1: runs along the u axis (SE).
    [x, y] = cellCentre(m, cu, cv + k + 0.5);
    seg = clipLine(x, y, m.W / 2, m.H / 2, puzzle.width, puzzle.height);
    if (seg) lines.push(seg);
  }
  return lines;
}

function distToSegmentSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + t * dx - px, qy = ay + t * dy - py;
  return qx * qx + qy * qy;
}

function strokeCovers(stroke, x, y) {
  const r2 = stroke.r * stroke.r;
  const pts = stroke.pts;
  if (pts.length === 1) return distToSegmentSq(x, y, pts[0][0], pts[0][1], pts[0][0], pts[0][1]) <= r2;
  for (let i = 1; i < pts.length; i++) {
    if (distToSegmentSq(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= r2) return true;
  }
  return false;
}

// Keys of cells reserved for feature art. Zones are brush strokes in mm
// ({ erase, edge, r, pts }); the latest stroke covering a cell decides it.
// A stroke covers a cell when it reaches the cell centre. Edge strokes only
// affect edge cells, and reach them through the nearest point on the puzzle
// rectangle so a pass along the outline catches centres that lie outside it.
export function reservedKeys(gridModel, zones) {
  const reserved = new Set();
  if (!zones.length) return reserved;
  const { margin, width, height } = gridModel;
  for (const cell of gridModel.cells) {
    const isEdge = cell.inside < 1 - 1e-6;
    const ex = Math.min(width - margin, Math.max(margin, cell.x));
    const ey = Math.min(height - margin, Math.max(margin, cell.y));
    for (let i = zones.length - 1; i >= 0; i--) {
      const zone = zones[i];
      if (zone.edge && !isEdge) continue;
      if (zone.edge ? strokeCovers(zone, ex, ey) : strokeCovers(zone, cell.x, cell.y)) {
        if (!zone.erase) reserved.add(cell.key);
        break;
      }
    }
  }
  return reserved;
}
