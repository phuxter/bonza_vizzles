// Sanity checks for the grid and solver: node scripts/check.mjs
import assert from 'node:assert/strict';
import { buildGrid, gridLines, reservedKeys, DIRECTIONS, cellKey } from '../dist/js/grid.js';
import { parseWords, solve } from '../dist/js/solver.js';
import { buildSvg, LAYERS } from '../dist/js/svg.js';
import { assignJumbles, lettersBasis } from '../dist/js/jumble.js';
import { pack, unpack, isPacked } from '../dist/js/pack.js';
import { createGenerator } from '../dist/js/generator.js';
import { writeFileSync } from 'node:fs';

const puzzle = { width: 490, height: 360 };
const gridSettings = { cellWidth: 24, angle: 30, offsetX: 0, offsetY: 0, edgeMode: 'most', margin: 0 };
const grid = buildGrid(puzzle, gridSettings);
assert.ok(grid.cells.length > 500, 'grid has cells');
for (const c of grid.cells) assert.ok(c.x >= 0 && c.x <= 490 && c.y >= 0 && c.y <= 360, 'cell centre inside puzzle');
const counts = Object.fromEntries(['bleed', 'most'].map((edgeMode) => [edgeMode, buildGrid(puzzle, { ...gridSettings, cellWidth: 32, edgeMode })]));
assert.ok(counts.most.cells.every((c) => c.inside >= 0.9 - 1e-6), 'mostly-inside cells are 90% or more inside');
assert.ok(counts.bleed.cells.length > counts.most.cells.length, 'bleed mode adds partial cells');
assert.ok(counts.most.cells.every((c) => counts.bleed.index.has(c.key)), 'bleed mode keeps every mostly-inside cell');
assert.equal(counts.bleed.cells.filter((c) => c.inside >= 0.9 - 1e-6).length, counts.most.cells.length, 'mostly-inside is bleed without the cells under 90%');
assert.ok(counts.bleed.cells.every((c) => c.inside > 0), 'bleed cells all touch the puzzle');
// The edges zone reserves exactly the cells cut by the outline, and a later erase stroke wins.
const edgeCells = counts.bleed.cells.filter((c) => c.inside < 1 - 1e-6);
const edges = reservedKeys(counts.bleed, [{ edges: true }]);
assert.ok(edgeCells.length > 60 && edges.size === edgeCells.length, 'edges zone reserves every edge cell');
assert.ok(edgeCells.every((c) => edges.has(c.key)), 'edges zone leaves whole cells alone');
assert.ok(reservedKeys(counts.bleed, [{ edges: true }, { erase: true, r: 40, pts: [[0, 0]] }]).size < edges.size, 'erasing after edges restores cells');
for (const [x1, y1, x2, y2] of gridLines(puzzle, gridSettings)) {
  for (const [x, y] of [[x1, y1], [x2, y2]]) assert.ok(x > -1e-6 && x < 490 + 1e-6 && y > -1e-6 && y < 360 + 1e-6, 'grid line clipped');
}

const zones = [
  { erase: false, r: 60, pts: [[120, 120], [200, 150]] },
  { erase: true, r: 15, pts: [[120, 120]] },
];
const reserved = reservedKeys(grid, zones);
const tile = grid.cells.find((c) => !reserved.has(c.key) && c.inside === 1);
const withTile = reservedKeys(grid, [...zones, { erase: false, tiles: [[tile.x + 1, tile.y]] }]);
assert.ok(withTile.has(tile.key) && withTile.size === reserved.size + 1, 'a tile zone reserves exactly the cell under its point');
assert.equal(reservedKeys(grid, [...zones, { erase: false, tiles: [[tile.x, tile.y]] }, { erase: true, tiles: [[tile.x, tile.y]] }]).size, reserved.size, 'an erase tile brings the cell back');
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
const upOnly = solve(cells, words, { seed: 7, directions: { DOWN: false, LEFT: false, RIGHT: false, NORTH: false, SOUTH: false } });
assert.ok(upOnly.placements.every((p) => p.dir === 'UP'), 'direction filter respected');
const vertical = solve(cells, words, { seed: 7, directions: { UP: false, DOWN: false, LEFT: false, RIGHT: false } });
assert.ok(vertical.placements.length > 0 && vertical.placements.every((p) => p.dir === 'NORTH' || p.dir === 'SOUTH'), 'words can run straight up and down');
for (const p of vertical.placements) {
  const [a, b] = p.cells.slice(0, 2).map((key) => grid.index.get(key));
  assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.sign(b.y - a.y) === (p.dir === 'SOUTH' ? 1 : -1), 'vertical words keep one x and step by a cell height');
}
assert.ok(result.placements.some((p) => p.dir === 'NORTH' || p.dir === 'SOUTH'), 'all six directions are used by default');

