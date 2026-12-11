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

// How hard each effort level searches: greedy starts, then improvement moves.
export const EFFORTS = {
  quick: { label: 'Quick', starts: 12, moves: 400 },
  thorough: { label: 'Thorough', starts: 30, moves: 8000 },
  max: { label: 'Maximum', starts: 60, moves: 60000 },
};


// The board: one letter per cell and, per axis, the word that owns the cell.
// Two words may share a cell only where they cross on different axes.
// Direction index d has opposite d ^ 1 and axis d >> 1.
class Board {
  constructor(n, next, words, dirIdx) {
    this.n = n;
    this.next = next;
    this.words = words;
    this.codes = words.map((w) => Uint8Array.from(w, (ch) => ch.charCodeAt(0)));
    this.dirIdx = dirIdx;
    this.letters = new Uint8Array(n);
    this.own = Array.from({ length: next.length / 2 }, () => new Int16Array(n).fill(-1));
    // Per word: direction index and start cell, or -1 when unplaced.
    this.dir = new Int8Array(words.length).fill(-1);
    this.start = new Int32Array(words.length).fill(-1);
    this.dirCount = new Int32Array(DIRECTION_NAMES.length);
    this.placed = 0;
    this.placedLetters = 0;
  }

  // Shared letters if word w fits at (start, d), or -1 if it does not.
  fit(w, start, d) {
    const codes = this.codes[w];
    const step = this.next[d];
    const own = this.own[d >> 1];
    const before = this.next[d ^ 1][start];
    // No run-on with another word on the same line.
    if (before >= 0 && own[before] >= 0) return -1;
    let i = start, overlaps = 0;
    for (let k = 0; k < codes.length; k++) {
      if (i < 0) return -1;
      const have = this.letters[i];
      if (have) {
        if (have !== codes[k] || own[i] >= 0) return -1;
        overlaps++;
      }
      i = step[i];
    }
    if (overlaps === codes.length) return -1;
    if (i >= 0 && own[i] >= 0) return -1;
    return overlaps;
  }

  place(w, start, d) {
    const codes = this.codes[w];
    const own = this.own[d >> 1];
    for (let k = 0, i = start; k < codes.length; k++, i = this.next[d][i]) {
      this.letters[i] = codes[k];
      own[i] = w;
    }
    this.dir[w] = d;
    this.start[w] = start;
    this.dirCount[d]++;
    this.placed++;
    this.placedLetters += codes.length;
  }

  remove(w) {
    const d = this.dir[w];
    const own = this.own[d >> 1];
    for (let k = 0, i = this.start[w]; k < this.codes[w].length; k++, i = this.next[d][i]) {
      own[i] = -1;
      if (this.own.every((axis) => axis[i] < 0)) this.letters[i] = 0;
    }
    this.dirCount[d]--;
    this.dir[w] = -1;
    this.start[w] = -1;
    this.placed--;
    this.placedLetters -= this.codes[w].length;
  }

  // Drop word w into a random legal spot, favouring crossings (by the
  // `crossing` chance) and under-used directions. Returns false if none fits.
  placeRandom(w, crossing, rng) {
    const plain = this.dirIdx.map(() => []);
    const crossed = this.dirIdx.map(() => []);
    let hasPlain = false, hasCrossed = false;
    for (let di = 0; di < this.dirIdx.length; di++) {
      const d = this.dirIdx[di];
      for (let start = 0; start < this.n; start++) {
        const overlaps = this.fit(w, start, d);
        if (overlaps < 0) continue;
        if (overlaps) {
          if (crossing > 0) {
            crossed[di].push(start, overlaps);
            hasCrossed = true;
          }
        } else {
          plain[di].push(start, 0);
          hasPlain = true;
        }
      }
    }
    if (!hasCrossed && !hasPlain) return false;
    const useCrossed = hasCrossed && (!hasPlain || rng() < crossing);
    const pool = useCrossed ? crossed : plain;
    // Weight every spot: under-used directions first, and for crossings,
    // spots that share more letters, since they save more cells.
    const dirWeight = this.dirIdx.map((d) => 1 / (1 + this.dirCount[d]) ** 2);
    let total = 0;
    for (let di = 0; di < pool.length; di++) {
      const list = pool[di];
      if (useCrossed) for (let j = 1; j < list.length; j += 2) total += dirWeight[di] * list[j] ** 2;
      else total += dirWeight[di] * (list.length / 2);
    }
    let roll = rng() * total;
    let di = 0, at = 0;
    pick: for (di = 0; di < pool.length; di++) {
      const list = pool[di];
      for (at = 0; at < list.length; at += 2) {
        roll -= dirWeight[di] * (useCrossed ? list[at + 1] ** 2 : 1);
        if (roll < 0) break pick;
      }
    }
    if (di === pool.length) {
      // Rounding left the roll unspent: take the last spot.
      for (di = pool.length - 1; !pool[di].length; di--);
      at = pool[di].length - 2;
    }
    const list = pool[di];
    this.place(w, list[at], this.dirIdx[di]);
    return true;
  }

