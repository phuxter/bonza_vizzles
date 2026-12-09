// Runs the layout search off the main thread so the page stays responsive.
// Receives { type: 'start', cells, words, options } then optionally
// { type: 'stop' }; posts { type: 'progress', ... } and finally
// { type: 'done', result, stopped }.
import { createSolver } from './solver.js';

let stopped = false;

onmessage = async (event) => {
  if (event.data.type === 'stop') {
    stopped = true;
    return;
  }
  const { cells, words, options } = event.data;
  const solver = createSolver(cells, words, options);
  let lastReport = 0;
  while (!stopped && !solver.step(100)) {
    // The clock only paces progress reports; it never affects the layout.
    if (Date.now() - lastReport < 120) continue;
    lastReport = Date.now();
    postMessage({ type: 'progress', ...solver.progress() });
    // Yield so a stop message can arrive.
    await new Promise((resolve) => setTimeout(resolve));
  }
  postMessage({ type: 'done', result: solver.finish(), stopped });
};
