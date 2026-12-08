// Word placement on an arbitrary set of iso cells.
import { DIRECTIONS, DIRECTION_NAMES, cellKey } from './grid.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

// Small seeded PRNG returning floats in [0, 1).
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One word per line (commas also separate). Keeps letters only, upper-cased,
// so "Ship wreck" becomes SHIPWRECK. Returns unique words of 2+ letters.
export function parseWords(text) {
  const seen = new Set();
  const words = [];
  for (const raw of String(text || '').split(/[\n,;]+/)) {
    const word = raw.toUpperCase().replace(/[^A-Z]/g, '');
    if (word.length < 2 || seen.has(word)) continue;
    seen.add(word);
    words.push(word);
  }
  return words;
}

function buildTopology(cells) {
  const indexOf = new Map(cells.map((c, i) => [c.key, i]));
  const next = DIRECTION_NAMES.map((name) => {
    const { du, dv } = DIRECTIONS[name];
    return Int32Array.from(cells, (c) => indexOf.get(cellKey(c.u + du, c.v + dv)) ?? -1);
  });
  return { indexOf, next };
}

// Start cells and directions where a word spelt by `codes` reads in `letters`.
function findOccurrences(codes, letters, next) {
  const found = [];
  const n = letters.length;
  for (let d = 0; d < next.length; d++) {
    const step = next[d];
    for (let start = 0; start < n; start++) {
      let i = start, k = 0;
      while (k < codes.length && i >= 0 && letters[i] === codes[k]) {
        i = step[i];
        k++;
      }
      if (k === codes.length) found.push([start, d]);
    }
  }
  return found;
}

// One randomised greedy pass: longest words first, each dropped into a
// random legal spot, favouring crossings and under-used directions.
function attempt(words, n, next, dirIdx, crossing, rng) {
  const letters = new Uint8Array(n);
  const axes = new Uint8Array(n);
  const dirCount = new Array(DIRECTION_NAMES.length).fill(0);
  const placements = [];
  const unplaced = [];
  let crossings = 0;
  const order = words
    .map((w) => ({ w, r: rng() }))
    .sort((a, b) => b.w.length - a.w.length || a.r - b.r)
    .map((o) => o.w);
  const path = new Int32Array(64);

  for (const word of order) {
    const len = word.length;
    const plain = dirIdx.map(() => []);
    const crossed = dirIdx.map(() => []);
    for (let di = 0; di < dirIdx.length; di++) {
      const d = dirIdx[di];
      const step = next[d];
      const back = next[d ^ 1];
      const axis = DIRECTIONS[DIRECTION_NAMES[d]].axis;
      for (let start = 0; start < n; start++) {
        // No run-on with another word on the same line.
        const before = back[start];
        if (before >= 0 && axes[before] & axis) continue;
        let i = start, k = 0, overlaps = 0;
        for (; k < len; k++) {
          if (i < 0) break;
          const have = letters[i];
          if (have) {
            if (have !== word.charCodeAt(k) || axes[i] & axis) break;
            overlaps++;
          }
          i = step[i];
        }
        if (k < len || overlaps === len) continue;
        if (i >= 0 && axes[i] & axis) continue;
        if (overlaps) {
          if (crossing > 0) crossed[di].push(start, overlaps);
        } else plain[di].push(start, 0);
      }
    }
    const hasCrossed = crossed.some((c) => c.length);
    const hasPlain = plain.some((c) => c.length);
    if (!hasCrossed && !hasPlain) {
      unplaced.push(word);
      continue;
    }
    const pool = hasCrossed && (!hasPlain || rng() < crossing) ? crossed : plain;
    // Pick a direction, weighted towards those used least so far.
    let total = 0;
    const weights = pool.map((c, di) => {
      const w = c.length ? 1 / (1 + dirCount[dirIdx[di]]) ** 2 : 0;
      total += w;
      return w;
    });
    let pick = rng() * total, di = 0;
    for (; di < weights.length - 1; di++) {
      if (weights[di] > 0 && pick < weights[di]) break;
      pick -= weights[di];
    }
    while (!pool[di].length) di = (di + 1) % pool.length;
    const list = pool[di];
    const at = Math.floor(rng() * (list.length / 2)) * 2;
    const start = list[at];
    const d = dirIdx[di];
    const axis = DIRECTIONS[DIRECTION_NAMES[d]].axis;
    let i = start;
    for (let k = 0; k < len; k++) {
      letters[i] = word.charCodeAt(k);
      axes[i] |= axis;
      path[k] = i;
      i = next[d][i];
    }
    crossings += list[at + 1];
    dirCount[d]++;
    placements.push({ word, dir: d, path: Array.from(path.subarray(0, len)) });
  }
  const used = dirIdx.map((d) => dirCount[d]);
  const imbalance = Math.max(...used) - Math.min(...used);
  const placedLetters = placements.reduce((s, p) => s + p.word.length, 0);
  // More words first, then more letters, then an even spread of directions.
  const score = placements.length * 1e6 + placedLetters * 1e3 - imbalance * 10 + crossings * crossing;
  return { letters, placements, unplaced, crossings, score };
}

