// Runs the layout search off the main thread so the page stays responsive.
// Receives { type: 'start', job, timeLimit } then optionally { type: 'stop' };
// posts { type: 'progress', ... }, { type: 'best', result } whenever a new
// layout takes the lead, and finally
// { type: 'done', result, reason: 'finished' | 'time' | 'stopped' }.
// The clock lives here, outside the search, so each candidate stays repeatable.
import { createGenerator } from './generator.js';

let stopped = false;

onmessage = async (event) => {
  if (event.data.type === 'stop') {
    stopped = true;
    return;
  }
  const { job, timeLimit } = event.data;
  const generator = createGenerator(job);
  const started = Date.now();
  let lastReport = 0;
  let shown = null;
  let reason = 'finished';
  for (const progress of generator.run()) {
    const now = Date.now();
    if (stopped) reason = 'stopped';
    else if (!job.single && now - started >= timeLimit * 1000) reason = 'time';
    if (reason !== 'finished') break;
    if (now - lastReport < 120) continue;
    lastReport = now;
    postMessage({ type: 'progress', elapsed: (now - started) / 1000, ...progress });
    if (generator.leaderId() !== shown) {
      shown = generator.leaderId();
      postMessage({ type: 'best', result: generator.leader() });
    }
    // Yield so a stop message can arrive.
    await new Promise((resolve) => setTimeout(resolve));
  }
  postMessage({ type: 'done', result: generator.best(), reason });
};