  // Words that stop word w going at (start, d), or null if it runs off the grid.
  blockers(w, start, d) {
    const codes = this.codes[w];
    const own = this.own[d >> 1];
    const found = new Set();
    const before = this.next[d ^ 1][start];
    if (before >= 0 && own[before] >= 0) found.add(own[before]);
    let i = start;
    for (let k = 0; k < codes.length; k++) {
      if (i < 0) return null;
      if (own[i] >= 0) found.add(own[i]);
      if (this.letters[i] !== codes[k]) for (const axis of this.own) if (axis[i] >= 0) found.add(axis[i]);
      i = this.next[d][i];
    }
    if (i >= 0 && own[i] >= 0) found.add(own[i]);
    return found;
  }

  crossings() {
    let count = 0;
    for (let i = 0; i < this.n; i++) if (this.own.filter((axis) => axis[i] >= 0).length > 1) count++;
    return count;
  }

  snapshot() {
    return {
      letters: this.letters.slice(), own: this.own.map((axis) => axis.slice()),
      dir: this.dir.slice(), start: this.start.slice(), dirCount: this.dirCount.slice(),
      placed: this.placed, placedLetters: this.placedLetters,
    };
  }

  restore(s) {
    this.letters.set(s.letters);
    this.own.forEach((axis, a) => axis.set(s.own[a]));
    this.dir.set(s.dir);
    this.start.set(s.start);
    this.dirCount.set(s.dirCount);
    this.placed = s.placed;
    this.placedLetters = s.placedLetters;
  }

  // More words first, then more letters.
  value() {
    return this.placed * 1000 + this.placedLetters;
  }
}

