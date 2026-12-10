// Tries many candidate layouts and keeps the fittest.
//
// A candidate is one solver run at a given cell width and seed. A layout is
// valid when it omits no more words than allowed. Fitness, best first:
//   prefer 'words': valid, then most words placed, then widest cells
//   prefer 'cells': valid, then widest cells, then most words placed
// With a fixed cell width only the word count varies, and a layout that
// places every word is perfect and ends the search.
//
// The search never reads a clock: the caller pulls steps from run() and
// decides when to stop, then calls best().
import { buildGrid, reservedKeys } from './grid.js';
import { createSolver } from './solver.js';

const WIDTH_STEP = 0.5;
const snap = (width) => Math.round(width / WIDTH_STEP) * WIDTH_STEP;

// job: { puzzle, grid, zones, words, solver: { directions, crossing, filler,
//        seed, maxOmit, prefer }, single }
// `single` runs exactly one candidate: { cellWidth, seed, effort }.
export function createGenerator(job) {
  const { puzzle, grid, zones, words } = job;
  const total = words.length;
  const maxOmit = Math.max(0, job.solver.maxOmit || 0);
  const preferCells = !grid.fixedWidth && job.solver.prefer === 'cells';
  const cellCache = new Map();
  let nextSeed = job.solver.seed >>> 0;
  let best = null;
  let current = null;
  let tried = 0;

  function cellsFor(width) {
    if (!cellCache.has(width)) {
      const model = buildGrid(puzzle, { ...grid, cellWidth: width });
      const reserved = reservedKeys(model, zones);
      cellCache.set(width, model.cells.filter((c) => !reserved.has(c.key)).map(({ u, v, key }) => ({ u, v, key })));
    }
    return cellCache.get(width);
  }

  const isValid = (result) => result.unplaced.length <= maxOmit;

  function better(a, b) {
    if (!b) return true;
    if (isValid(a) !== isValid(b)) return isValid(a);
    const words = a.placements.length - b.placements.length;
    const width = a.cellWidth - b.cellWidth;
    if (preferCells && isValid(a)) return width > 0 || (width === 0 && words > 0);
    return words > 0 || (words === 0 && width > 0);
  }

  function consider(result) {
    if (better(result, best)) best = result;
  }

  const report = (extra) => ({
    tried,
    words: total,
    bestPlaced: best ? best.placements.length : 0,
    bestWidth: best ? best.cellWidth : null,
    ...extra,
  });

  // One solver run. Yields progress and returns the finished layout.
  function* candidate(width, effort, seed = nextSeed++) {
    const solver = createSolver(cellsFor(width), words, { ...job.solver, seed, effort });
    current = { solver, width, effort };
    while (!solver.step(100)) yield report({ width, placed: solver.progress().placed });
    const result = { ...solver.finish(), cellWidth: width, effort };
    current = null;
    tried++;
    consider(result);
    yield report({ width, placed: result.placements.length });
    return result;
  }

  function* fixedWidth() {
    for (;;) {
      const result = yield* candidate(grid.cellWidth, 'thorough');
      if (!result.unplaced.length) return;
    }
  }

  function* variableWidth() {
    const min = snap(grid.cellWidth);
    const widest = snap(Math.min(puzzle.width, puzzle.height) / 2);
    // The narrowest cells hold the most words, so they set what is possible.
    let target = total - maxOmit;
    for (let attempt = 0; ; attempt++) {
      const result = yield* candidate(min, 'thorough');
      if (!result.unplaced.length) break;
      if (isValid(best) && (preferCells || attempt >= 2)) break;
    }
    if (!preferCells) target = best.placements.length;

    // A width passes when a quick run still places the target number of words.
    function* passes(width) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = yield* candidate(width, 'quick');
        if (result.placements.length >= target) return true;
      }
      return false;
    }

    // Widen in growing strides until a width fails, then close in on the edge.
    let low = min, high = null;
    for (let stride = 1; high === null; stride *= 2) {
      const width = Math.min(widest, low + stride);
      if (width > low && (yield* passes(width))) low = width;
      else high = width;
      if (low >= widest) high = widest + WIDTH_STEP;
    }
    while (high - low > WIDTH_STEP) {
      const mid = snap((low + high) / 2);
      if (yield* passes(mid)) low = mid;
      else high = mid;
    }

    // Spend the rest of the time pushing the edge with longer searches.
    for (let round = 0; low < widest; round++) {
      const width = Math.min(widest, low + WIDTH_STEP * (1 + (round % 2)));
      const result = yield* candidate(width, 'thorough');
      if (result.placements.length >= target) low = Math.max(low, width);
    }
  }

  function* run() {
    if (!total) return;
    if (job.single) yield* candidate(job.single.cellWidth, job.single.effort, job.single.seed >>> 0);
    else if (grid.fixedWidth) yield* fixedWidth();
    else yield* variableWidth();
  }

  return {
    run,
    // The fittest layout so far, counting a search that was cut short.
    best() {
      if (current) {
        consider({ ...current.solver.finish(), cellWidth: current.width, effort: null });
        current = null;
      }
      return best ? { ...best, valid: isValid(best), tried } : null;
    },
    // The fittest finished layout so far, without ending the run in progress.
    leader() {
      return best ? { ...best, valid: isValid(best), tried } : null;
    },
    // Changes whenever a new layout takes the lead.
    leaderId: () => best,
  };
}
