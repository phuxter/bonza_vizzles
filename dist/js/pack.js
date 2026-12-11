// Packed layout format: the same content as a layout file, squeezed to fit
// in one spreadsheet cell. Not meant to be read by people.
//
//   { f: 'bvws3', n: name,
//     p: [width, height],
//     g: [cellWidth, angle, offsetX, offsetY, margin, bleed, fixedWidth],
//     t: [fontSize, bold, fontFamily],
//     s: [fillerFromWords, maxOmit, timeLimit, directionBits],
//     l: layerBits, x: exportLayerBits,
//     w: words text, z: zones,
//     r: result, j: [jumble words text, jumble result] }
//
// Bits follow the order of DIRECTION_NAMES and LAYERS. Zone points are
// tenths of a millimetre: ['t', erase, x, y, …] for tiles,
// ['b', erase, r, x, y, …] for a round brush stroke, 'e' for the edges.
//
// Cells are numbered inside the (u, v) box around the lettered cells:
// id = (u - u0) * vCount + (v - v0). In the result,
//   o: [u0, v0, vCount]
//   l: the box's letters in id order, a number standing for that many
//      cells without a letter
//   p: per placed word: word (its index in the word list, or its text),
//      id of its first cell, direction index
//   a: [attempts, moves, crossings, wordCells, cells]
// and the jumble result lists, per word, its text then the id of each
// letter's cell (-1 where none was found).
import { DIRECTIONS, DIRECTION_NAMES, cellKey } from './grid.js';
import { parseWords } from './solver.js';
import { lettersBasis } from './jumble.js';
import { LAYERS } from './svg.js';

export const PACKED = 'bvws3';
export const isPacked = (data) => !!data && data.f === PACKED;

const LAYER_IDS = LAYERS.map((l) => l.id);
const toBits = (names, flags) => names.reduce((bits, name, i) => bits | (flags?.[name] ? 1 << i : 0), 0);
const fromBits = (names, bits) => Object.fromEntries(names.map((name, i) => [name, !!(bits & (1 << i))]));
const tenths = (points) => points.flatMap(([x, y]) => [Math.round(x * 10), Math.round(y * 10)]);
function fromTenths(flat) {
  const points = [];
  for (let i = 0; i + 1 < flat.length; i += 2) points.push([flat[i] / 10, flat[i + 1] / 10]);
  return points;
}
const parseKey = (key) => key.split(',').map(Number);

function packZone(zone) {
  if (zone.edges) return 'e';
  if (zone.tiles) return ['t', zone.erase ? 1 : 0, ...tenths(zone.tiles)];
  return ['b', zone.erase ? 1 : 0, zone.r, ...tenths(zone.pts)];
}

function unpackZone(zone) {
  if (zone === 'e') return { edges: true };
  if (zone[0] === 't') return { erase: !!zone[1], tiles: fromTenths(zone.slice(2)) };
  return { erase: !!zone[1], r: zone[2], pts: fromTenths(zone.slice(3)) };
}

function packResult(result, words, stale) {
  const cells = Object.keys(result.letters).map(parseKey);
  const u0 = Math.min(...cells.map((c) => c[0]));
  const v0 = Math.min(...cells.map((c) => c[1]));
  const uCount = Math.max(...cells.map((c) => c[0])) - u0 + 1;
  const vCount = Math.max(...cells.map((c) => c[1])) - v0 + 1;
  const id = (key) => {
    const [u, v] = parseKey(key);
    return (u - u0) * vCount + (v - v0);
  };
  let letters = '', gap = 0;
  for (let u = 0; u < uCount; u++) {
    for (let v = 0; v < vCount; v++) {
      const letter = result.letters[cellKey(u + u0, v + v0)];
      if (!letter) {
        gap++;
        continue;
      }
      if (gap) letters += gap;
      gap = 0;
      letters += letter;
    }
  }
  const s = result.stats || {};
  return {
    s: result.seed, c: result.cellWidth, e: result.effort, v: result.valid ? 1 : 0, t: result.tried || 0,
    o: [u0, v0, vCount],
    l: letters,
    p: result.placements.flatMap((p) => {
      const index = words.indexOf(p.word);
      return [index < 0 ? p.word : index, id(p.cells[0]), DIRECTION_NAMES.indexOf(p.dir)];
    }),
    u: result.unplaced, d: result.duplicates,
    a: [s.attempts || 0, s.moves || 0, s.crossings || 0, s.wordCells || 0, s.cells || 0],
    x: stale ? 1 : 0,
    id,
  };
}