function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// A resumable search for the layout that places the most words.
//
// It starts from the best of several greedy passes (longest words first),
// then improves it with moves that take a few words out and try to put more
// back: either forcing an unplaced word into a spot and evicting whatever
// blocks it, or clearing a random handful. A move is kept unless it places
// fewer words. The same inputs, seed and effort always give the same layout.
//
// options: { directions: { [name in DIRECTIONS]: false to leave it out },
//            crossing: 0..100,
//            filler: 'random' | 'wordletters', seed, effort: key of EFFORTS }
export function createSolver(cells, words, options = {}) {
  const seed = (options.seed ?? 1) >>> 0;
  const rng = mulberry32(seed);
  const crossing = Math.max(0, Math.min(100, options.crossing ?? 50)) / 100;
  const effort = EFFORTS[options.effort] || EFFORTS.quick;
  const dirIdx = DIRECTION_NAMES.map((name, i) => (options.directions?.[name] === false ? -1 : i)).filter((i) => i >= 0);
  const { next } = buildTopology(cells);
  const n = cells.length;
  const usable = words.filter((w) => w.length <= 64);
  const board = new Board(n, next, usable, dirIdx);
  const all = usable.map((_, w) => w);
  const solvable = dirIdx.length > 0 && n > 0 && usable.length > 0;

  let starts = 0, moves = 0, complete = 0;
  let best = null, bestScore = -Infinity;
  let phase = solvable ? 'starts' : 'done';

  const placeAll = (list) => {
    const order = list.map((w) => ({ w, r: rng() })).sort((a, b) => usable[b.w].length - usable[a.w].length || a.r - b.r);
    for (const { w } of order) board.placeRandom(w, crossing, rng);
  };
  const unplacedList = () => all.filter((w) => board.dir[w] < 0);

  function greedyStart() {
    board.restore(empty);
    placeAll(all);
    const used = dirIdx.map((d) => board.dirCount[d]);
    const imbalance = Math.max(...used) - Math.min(...used);
    const score = board.value() * 1000 - imbalance * 10 + board.crossings() * crossing;
    if (score > bestScore) {
      bestScore = score;
      best = board.snapshot();
    }
    starts++;
    if (board.placed === usable.length) complete++;
    if (complete >= 12 || (starts >= effort.starts && complete > 0)) phase = 'done';
    else if (starts >= effort.starts) {
      board.restore(best);
      phase = 'moves';
    }
  }

  function improve() {
    moves++;
    const before = board.snapshot();
    const value = board.value();
    const missing = unplacedList();
    if (rng() < 0.7) {
      // Force one missing word into a random spot, evicting up to three blockers.
      const w = missing[Math.floor(rng() * missing.length)];
      for (let tries = 0; tries < 12; tries++) {
        const d = dirIdx[Math.floor(rng() * dirIdx.length)];
        const start = Math.floor(rng() * n);
        const blockers = board.blockers(w, start, d);
        if (!blockers || blockers.size > 3) continue;
        for (const b of blockers) board.remove(b);
        if (board.fit(w, start, d) >= 0) board.place(w, start, d);
        break;
      }
    } else {
      // Clear a random handful and rebuild.
      const placedWords = all.filter((w) => board.dir[w] >= 0);
      shuffle(placedWords, rng);
      for (const w of placedWords.slice(0, 2 + Math.floor(rng() * 4))) board.remove(w);
    }
    placeAll(unplacedList());
    if (board.value() < value) board.restore(before);
    if (board.placed === usable.length || moves >= effort.moves) {
      best = board.snapshot();
      phase = 'done';
    }
  }

  const empty = board.snapshot();

  return {
    // Run up to `count` units of work. Returns true when the search is over.
    step(count = 50) {
      for (let i = 0; i < count && phase !== 'done'; i++) {
        if (phase === 'starts') greedyStart();
        else improve();
      }
      return phase === 'done';
    },
    progress() {
      const placed = phase === 'starts' ? (best ? best.placed : 0) : board.placed;
      const total = effort.starts + effort.moves;
      return { placed, words: usable.length, done: Math.min(1, (starts + moves) / total) };
    },
    // Fill the spare cells and report the best layout found so far.
    finish() {
      if (phase === 'moves') best = board.snapshot();
      if (best) board.restore(best);
      else board.restore(empty);
      const isWordCell = Uint8Array.from(board.letters, (code) => (code ? 1 : 0));
      const crossings = board.crossings();
      const duplicates = fillBlanks(board.letters, isWordCell, usable, next, options.filler, rng);
      const letters = {};
      cells.forEach((c, i) => (letters[c.key] = String.fromCharCode(board.letters[i])));
      const placements = [];
      const unplaced = [];
      usable.forEach((word, w) => {
        const d = board.dir[w];
        if (d < 0) return unplaced.push(word);
        const keys = [];
        for (let k = 0, i = board.start[w]; k < word.length; k++, i = next[d][i]) keys.push(cells[i].key);
        placements.push({ word, dir: DIRECTION_NAMES[d], cells: keys });
      });
      unplaced.push(...words.filter((w) => w.length > 64));
      return {
        seed,
        placements,
        unplaced,
        letters,
        duplicates,
        stats: { attempts: starts, moves, crossings, wordCells: isWordCell.reduce((s, x) => s + x, 0), cells: n },
      };
    },
  };
}

// Arrange `words` on `cells` (array of { u, v, key }) in one go.
// Returns { seed, placements, unplaced, letters: { key: letter }, duplicates, stats }.
export function solve(cells, words, options = {}) {
  const solver = createSolver(cells, words, options);
  while (!solver.step(1000));
  return solver.finish();
}

// Fill empty cells, then re-roll filler letters that accidentally spell an
// extra copy of a word. Returns words that still appear more often than placed.
function fillBlanks(letters, isWordCell, words, next, fillerMode, rng) {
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
  return duplicates;
}
