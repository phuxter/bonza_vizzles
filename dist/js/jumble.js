// Jumble words: each letter of a word is a token attached to one letter
// already on the puzzle, scattered so the word has to be collected.
import { mulberry32 } from './solver.js';

// Short stable fingerprint of a layout's letters, to tell when they change.
export function lettersBasis(letters) {
  let h = 2166136261;
  for (const key of Object.keys(letters).sort()) {
    for (const ch of `${key}${letters[key]}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  }
  return (h >>> 0).toString(36);
}

// cells: [{ key, x, y }] that show a letter. letters: { key: letter }.
// wordCells: Set of keys used by word search words.
// Each cell carries at most one token. A letter is taken from a spare
// (filler) cell when one has it, otherwise from a word search word, and
// always from the candidate farthest from the tokens placed so far.
// Returns { seed, assignments: [{ word, cells: [key | null] }], missing }.
export function assignJumbles(cells, letters, wordCells, words, seed) {
  const rng = mulberry32(seed);
  const byLetter = new Map();
  for (const cell of cells) {
    const letter = letters[cell.key];
    if (!byLetter.has(letter)) byLetter.set(letter, []);
    byLetter.get(letter).push(cell);
  }
  const used = new Set();
  const taken = [];
  let missing = 0;

  function pick(letter) {
    const free = (byLetter.get(letter) || []).filter((c) => !used.has(c.key));
    const spare = free.filter((c) => !wordCells.has(c.key));
    const pool = spare.length ? spare : free;
    if (!pool.length) return null;
    if (!taken.length) return pool[Math.floor(rng() * pool.length)];
    let best = null, bestScore = -1;
    for (const c of pool) {
      let nearest = Infinity;
      for (const t of taken) nearest = Math.min(nearest, (c.x - t.x) ** 2 + (c.y - t.y) ** 2);
      // A little noise so each layout differs and ties break at random.
      const score = nearest * (0.75 + rng() * 0.5);
      if (score > bestScore) [best, bestScore] = [c, score];
    }
    return best;
  }

  const assignments = words.map((word) => ({
    word,
    cells: [...word].map((letter) => {
      const cell = pick(letter);
      if (!cell) {
        missing++;
        return null;
      }
      used.add(cell.key);
      taken.push(cell);
      return cell.key;
    }),
  }));
  return { seed, assignments, missing };
}
