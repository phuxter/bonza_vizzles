// How many words fit? Runs the embedded word lists against a puzzle with
// feature zones roughly where the island artwork has them.
//   node scripts/capacity.mjs [effort] [cellWidth ...]
import { readFileSync } from 'node:fs';
import { buildGrid, reservedKeys } from '../dist/js/grid.js';
import { parseWords, solve, EFFORTS } from '../dist/js/solver.js';

const puzzle = { width: 490, height: 360 };
const effort = EFFORTS[process.argv[2]] ? process.argv[2] : 'thorough';
const widths = process.argv.slice(3).map(Number).filter(Boolean);
if (!widths.length) widths.push(32, 30, 28, 26, 24);

// Feature art footprints as brush strokes, in fractions of the puzzle size.
const at = (fx, fy) => [fx * puzzle.width, fy * puzzle.height];
const stroke = (r, ...pts) => ({ erase: false, r, pts: pts.map((p) => at(...p)) });
export const ISLAND_ZONES = [
  stroke(20, [0.06, 0.32], [0.17, 0.2], [0.31, 0.13]), // anaconda
  stroke(24, [0.27, 0.3]), // palm
  stroke(26, [0.6, 0.2], [0.6, 0.26]), // pineapple
  stroke(48, [0.84, 0.08], [0.95, 0.18]), // temple
  stroke(22, [0.12, 0.47], [0.23, 0.47]), // crab
  stroke(20, [0.39, 0.52], [0.39, 0.66]), // pelican
  stroke(28, [0.68, 0.64]), // anchor
  stroke(24, [0.12, 0.8], [0.32, 0.8]), // whale
  stroke(34, [0.43, 0.88], [0.57, 0.88]), // kraken
  stroke(30, [0.78, 0.9], [0.95, 0.9]), // shipwreck
  stroke(22, [0.05, 0.97]), // mermaid
];

const lists = ['island', 'space', 'medieval'].map((id) => [id, parseWords(JSON.parse(readFileSync(new URL(`../dist/embedded/${id}.json`, import.meta.url))).words)]);
const seeds = [1, 2, 3];
console.log(`effort ${effort}, seeds ${seeds.join(',')}, crossing 100%. Columns: words placed of 100 per seed.`);
for (const zoned of [false, true]) {
  for (const edgeMode of ['most', 'bleed']) {
    for (const cellWidth of widths) {
      const grid = buildGrid(puzzle, { cellWidth, angle: 30, offsetX: 0, offsetY: 0, margin: 0, edgeMode });
      const reserved = reservedKeys(grid, zoned ? ISLAND_ZONES : []);
      const cells = grid.cells.filter((c) => !reserved.has(c.key));
      const row = lists.map(([id, words]) => {
        const started = Date.now();
        const placed = seeds.map((seed) => solve(cells, words, { seed, crossing: 100, effort }).placements.length);
        return `${id} ${placed.join(' ')} (${Math.round((Date.now() - started) / seeds.length)} ms)`;
      });
      console.log(`${zoned ? 'zones' : 'open '} ${edgeMode.padEnd(5)} cell ${cellWidth} mm: ${cells.length} free of ${grid.cells.length} | ${row.join(' | ')}`);
    }
  }
}