// Fill empty cells, then re-roll filler letters that accidentally spell an
// extra copy of a word. Returns words that still appear more often than placed.
function fillBlanks(letters, placements, words, next, fillerMode, rng) {
  const isWordCell = new Uint8Array(letters.length);
  for (const p of placements) for (const i of p.path) isWordCell[i] = 1;
  const targets = words.map((word) => {
    const codes = Array.from(word, (ch) => ch.charCodeAt(0));
    return { word, codes, expected: findOccurrences(codes, letters, next).length };
  });
  const pool = fillerMode === 'wordletters' && words.length ? words.join('') : ALPHABET;
  for (let i = 0; i < letters.length; i++) {
    if (!letters[i]) letters[i] = pool.charCodeAt(Math.floor(rng() * pool.length));
  }

  let duplicates = [];
  for (let pass = 0; pass < 60; pass++) {
    duplicates = [];
    let changed = false;
    for (const t of targets) {
      const found = findOccurrences(t.codes, letters, next);
      if (found.length <= t.expected) continue;
      duplicates.push(t.word);
      for (const [start, d] of found) {
        const fillers = [];
        for (let k = 0, i = start; k < t.codes.length; k++, i = next[d][i]) {
          if (!isWordCell[i]) fillers.push(i);
        }
        if (!fillers.length) continue;
        const target = fillers[Math.floor(rng() * fillers.length)];
        const old = letters[target];
        do letters[target] = ALPHABET.charCodeAt(Math.floor(rng() * 26));
        while (letters[target] === old);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { isWordCell, duplicates };
}

// Arrange `words` on `cells` (array of { u, v, key }).
// options: { directions: { UP, DOWN, LEFT, RIGHT }, crossing: 0..100,
//            filler: 'random' | 'wordletters', seed, maxAttempts }
// The same inputs and seed always give the same layout.
// Returns { seed, placements, unplaced, letters: { key: letter }, duplicates, stats }.
export function solve(cells, words, options = {}) {
  const seed = (options.seed ?? 1) >>> 0;
  const rng = mulberry32(seed);
  const crossing = Math.max(0, Math.min(100, options.crossing ?? 50)) / 100;
  const dirIdx = DIRECTION_NAMES.map((name, i) => (options.directions?.[name] === false ? -1 : i)).filter((i) => i >= 0);
  const { next } = buildTopology(cells);
  const n = cells.length;
  const usable = words.filter((w) => w.length <= 64);

  let best = null;
  let attempts = 0;
  let complete = 0;
  const maxAttempts = options.maxAttempts ?? 200;
  if (dirIdx.length && n) {
    while (attempts < maxAttempts) {
      const result = attempt(usable, n, next, dirIdx, crossing, rng);
      attempts++;
      if (!best || result.score > best.score) best = result;
      if (!result.unplaced.length && ++complete >= 12) break;
    }
  }
  if (!best) best = { letters: new Uint8Array(n), placements: [], unplaced: [...usable], crossings: 0 };

  const { isWordCell, duplicates } = fillBlanks(best.letters, best.placements, usable, next, options.filler, rng);
  const letters = {};
  cells.forEach((c, i) => (letters[c.key] = String.fromCharCode(best.letters[i])));
  const placements = best.placements.map((p) => ({
    word: p.word,
    dir: DIRECTION_NAMES[p.dir],
    cells: p.path.map((i) => cells[i].key),
  }));
  const order = new Map(words.map((w, i) => [w, i]));
  placements.sort((a, b) => order.get(a.word) - order.get(b.word));
  const unplaced = [...best.unplaced, ...words.filter((w) => w.length > 64)];
  return {
    seed,
    placements,
    unplaced,
    letters,
    duplicates,
    stats: {
      attempts,
      crossings: best.crossings,
      wordCells: isWordCell.reduce((s, x) => s + x, 0),
      cells: n,
    },
  };
}
