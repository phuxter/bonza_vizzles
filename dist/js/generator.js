// Tries many candidate layouts and keeps the fittest.
//
// A candidate is one solver run with its own seed, always on the grid the
// job gives. A layout is valid when it omits no more words than allowed.
// Fitness, best first: valid, then most words placed. A layout that places
// every word is perfect and ends the search.
//
// The search never reads a clock: the caller pulls steps from run() and
// decides when to stop, then calls best().
import { buildGrid, reservedKeys } from './grid.js';
import { createSolver } from './solver.js';

// job: { puzzle, grid, zones, words, solver: { directions, crossing, filler,
//        seed, maxOmit }, single }
// `single` runs exactly one candidate: { seed, effort }.
export function createGenerator(job) {
  const { puzzle, grid, zones, words } = job;
  const total = words.length;
  const maxOmit = Math.max(0, job.solver.maxOmit || 0);
  const model = buildGrid(puzzle, grid);
  const reserved = reservedKeys(model, zones);
  const cells = model.cells.filter((c) => !reserved.has(c.key)).map(({ u, v, key }) => ({ u, v, key }));
  let nextSeed = job.solver.seed >>> 0;
  let best = null;
  let current = null;
  let tried = 0;

  const isValid = (result) => result.unplaced.length <= maxOmit;

  function consider(result) {
    if (!best || result.placements.length > best.placements.length) best = result;
  }

  const report = (placed) => ({ tried, words: total, placed, bestPlaced: best ? best.placements.length : null });

  // One solver run. Yields progress and returns the finished layout.
  function* candidate(effort, seed = nextSeed++) {
    const solver = createSolver(cells, words, { ...job.solver, seed, effort });
    current = { solver };
    while (!solver.step(100)) yield report(solver.progress().placed);
    const result = { ...solver.finish(), cellWidth: grid.cellWidth, effort };
    current = null;
    tried++;
    consider(result);
    yield report(result.placements.length);
    return result;
  }

  function* run() {
    if (!total) return;
    if (job.single) return yield* candidate(job.single.effort, job.single.seed >>> 0);
    for (;;) {
      const result = yield* candidate('thorough');
      if (!result.unplaced.length) return;
    }
  }

  const describe = () => (best ? { ...best, valid: isValid(best), tried } : null);

  return {
    run,
    // The fittest layout so far, counting a search that was cut short.
    best() {
      if (current) {
        consider({ ...current.solver.finish(), cellWidth: grid.cellWidth, effort: null });
        current = null;
      }
      return describe();
    },
    // The fittest finished layout so far, without ending the run in progress.
    leader: describe,
    // Changes whenever a new layout takes the lead.
    leaderId: () => best,
  };
}
