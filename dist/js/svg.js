// SVG markup for each layer. The live preview and the exported file share
// these builders, so the export always matches what is on screen.
import { diamondPoints, gridLines } from './grid.js';

export const LAYERS = [
  { id: 'zones', label: 'Reserved zones' },
  { id: 'grid', label: 'Iso grid lines' },
  { id: 'outline', label: 'Puzzle outline' },
  { id: 'answers', label: 'Answer highlights' },
  { id: 'letters', label: 'Letters' },
  { id: 'jumble', label: 'Jumble badges' },
];

const n = (x) => Number(x.toFixed(3));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Evenly spaced hues, as hex, so neighbouring answers are easy to tell apart.
export function answerColour(i) {
  const h = (i * 137.5) % 360, s = 0.75, l = 0.45;
  const a = s * Math.min(l, 1 - l);
  const channel = (k) => {
    const t = (k + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(t - 3, 9 - t, 1)))).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

// model: { state, gridSettings, grid, reserved (Set of keys), result, jumble }
export const layerMarkup = {
  zones({ grid, reserved }) {
    return grid.cells
      .filter((c) => reserved.has(c.key))
      .map((c) => `<polygon points="${diamondPoints(grid, c.x, c.y).map((p) => p.map(n).join(',')).join(' ')}"/>`)
      .join('');
  },
  grid({ state, gridSettings }) {
    return gridLines(state.puzzle, gridSettings)
      .map((s) => `<line x1="${n(s[0])}" y1="${n(s[1])}" x2="${n(s[2])}" y2="${n(s[3])}"/>`)
      .join('');
  },
  outline({ state }) {
    return `<rect x="0" y="0" width="${n(state.puzzle.width)}" height="${n(state.puzzle.height)}"/>`;
  },
  answers({ grid, result }) {
    if (!result) return '';
    return result.placements
      .map((p, i) => {
        const a = grid.index.get(p.cells[0]);
        const b = grid.index.get(p.cells[p.cells.length - 1]);
        if (!a || !b) return '';
        return `<line id="answer-${esc(p.word)}" data-word="${esc(p.word)}" data-direction="${p.dir}" x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" stroke="${answerColour(i)}"/>`;
      })
      .join('');
  },
  letters({ state, grid, reserved, result }) {
    if (!result) return '';
    const inWord = new Set(result.placements.flatMap((p) => p.cells));
    // Baseline offset that centres capital letters vertically on the cell.
    const dy = state.text.fontSize * 0.36;
    const text = (c) => `<text x="${n(c.x)}" y="${n(c.y + dy)}">${result.letters[c.key]}</text>`;
    const live = grid.cells.filter((c) => result.letters[c.key] && !reserved.has(c.key));
    return (
      `<g id="letters-words">${live.filter((c) => inWord.has(c.key)).map(text).join('')}</g>` +
      `<g id="letters-filler">${live.filter((c) => !inWord.has(c.key)).map(text).join('')}</g>`
    );
  },
  // A numbered badge at the bottom left of each letter that carries a jumble
  // token: 1 for the first jumble word, 2 for the second, and so on.
  jumble({ state, grid, reserved, jumble }) {
    if (!jumble) return '';
    const size = state.text.fontSize;
    const r = size * 0.36;
    return jumble.assignments
      .map(({ word, cells }, i) => {
        const badges = cells
          .map((key) => grid.index.get(key))
          .filter((c) => c && !reserved.has(c.key))
          .map((c) => {
            const x = n(c.x - size * 0.55), y = n(c.y + size * 0.4);
            return `<circle cx="${x}" cy="${y}" r="${n(r)}" fill="${answerColour(i)}" stroke="#ffffff" stroke-width="${n(size * 0.04)}"/><text x="${x}" y="${n(y + r * 0.45)}">${i + 1}</text>`;
          })
          .join('');
        return `<g id="jumble-${i + 1}" data-word="${esc(word)}">${badges}</g>`;
      })
      .join('');
  },
};

// Presentation attributes for each layer's group.
export function layerAttrs(id, { state, grid }) {
  const hair = Math.max(0.15, grid.W / 120);
  switch (id) {
    case 'zones':
      return 'fill="#e2574c" fill-opacity="0.35" stroke="none"';
    case 'grid':
      return `fill="none" stroke="#7aa7c7" stroke-width="${n(hair)}"`;
    case 'outline':
      return `fill="none" stroke="#111111" stroke-width="${n(hair * 2)}"`;
    case 'answers':
      return `fill="none" stroke-linecap="round" stroke-opacity="0.4" stroke-width="${n(Math.min(grid.W, grid.H) * 0.62)}"`;
    case 'letters':
      return `fill="#111111" text-anchor="middle" font-family="${esc(state.text.fontFamily)}" font-size="${n(state.text.fontSize)}" font-weight="${state.text.bold ? 'bold' : 'normal'}"`;
    case 'jumble':
      return `fill="#ffffff" text-anchor="middle" font-family="${esc(state.text.fontFamily)}" font-size="${n(state.text.fontSize * 0.46)}" font-weight="bold"`;
  }
  return '';
}

// Standalone SVG at 1:1 millimetres. Each layer is a top-level group that
// Illustrator and Inkscape open as a named layer.
export function buildSvg(model, include) {
  const { width, height } = model.state.puzzle;
  const groups = LAYERS.filter((l) => include[l.id])
    .map((l) => `  <g id="${l.id}" inkscape:groupmode="layer" inkscape:label="${l.label}" ${layerAttrs(l.id, model)}>${layerMarkup[l.id](model)}</g>`)
    .join('\n');
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ` +
    `width="${n(width)}mm" height="${n(height)}mm" viewBox="0 0 ${n(width)} ${n(height)}">\n` +
    `  <title>${esc(model.state.name)}</title>\n${groups}\n</svg>\n`
  );
}