function unpackResult(r, words) {
  const [u0, v0, vCount] = r.o;
  const key = (id) => cellKey(Math.floor(id / vCount) + u0, (id % vCount) + v0);
  const letters = {};
  let id = 0;
  for (const part of r.l.match(/\d+|[A-Z]/g) || []) {
    if (part >= 'A') letters[key(id++)] = part;
    else id += Number(part);
  }
  const placements = [];
  for (let i = 0; i + 2 < r.p.length; i += 3) {
    const word = typeof r.p[i] === 'number' ? words[r.p[i]] : r.p[i];
    const dir = DIRECTION_NAMES[r.p[i + 2]];
    if (typeof word !== 'string' || !dir) continue;
    const [u, v] = parseKey(key(r.p[i + 1]));
    const { du, dv } = DIRECTIONS[dir];
    placements.push({ word, dir, cells: [...word].map((_, k) => cellKey(u + du * k, v + dv * k)) });
  }
  const [attempts, moves, crossings, wordCells, cells] = r.a || [];
  return {
    result: {
      seed: r.s, cellWidth: r.c, effort: r.e, valid: !!r.v, tried: r.t, letters, placements,
      unplaced: r.u || [], duplicates: r.d || [],
      stats: { attempts, moves, crossings, wordCells, cells },
    },
    key,
  };
}

// layout: a version 2 layout object. stale: whether its letters are out of
// date with its words, zones or search settings.
export function pack(layout, stale = false) {
  const { puzzle, grid, text, solver, layers, exportLayers } = layout.settings;
  const out = {
    f: PACKED,
    n: layout.name,
    p: [puzzle.width, puzzle.height],
    g: [grid.cellWidth, grid.angle, grid.offsetX, grid.offsetY, grid.margin, grid.edgeMode === 'bleed' ? 1 : 0, grid.fixedWidth ? 1 : 0],
    t: [text.fontSize, text.bold ? 1 : 0, text.fontFamily],
    s: [solver.filler === 'wordletters' ? 1 : 0, solver.maxOmit, solver.timeLimit, toBits(DIRECTION_NAMES, solver.directions)],
    l: toBits(LAYER_IDS, layers),
    x: toBits(LAYER_IDS, exportLayers),
    w: layout.words,
    z: layout.zones.map(packZone),
  };
  const jumble = layout.jumble || { words: '', result: null };
  let packedJumble = null;
  if (layout.result) {
    const { id, ...result } = packResult(layout.result, parseWords(layout.words), stale);
    out.r = result;
    if (jumble.result) {
      packedJumble = [jumble.result.seed, jumble.result.missing, jumble.result.assignments.map((a) => [a.word, ...a.cells.map((key) => (key ? id(key) : -1))])];
    }
  }
  if (jumble.words || packedJumble) out.j = [jumble.words, packedJumble];
  return out;
}

// Returns a version 2 layout object. Its result carries `stale` in place
// of the geometry and input signatures, which the app works out again.
export function unpack(data) {
  const layout = {
    version: 2,
    name: data.n,
    settings: {
      puzzle: { width: data.p[0], height: data.p[1] },
      grid: { cellWidth: data.g[0], angle: data.g[1], offsetX: data.g[2], offsetY: data.g[3], margin: data.g[4], edgeMode: data.g[5] ? 'bleed' : 'most', fixedWidth: !!data.g[6] },
      text: { fontSize: data.t[0], bold: !!data.t[1], fontFamily: data.t[2] },
      solver: { filler: data.s[0] ? 'wordletters' : 'random', maxOmit: data.s[1], timeLimit: data.s[2], directions: fromBits(DIRECTION_NAMES, data.s[3]) },
      layers: fromBits(LAYER_IDS, data.l),
      exportLayers: fromBits(LAYER_IDS, data.x),
    },
    words: data.w,
    zones: (data.z || []).map(unpackZone),
    result: null,
    jumble: { words: data.j?.[0] || '', result: null },
  };
  if (data.r) {
    const { result, key } = unpackResult(data.r, parseWords(data.w));
    layout.result = { ...result, stale: !!data.r.x };
    const packedJumble = data.j?.[1];
    if (packedJumble) {
      layout.jumble.result = {
        seed: packedJumble[0],
        missing: packedJumble[1],
        basis: lettersBasis(result.letters),
        assignments: packedJumble[2].map(([word, ...ids]) => ({ word, cells: ids.map((id) => (id < 0 ? null : key(id))) })),
      };
    }
  }
  return layout;
}