// A crowded grid: more effort never places fewer words, and stays repeatable.
const crowded = grid.cells.slice(0, 150);
const quick = solve(crowded, words, { seed: 3, crossing: 100, effort: 'quick' });
const thorough = solve(crowded, words, { seed: 3, crossing: 100, effort: 'thorough' });
assert.ok(quick.unplaced.length > 0, 'crowded grid cannot hold every word');
assert.ok(thorough.placements.length >= quick.placements.length, 'more effort does not place fewer words');
assert.deepEqual(solve(crowded, words, { seed: 3, crossing: 100, effort: 'thorough' }).letters, thorough.letters, 'long searches repeat for the same seed');
for (const r of [quick, thorough]) {
  const seen = new Map();
  for (const p of r.placements) p.cells.forEach((key, k) => {
    assert.equal(r.letters[key], p.word[k], 'crowded layout still spells every placed word');
    const axis = DIRECTIONS[p.dir].axis;
    assert.ok(!seen.has(`${key}:${axis}`), 'no two words share a cell along the same line');
    seen.set(`${key}:${axis}`, p.word);
  });
}
const tiny = solve(grid.cells.slice(0, 6), words, { seed: 1 });
assert.ok(tiny.unplaced.length > 0, 'reports words that do not fit');

const state = { name: 'Check & <test>', puzzle, grid: gridSettings, text: { fontSize: 8, fontFamily: 'Arial', bold: true } };
const allLayers = Object.fromEntries(LAYERS.map((l) => [l.id, true]));
const svg = buildSvg({ state, gridSettings, grid, reserved, result }, allLayers);
assert.equal((svg.match(/<text /g) || []).length, cells.length, 'one live text element per letter');
assert.equal((svg.match(/<line id="answer-/g) || []).length, words.length, 'one answer line per word');
for (const { id } of LAYERS) assert.ok(svg.includes(`<g id="${id}" `), `layer ${id} present`);
assert.ok(svg.includes('width="490mm"') && svg.includes('Check &amp; &lt;test&gt;'), 'mm size and escaped title');
assert.ok(!buildSvg({ state, gridSettings, grid, reserved, result }, { ...allLayers, answers: false }).includes('id="answers"'), 'unticked layer left out');
if (process.argv[2]) writeFileSync(process.argv[2], svg);

// Jumble: every letter gets its own cell holding that letter, spare cells first.
const live = grid.cells.filter((c) => result.letters[c.key] && !reserved.has(c.key));
const inWord = new Set(result.placements.flatMap((p) => p.cells));
const spareLetters = live.filter((c) => !inWord.has(c.key)).map((c) => result.letters[c.key]);
const jumbleWords = [spareLetters.slice(0, 5).join(''), 'REEF', 'QZXJ'];
const jumble = assignJumbles(live, result.letters, inWord, jumbleWords, 9);
const badgeKeys = jumble.assignments.flatMap((a) => a.cells).filter(Boolean);
assert.equal(new Set(badgeKeys).size, badgeKeys.length, 'no letter carries two jumble badges');
jumble.assignments.forEach((a) => a.cells.forEach((key, k) => key && assert.equal(result.letters[key], a.word[k], 'badge sits on a matching letter')));
assert.ok(jumble.assignments[0].cells.every((key) => key && !inWord.has(key)), 'spare letters are used before word letters');
assert.equal(jumble.missing, jumble.assignments.flatMap((a) => a.cells).filter((key) => !key).length, 'missing letters are counted');
assert.deepEqual(assignJumbles(live, result.letters, inWord, jumbleWords, 9), jumble, 'same seed gives the same badges');
assert.equal(lettersBasis(result.letters), lettersBasis({ ...result.letters }), 'basis is stable');
const jumbleSvg = buildSvg({ state, gridSettings, grid, reserved, result, jumble }, allLayers);
assert.equal((jumbleSvg.match(/<circle /g) || []).length, badgeKeys.length, 'one badge per assigned letter');
assert.ok(jumbleSvg.includes('<g id="jumble-2" data-word="REEF">'), 'badges are grouped per jumble word');

// Packed layout text unpacks to the same layout.
const layout = {
  name: 'Packed', words: words.join('\n'),
  settings: {
    puzzle, grid: { ...gridSettings, fixedWidth: false }, text: { fontSize: 8, bold: true, fontFamily: 'Arial' },
    solver: { filler: 'random', maxOmit: 2, timeLimit: 10, directions: { UP: true, DOWN: true, LEFT: false, RIGHT: true, NORTH: true, SOUTH: false } },
    layers: { ...allLayers, grid: false }, exportLayers: allLayers,
  },
  zones: [...zones, { edges: true }, { erase: true, tiles: [[tile.x, tile.y]] }],
  result: { ...result, cellWidth: gridSettings.cellWidth, effort: 'quick', valid: true, tried: 3 },
  jumble: { words: jumbleWords.join('\n'), result: { ...jumble, basis: lettersBasis(result.letters) } },
};
const packedText = JSON.stringify(pack(layout));
const unpacked = unpack(JSON.parse(packedText));
assert.ok(isPacked(JSON.parse(packedText)) && !isPacked(layout), 'packed text is recognised');
assert.deepEqual(unpacked.settings, layout.settings, 'settings survive packing');
assert.deepEqual(unpacked.result.letters, result.letters, 'letters survive packing');
assert.deepEqual(unpacked.result.placements, result.placements, 'placements survive packing');
assert.deepEqual(unpacked.jumble, layout.jumble, 'jumble words and badges survive packing');
assert.deepEqual([...reservedKeys(grid, unpacked.zones)].sort(), [...reservedKeys(grid, layout.zones)].sort(), 'zones reserve the same cells after packing');
assert.ok(packedText.length < JSON.stringify(layout).length / 4, 'packed text is under a quarter of the plain JSON');
console.log(`packed layout: ${packedText.length} characters, plain ${JSON.stringify(layout).length}`);

// Generator: runs `limit` steps of the search (or to its natural end) and returns the fittest layout.
function generate(job, limit = Infinity) {
  const generator = createGenerator(job);
  let steps = 0;
  for (const _ of generator.run()) if (++steps >= limit) break;
  return generator.best();
}
const baseJob = {
  puzzle, zones, words,
  grid: { ...gridSettings, cellWidth: 32, fixedWidth: true },
  solver: { seed: 5, crossing: 100, maxOmit: 0, prefer: 'words' },
};
const perfect = generate(baseJob);
assert.ok(perfect.valid && !perfect.unplaced.length && perfect.cellWidth === 32, 'fixed width stops at a perfect layout');
const single = { seed: perfect.seed, cellWidth: 32, effort: perfect.effort };
assert.deepEqual(generate({ ...baseJob, single }).letters, perfect.letters, 'a single run repeats the layout for its seed');

const cramped = { ...baseJob, grid: { ...baseJob.grid, cellWidth: 70 } };
const strict = generate(cramped, 300);
assert.ok(!strict.valid && strict.unplaced.length > 0, 'too few cells: best layout is reported as not valid');
const lenient = generate({ ...cramped, solver: { ...cramped.solver, maxOmit: strict.unplaced.length } }, 300);
assert.ok(lenient.valid, 'the omit allowance makes that layout valid');

const growing = { ...baseJob, grid: { ...baseJob.grid, cellWidth: 24, fixedWidth: false } };
const byWords = generate(growing, 4000);
assert.ok(byWords.valid && !byWords.unplaced.length && byWords.cellWidth > 24, 'variable width grows the cells while every word fits');
const byCells = generate({ ...growing, solver: { ...growing.solver, maxOmit: 5, prefer: 'cells' } }, 4000);
assert.ok(byCells.valid && byCells.unplaced.length <= 5, 'preferring cells stays within the omit allowance');
assert.ok(byCells.cellWidth >= byWords.cellWidth, 'allowing omissions never gives narrower cells');
console.log(`generator: all words at ${byWords.cellWidth} mm; ${byCells.placements.length} of ${words.length} at ${byCells.cellWidth} mm when 5 may be omitted`);

const dirs = {};
for (const p of result.placements) dirs[p.dir] = (dirs[p.dir] || 0) + 1;
console.log(`ok: ${grid.cells.length} cells, ${reserved.size} reserved, ${result.placements.length} words, ` +
  `${result.stats.crossings} crossings, ${result.stats.attempts} attempts, ${elapsed} ms`, dirs);
