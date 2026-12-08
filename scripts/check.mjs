// Sanity checks for the grid and solver: node scripts/check.mjs
import assert from 'node:assert/strict';
import { buildGrid, gridLines, reservedKeys, DIRECTIONS, cellKey } from '../dist/js/grid.js';
import { parseWords, solve } from '../dist/js/solver.js';
import { buildSvg, LAYERS } from '../dist/js/svg.js';
import { writeFileSync } from 'node:fs';

const puzzle = { width: 490, height: 360 };
const gridSettings = { cellWidth: 24, angle: 30, offsetX: 0, offsetY: 0, edgeMode: 'centre', margin: 0 };
const grid = buildGrid(puzzle, gridSettings);
assert.ok(grid.cells.length > 500, 'grid has cells');
for (const c of grid.cells) assert.ok(c.x >= 0 && c.x <= 490 && c.y >= 0 && c.y <= 360, 'cell centre inside puzzle');
const whole = buildGrid(puzzle, { ...gridSettings, edgeMode: 'whole' });
assert.ok(whole.cells.length < grid.cells.length, 'whole-cell mode drops edge cells');
const counts = Object.fromEntries(['bleed', 'centre', 'most', 'whole'].map((edgeMode) => [edgeMode, buildGrid(puzzle, { ...gridSettings, cellWidth: 32, edgeMode })]));
assert.ok(counts.most.cells.length < counts.centre.cells.length && counts.most.cells.length > counts.whole.cells.length, '70%+ mode sits between centre and whole');
assert.ok(counts.whole.cells.every((c) => counts.most.index.has(c.key)), '70%+ mode keeps every whole cell');
assert.ok(counts.bleed.cells.length > counts.centre.cells.length, 'bleed mode adds cells centred outside');
assert.ok(counts.centre.cells.every((c) => counts.bleed.index.has(c.key)), 'bleed mode keeps every centre cell');
assert.ok(counts.bleed.cells.every((c) => c.inside > 0), 'bleed cells all touch the puzzle');
// An edge stroke along the top outline reserves edge cells only.
const topEdge = reservedKeys(counts.bleed, [{ erase: false, edge: true, r: 12, pts: [[0, 0], [490, 0]] }]);
assert.ok(topEdge.size > 10, 'edge stroke reserves cells');
for (const key of topEdge) assert.ok(counts.bleed.index.get(key).inside < 1, 'edge stroke leaves whole cells alone');
const wide = { erase: false, r: 40, pts: [[0, 0], [490, 0]] };
assert.ok([...reservedKeys(counts.bleed, [wide])].some((key) => counts.bleed.index.get(key).inside === 1), 'plain stroke reaches whole cells');
assert.ok([...reservedKeys(counts.bleed, [{ ...wide, edge: true }])].every((key) => counts.bleed.index.get(key).inside < 1), 'wide edge stroke still skips whole cells');
for (const [x1, y1, x2, y2] of gridLines(puzzle, gridSettings)) {
  for (const [x, y] of [[x1, y1], [x2, y2]]) assert.ok(x > -1e-6 && x < 490 + 1e-6 && y > -1e-6 && y < 360 + 1e-6, 'grid line clipped');
}

const zones = [
  { erase: false, r: 60, pts: [[120, 120], [200, 150]] },
  { erase: true, r: 15, pts: [[120, 120]] },
];
const reserved = reservedKeys(grid, zones);
assert.ok(reserved.size > 20, 'zone reserves cells');
const cells = grid.cells.filter((c) => !reserved.has(c.key));

const words = parseWords(`Coconut\nReef\nShell\nJungle\nBanana\nTreasure\nAhoy\nMatey\nPlunder\nShip wreck\nScallywag
Dolphin\nShark\nTurtle\nOctopus\nStingray\nFiji\nBali\nHawaii\nTahiti\nJamaica\nreef`);
assert.equal(words.length, 21, 'duplicates removed');
assert.ok(words.includes('SHIPWRECK'), 'spaces stripped');

const started = Date.now();
const result = solve(cells, words, { seed: 42, crossing: 50 });
const elapsed = Date.now() - started;
assert.deepEqual(result.unplaced, [], 'all words placed');
assert.deepEqual(result.duplicates, [], 'no accidental copies');
assert.equal(Object.keys(result.letters).length, cells.length, 'every usable cell has a letter');
for (const key of reserved) assert.ok(!(key in result.letters), 'reserved cells stay empty');
for (const p of result.placements) {
  const { du, dv } = DIRECTIONS[p.dir];
  const [u0, v0] = p.cells[0].split(',').map(Number);
  p.cells.forEach((key, k) => {
    assert.equal(key, cellKey(u0 + du * k, v0 + dv * k), 'word runs straight along its direction');
    assert.equal(result.letters[key], p.word[k], 'letters spell the word');
  });
}
const again = solve(cells, words, { seed: 42, crossing: 50 });
assert.deepEqual(again.letters, result.letters, 'same seed gives same layout');
const noCross = solve(cells, words, { seed: 7, crossing: 0 });
assert.equal(noCross.stats.crossings, 0, 'crossing 0 means no shared letters');
const upOnly = solve(cells, words, { seed: 7, directions: { DOWN: false, LEFT: false, RIGHT: false } });
assert.ok(upOnly.placements.every((p) => p.dir === 'UP'), 'direction filter respected');

const tiny = solve(grid.cells.slice(0, 6), words, { seed: 1 });
assert.ok(tiny.unplaced.length > 0, 'reports words that do not fit');

const state = { name: 'Check & <test>', puzzle, grid: gridSettings, text: { fontSize: 8, fontFamily: 'Arial', bold: true } };
const allLayers = Object.fromEntries(LAYERS.map((l) => [l.id, true]));
const svg = buildSvg({ state, grid, reserved, result }, allLayers);
assert.equal((svg.match(/<text /g) || []).length, cells.length, 'one live text element per letter');
assert.equal((svg.match(/<line id="answer-/g) || []).length, words.length, 'one answer line per word');
for (const { id } of LAYERS) assert.ok(svg.includes(`<g id="${id}" `), `layer ${id} present`);
assert.ok(svg.includes('width="490mm"') && svg.includes('Check &amp; &lt;test&gt;'), 'mm size and escaped title');
assert.ok(!buildSvg({ state, grid, reserved, result }, { ...allLayers, answers: false }).includes('id="answers"'), 'unticked layer left out');
if (process.argv[2]) writeFileSync(process.argv[2], svg);

const dirs = {};
for (const p of result.placements) dirs[p.dir] = (dirs[p.dir] || 0) + 1;
console.log(`ok: ${grid.cells.length} cells, ${reserved.size} reserved, ${result.placements.length} words, ` +
  `${result.stats.crossings} crossings, ${result.stats.attempts} attempts, ${elapsed} ms`, dirs);
