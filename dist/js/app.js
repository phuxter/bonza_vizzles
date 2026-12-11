// Word Search Studio: UI, state and persistence.
import { buildGrid, reservedKeys, pointToCell, diamondPoints, cellKey, DIRECTIONS, DIRECTION_NAMES } from './grid.js';
import { parseWords } from './solver.js';
import { createGenerator } from './generator.js';
import { VERSION } from './version.js';
import { EMBEDDED, fetchEmbedded, canSaveEmbedded, saveEmbedded } from './embedded.js';
import { assignJumbles, lettersBasis } from './jumble.js';
import { pack, unpack, isPacked } from './pack.js';
import { LAYERS, layerMarkup, layerAttrs, buildSvg, answerColour } from './svg.js';

const FORMAT = { tool: 'Bonza Vizzles Word Search', version: 2, units: 'mm' };
// State keys that make up the reusable settings, stored under `settings` in JSON files.
const SETTINGS_KEYS = ['puzzle', 'grid', 'text', 'solver', 'layers', 'exportLayers'];
const CURRENT_KEY = 'bv-wordsearch-current';
const SLOTS_KEY = 'bv-wordsearch-slots';
const UI_KEY = 'bv-wordsearch-ui';
const SLOT_COUNT = 9;
// Most characters one Google Sheets cell accepts.
const SHEET_CELL_LIMIT = 50000;

const SAMPLE_WORDS = [
  'Coconut', 'Reef', 'Shell', 'Jungle', 'Banana', 'Treasure',
  'Ahoy', 'Matey', 'Plunder', 'Scallywag', 'Landlubber',
  'Dolphin', 'Shark', 'Turtle', 'Stingray', 'Seahorse',
  'Fiji', 'Bali', 'Hawaii', 'Tahiti', 'Jamaica',
].join('\n');

const defaults = () => ({
  name: 'Island',
  puzzle: { width: 490, height: 360 },
  grid: { cellWidth: 32, angle: 30, offsetX: 0, offsetY: 0, margin: 0, edgeMode: 'most', fixedWidth: true },
  text: { fontSize: 10, fontFamily: 'Arial, Helvetica, sans-serif', bold: true },
  words: SAMPLE_WORDS,
  solver: { directions: Object.fromEntries(DIRECTION_NAMES.map((name) => [name, true])), filler: 'random', maxOmit: 0, timeLimit: 10 },
  zones: [],
  layers: { zones: true, grid: true, outline: true, answers: true, letters: true, jumble: true },
  exportLayers: { zones: true, grid: true, outline: true, answers: true, letters: true, jumble: true },
  result: null,
  // Jumble words and, once laid out, the letters picked for them:
  // result = { seed, assignments: [{ word, cells }], missing, basis }.
  jumble: { words: '', result: null },
});

const LIMITS = {
  'puzzle.width': [50, 2000], 'puzzle.height': [50, 2000],
  'grid.cellWidth': [4, 200], 'grid.angle': [10, 45],
  'grid.offsetX': [-200, 200], 'grid.offsetY': [-200, 200], 'grid.margin': [0, 200],
  'text.fontSize': [1, 100],
  'solver.maxOmit': [0, 1000], 'solver.timeLimit': [1, 600],
};

const $ = (id) => document.getElementById(id);
const getPath = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
function setPath(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  keys.reduce((o, k) => o[k], obj)[last] = value;
}

const isPoint = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// Coerce loaded data (autosave, slot or file) into a complete, valid state.
// Settings are read from the `settings` section, or from the top level of
// version 1 files.
function normalise(data) {
  const base = defaults();
  const raw = data && typeof data === 'object' ? data : {};
  const src = raw.settings && typeof raw.settings === 'object' ? { ...raw, ...raw.settings } : raw;
  const out = defaults();
  for (const [path, [min, max]] of Object.entries(LIMITS)) {
    const v = Number(getPath(src, path));
    setPath(out, path, Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : getPath(base, path));
  }
  out.solver.maxOmit = Math.floor(out.solver.maxOmit);
  if (typeof src.grid?.fixedWidth === 'boolean') out.grid.fixedWidth = src.grid.fixedWidth;
  if (typeof src.name === 'string' && src.name.trim()) out.name = src.name.slice(0, 60);
  if (typeof src.words === 'string') out.words = src.words;
  if (src.grid?.edgeMode === 'bleed') out.grid.edgeMode = 'bleed';
  if (typeof src.text?.fontFamily === 'string' && src.text.fontFamily.trim()) out.text.fontFamily = src.text.fontFamily;
  if (typeof src.text?.bold === 'boolean') out.text.bold = src.text.bold;
  if (src.solver?.filler === 'wordletters') out.solver.filler = 'wordletters';
  for (const name of DIRECTION_NAMES) {
    if (typeof src.solver?.directions?.[name] === 'boolean') out.solver.directions[name] = src.solver.directions[name];
  }
  for (const group of ['layers', 'exportLayers']) {
    for (const { id } of LAYERS) if (typeof src[group]?.[id] === 'boolean') out[group][id] = src[group][id];
  }
  if (Array.isArray(src.zones)) {
    out.zones = src.zones
      .filter((z) => z && (z.edges === true || Array.isArray(z.tiles) || (!z.edge && Number.isFinite(z.r) && Array.isArray(z.pts))))
      .map((z) =>
        z.edges
          ? { edges: true }
          : z.tiles
          ? { erase: !!z.erase, tiles: z.tiles.filter(isPoint).map((p) => [p[0], p[1]]) }
          : {
              erase: !!z.erase,
              r: z.r,
              pts: z.pts.filter(isPoint).map((p) => [p[0], p[1]]),
            },
      )
      .filter((z) => z.edges || (z.tiles || z.pts).length);
  }
  const r = src.result;
  if (r && typeof r.letters === 'object' && Array.isArray(r.placements)) {
    out.result = {
      seed: Number(r.seed) || 0,
      cellWidth: Number(r.cellWidth) || out.grid.cellWidth,
      effort: typeof r.effort === 'string' ? r.effort : null,
      valid: r.valid !== false,
      letters: r.letters,
      placements: r.placements.filter((p) => typeof p.word === 'string' && DIRECTIONS[p.dir] && Array.isArray(p.cells)),
      unplaced: Array.isArray(r.unplaced) ? r.unplaced : [],
      duplicates: Array.isArray(r.duplicates) ? r.duplicates : [],
      stats: r.stats && typeof r.stats === 'object' ? r.stats : {},
      geometry: r.geometry,
      inputs: r.inputs,
    };
  }
  if (typeof src.jumble?.words === 'string') out.jumble.words = src.jumble.words;
  const j = src.jumble?.result;
  if (out.result && j && Array.isArray(j.assignments)) {
    out.jumble.result = {
      seed: Number(j.seed) || 0,
      missing: Number(j.missing) || 0,
      basis: j.basis,
      assignments: j.assignments
        .filter((a) => a && typeof a.word === 'string' && Array.isArray(a.cells))
        .map((a) => ({ word: a.word, cells: a.cells.map((key) => (typeof key === 'string' ? key : null)) })),
    };
  }
  return out;
}

let state = defaults();
try {
  state = normalise(JSON.parse(localStorage.getItem(CURRENT_KEY) || 'null'));
} catch {}

// Panel visibility, remembered per browser and kept out of layouts.
const ui = { collapsed: { left: false, right: false }, showStats: true, currentSlot: null, mode: 'search' };
try {
  const saved = JSON.parse(localStorage.getItem(UI_KEY) || '{}');
  Object.assign(ui.collapsed, saved.collapsed);
  if (typeof saved.showStats === 'boolean') ui.showStats = saved.showStats;
  if (Number.isInteger(saved.currentSlot)) ui.currentSlot = saved.currentSlot;
  if (saved.mode === 'jumble') ui.mode = 'jumble';
} catch {}
function persistUi() {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(ui));
  } catch {}
}

// View-only state that is never saved.
const view = { tool: 'view', stroke: null, refUrl: null, refOpacity: 0.45 };
let model = null;

const round2 = (x) => Math.round(x * 100) / 100;
// Grid settings as drawn: with a variable width, a layout brings its own cell width.
function gridFor(cellWidth) {
  const { fixedWidth, ...grid } = state.grid;
  return { ...grid, cellWidth };
}
const geometrySignature = (cellWidth) => JSON.stringify([state.puzzle, gridFor(cellWidth)]);
const inputSignature = (reserved) =>
  JSON.stringify([
    parseWords(state.words), state.solver.directions, state.solver.filler, state.solver.maxOmit, state.grid.fixedWidth, [...reserved].sort(),
  ]);

function status(message, isError = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', isError);
}

function persist() {
  try {
    localStorage.setItem(CURRENT_KEY, JSON.stringify(state));
  } catch {
    status('This browser refused to autosave the layout. Export a JSON file to keep it.', true);
  }
}

// ---------- model and rendering ----------

function rebuildModel() {
  // A variable-width layout is drawn at the width the search chose for it.
  const chosen = state.result?.cellWidth;
  let cellWidth = !state.grid.fixedWidth && chosen >= state.grid.cellWidth ? chosen : state.grid.cellWidth;
  if (state.result && state.result.geometry !== geometrySignature(cellWidth)) {
    state.result = null;
    cellWidth = state.grid.cellWidth;
  }
  const gridSettings = gridFor(cellWidth);
  const grid = buildGrid(state.puzzle, gridSettings);
  const reserved = reservedKeys(grid, view.stroke ? [...state.zones, view.stroke] : state.zones);
  // Jumble badges belong to the letters they were laid out on.
  if (state.jumble.result && (!state.result || state.jumble.result.basis !== lettersBasis(state.result.letters))) state.jumble.result = null;
  model = { state, gridSettings, grid, reserved, result: state.result, jumble: state.jumble.result };
}

const svg = $('preview');
const SVG_NS = 'http://www.w3.org/2000/svg';
const layerNodes = {};

function setupPreview() {
  svg.innerHTML = '<image id="refImage-layer" preserveAspectRatio="none" x="0" y="0" style="display:none"/>';
  for (const { id } of LAYERS) {
    const g = document.createElementNS(SVG_NS, 'g');
    g.id = `layer-${id}`;
    svg.append(g);
    layerNodes[id] = g;
  }
  const cursor = document.createElementNS(SVG_NS, 'polygon');
  cursor.id = 'cursor';
  cursor.setAttribute('fill', 'none');
  cursor.setAttribute('stroke', '#111');
  cursor.setAttribute('vector-effect', 'non-scaling-stroke');
  cursor.style.display = 'none';
  svg.append(cursor);
}

function renderLayer(id) {
  const g = layerNodes[id];
  // Copy the export's presentation attributes onto the preview group.
  const holder = document.createElementNS(SVG_NS, 'svg');
  holder.innerHTML = `<g ${layerAttrs(id, model)}>${layerMarkup[id](model)}</g>`;
  const fresh = holder.firstChild;
  for (const attr of [...g.attributes]) if (attr.name !== 'id') g.removeAttribute(attr.name);
  for (const attr of [...fresh.attributes]) g.setAttribute(attr.name, attr.value);
  g.replaceChildren(...fresh.childNodes);
  g.style.display = state.layers[id] ? '' : 'none';
}

function renderReference() {
  const img = $('refImage-layer');
  img.style.display = view.refUrl ? '' : 'none';
  if (!view.refUrl) return;
  img.setAttribute('href', view.refUrl);
  img.setAttribute('width', state.puzzle.width);
  img.setAttribute('height', state.puzzle.height);
  img.setAttribute('opacity', view.refOpacity);
}

function renderInfo() {
  const { grid, reserved, result } = model;
  const usable = grid.cells.length - reserved.size;
  const words = parseWords(state.words);
  const letterTotal = words.reduce((s, w) => s + w.length, 0);
  $('context').textContent = `${state.name.toUpperCase()} · ${round2(state.puzzle.width)} × ${round2(state.puzzle.height)} MM · ${grid.cells.length} CELLS`;
  $('gridHint').textContent =
    `Each cell is ${round2(grid.W)} × ${round2(grid.H)} mm. ${grid.cells.length} cells fit the puzzle.` +
    (state.grid.fixedWidth ? '' : ' With Fixed width off, Generate looks for the widest cells that still fit the words, starting from the minimum.');
  const longest = words.reduce((m, w) => Math.max(m, w.length), 0);
  $('wordsHint').textContent =
    `${words.length} words, ${letterTotal} letters, longest ${longest}. One word per line; spaces and punctuation are removed.`;
  $('cellWidthLabel').textContent = state.grid.fixedWidth ? 'Cell width' : 'Minimum cell width';
  $('omitHint').textContent = state.solver.maxOmit
    ? `A layout counts when it places at least ${Math.max(0, words.length - state.solver.maxOmit)} of the ${words.length} words.`
    : 'A layout only counts when it places every word.';

  const metric = (label, value) => `<div><span>${label}</span><strong>${value}</strong></div>`;
  let html = metric('Cells', grid.cells.length) + metric('Reserved', reserved.size) + metric('For letters', usable);
  if (result) {
    const wordCells = new Set(result.placements.flatMap((p) => p.cells)).size;
    html +=
      metric('Words placed', `${result.placements.length} / ${result.placements.length + result.unplaced.length}`) +
      metric('Shared letters', result.stats.crossings ?? 0) +
      metric('Cells in words', `${usable ? Math.round((wordCells / usable) * 100) : 0}%`) +
      metric('Cell width', `${round2(result.cellWidth)} mm`) +
      metric('Seed', result.seed) +
      DIRECTION_NAMES.map((name) =>
        metric(`${DIRECTIONS[name].label} (${DIRECTIONS[name].compass})`, result.placements.filter((p) => p.dir === name).length),
      ).join('');
  }
  const jumbleWords = parseWords(state.jumble.words);
  $('jumbleHint').textContent =
    `${jumbleWords.length} jumble words, ${jumbleWords.reduce((s, w) => s + w.length, 0)} letters. ` +
    `With the ${words.length} word search words that makes ${words.length + jumbleWords.length} words.`;
  if (ui.mode === 'jumble') return renderJumbleInfo(jumbleWords);
  $('metrics').innerHTML = html;

  const stale = $('stale');
  const isStale = result && result.inputs !== inputSignature(reserved);
  stale.hidden = !!result && !isStale;
  stale.textContent = result
    ? 'The words, zones or search settings have changed since this layout was generated. Generate again to update the letters.'
    : 'No letters yet. Press Generate to arrange the words.';

  const list = $('wordlist');
  list.replaceChildren();
  if (!result) return;
  result.placements.forEach((p, i) => {
    const chip = document.createElement('span');
    chip.className = 'chip' + (result.duplicates.includes(p.word) ? ' warn' : '');
    chip.dataset.word = p.word;
    chip.title = result.duplicates.includes(p.word) ? 'This word also appears by accident elsewhere in the grid.' : '';
    chip.innerHTML = `<i style="background:${answerColour(i)}"></i>${p.word} <small>${DIRECTIONS[p.dir].label} ${DIRECTIONS[p.dir].compass}</small>`;
    list.append(chip);
  });
  for (const word of result.unplaced) {
    const chip = document.createElement('span');
    chip.className = 'chip missing';
    chip.textContent = `${word} did not fit`;
    list.append(chip);
  }
}

// Stats, notice and word chips for Jumble mode.
function renderJumbleInfo(words) {
  const { result, jumble } = model;
  const metric = (label, value) => `<div><span>${label}</span><strong>${value}</strong></div>`;
  let html = metric('Word search words', result ? result.placements.length : 0) + metric('Jumble words', words.length);
  const list = $('wordlist');
  list.replaceChildren();
  if (jumble) {
    const inWord = new Set(result.placements.flatMap((p) => p.cells));
    const keys = jumble.assignments.flatMap((a) => a.cells).filter(Boolean);
    const shared = keys.filter((key) => inWord.has(key)).length;
    html +=
      metric('Total words', result.placements.length + jumble.assignments.length) +
      metric('Badges', keys.length) +
      metric('On spare letters', keys.length - shared) +
      metric('On word search letters', shared) +
      metric('Letters not found', jumble.missing);
    jumble.assignments.forEach((a, i) => {
      const lost = [...a.word].filter((_, k) => !a.cells[k]);
      const chip = document.createElement('span');
      chip.className = 'chip' + (lost.length ? ' missing' : '');
      chip.dataset.jumble = i + 1;
      chip.innerHTML = `<b style="background:${answerColour(i)}">${i + 1}</b>${a.word}` + (lost.length ? ` <small>no spare ${lost.join(', ')}</small>` : '');
      list.append(chip);
    });
  }
  $('metrics').innerHTML = html;

  const stale = $('stale');
  const changed = jumble && JSON.stringify(jumble.assignments.map((a) => a.word)) !== JSON.stringify(words);
  stale.hidden = !!jumble && !changed;
  if (!result) stale.textContent = 'There are no letters on the puzzle yet. Switch to Word Search and press Generate first.';
  else if (!jumble) stale.textContent = words.length ? 'No badges yet. Press Layout jumbles to pick letters for the jumble words.' : 'Add the jumble words on the left, then press Layout jumbles.';
  else stale.textContent = 'The jumble words have changed since the badges were laid out. Press Layout jumbles to update them.';
  $('layoutJumbles').disabled = !result || !words.length;
  $('clearJumbles').disabled = !jumble;
}

// Pick a letter on the puzzle for every letter of every jumble word.
function layoutJumbles() {
  rebuildModel();
  const { grid, reserved, result } = model;
  const words = parseWords(state.jumble.words);
  if (!result) return status('Generate the word search first: jumble badges go on its letters.', true);
  if (!words.length) return status('Add at least one jumble word.', true);
  const cells = grid.cells.filter((c) => result.letters[c.key] && !reserved.has(c.key));
  const inWord = new Set(result.placements.flatMap((p) => p.cells));
  const laid = assignJumbles(cells, result.letters, inWord, words, Math.floor(Math.random() * 1e9));
  state.jumble.result = { ...laid, basis: lettersBasis(result.letters) };
  if (!state.layers.jumble) {
    state.layers.jumble = true;
    syncInputs();
  }
  persist();
  render(['jumble']);
  const badges = laid.assignments.reduce((s, a) => s + a.cells.filter(Boolean).length, 0);
  status(
    laid.missing
      ? `Laid out ${words.length} jumble words on ${badges} letters, but ${laid.missing} letters had no free match on the puzzle. Generate the word search again for different spare letters, or change the word.`
      : `Laid out ${words.length} jumble words on ${badges} letters.`,
    !!laid.missing,
  );
}

// Word Search mode edits the puzzle and its words; Jumble mode only the
// jumble words and their badges.
function applyMode() {
  const jumble = ui.mode === 'jumble';
  for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('active', b.dataset.mode === ui.mode);
  $('searchInputs').hidden = jumble;
  $('jumbleInputs').hidden = !jumble;
  $('toolTabs').hidden = $('generate').hidden = jumble;
  $('layoutJumbles').hidden = $('clearJumbles').hidden = !jumble;
  if (jumble && view.tool !== 'view') document.querySelector('[data-tool="view"]').click();
}

function render(only) {
  rebuildModel();
  // Bleed cells are centred up to half a cell outside the outline.
  const pad = Math.max(Math.max(state.puzzle.width, state.puzzle.height) * 0.015, state.grid.edgeMode === 'bleed' ? model.grid.W / 2 : 0);
  svg.setAttribute('viewBox', `${-pad} ${-pad} ${state.puzzle.width + pad * 2} ${state.puzzle.height + pad * 2}`);
  for (const { id } of LAYERS) if (!only || only.includes(id)) renderLayer(id);
  renderReference();
  renderInfo();
  renderToolPanel();
}

// ---------- generate ----------

// The search in progress, if any: { worker, timer }.
let running = null;

// run.timeLimit (seconds) drives the countdown beside the Generate button.
function setRunning(run) {
  if (running) clearInterval(running.timer);
  running = run;
  $('generate').textContent = run ? 'Stop ■' : 'Generate ↻';
  $('countdown').hidden = !run;
  if (!run) return;
  const deadline = Date.now() + run.timeLimit * 1000;
  const tick = () => {
    $('countdown').textContent = `${Math.max(0, Math.ceil((deadline - Date.now()) / 1000))} s`;
  };
  tick();
  run.timer = setInterval(tick, 200);
}

function progressText(p, timeLimit, single) {
  const clock = single ? '' : ` (${Math.floor(p.elapsed)} of ${timeLimit} s)`;
  const best = p.bestWidth === null ? `${p.placed} of ${p.words} words placed so far` : `best so far ${p.bestPlaced} of ${p.words} words at ${round2(p.bestWidth)} mm cells`;
  return `Searching${clock}: ${best}. ${p.tried} layouts tried. Press Stop to keep the best one.`;
}

// Search in a worker so long runs do not freeze the page. Resolves with
// { result, reason }. Falls back to searching on the page if workers fail.
function runSearch(job, timeLimit) {
  const onPage = () => {
    const generator = createGenerator(job);
    const started = Date.now();
    let reason = 'finished';
    for (const _ of generator.run()) {
      if (!job.single && Date.now() - started >= timeLimit * 1000) {
        reason = 'time';
        break;
      }
    }
    return { result: generator.best(), reason };
  };
  return new Promise((resolve) => {
    let worker;
    try {
      worker = new Worker(new URL('./solver-worker.js', import.meta.url), { type: 'module' });
    } catch {
      return resolve(onPage());
    }
    setRunning({ worker, timeLimit });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') status(progressText(data, timeLimit, !!job.single));
      else if (data.type === 'best') showResult(data.result);
      else if (data.type === 'done') {
        worker.terminate();
        setRunning(null);
        resolve(data);
      }
    };
    worker.onerror = () => {
      worker.terminate();
      setRunning(null);
      resolve(onPage());
    };
    worker.postMessage({ type: 'start', job, timeLimit });
  });
}

// Draw a layout the search produced. It is stored with the puzzle once the
// search ends.
function showResult(result) {
  state.result = { ...result, geometry: geometrySignature(result.cellWidth) };
  // The zones are read against the grid the layout was built on.
  rebuildModel();
  state.result.inputs = inputSignature(model.reserved);
  render();
}

// Try many layouts within the time limit and keep the fittest. The best one
// so far is drawn while the search runs. Words run in
// every ticked direction and cross wherever they can.
async function generate() {
  if (running) return running.worker.postMessage({ type: 'stop' });
  syncInputs();
  rebuildModel();
  const words = parseWords(state.words);
  if (!words.length) return status('Add at least one word before generating.', true);
  if (!DIRECTION_NAMES.some((name) => state.solver.directions[name])) return status('Tick at least one direction.', true);
  const job = JSON.parse(JSON.stringify({ puzzle: state.puzzle, grid: state.grid, zones: state.zones, words }));
  job.solver = { directions: { ...state.solver.directions }, crossing: 100, filler: state.solver.filler, maxOmit: state.solver.maxOmit, seed: Math.floor(Math.random() * 1e9) };
  status('Searching…');
  const { result, reason } = await runSearch(job, state.solver.timeLimit);
  if (!result) return status('There are no free cells to put letters in.', true);
  showResult(result);
  persist();
  syncInputs();

  const placed = result.placements.length;
  const missed = result.unplaced.length;
  const where = state.grid.fixedWidth ? '' : ` at ${round2(result.cellWidth)} mm cells`;
  const tried = result.tried > 1 ? ` Best of ${result.tried} layouts` : ' One layout';
  const ending = { finished: '.', time: ', when the time ran out.', stopped: ', when you stopped the search.' }[reason];
  let summary;
  if (!missed) summary = `Placed all ${words.length} words${where}.`;
  else if (result.valid) summary = `Placed ${placed} of ${words.length} words${where}, within the ${state.solver.maxOmit} you allow to omit.`;
  else summary = `Only ${placed} of ${words.length} words fit${where}, and you allow ${state.solver.maxOmit} to be omitted. Showing the best layout found: try a longer search, smaller cells or fewer reserved cells.`;
  status(`${summary}${tried} tried${ending}`, !result.valid);
}

// ---------- inputs ----------

function syncInputs() {
  for (const el of document.querySelectorAll('[data-path]')) {
    const value = getPath(state, el.dataset.path);
    if (el.type === 'checkbox') el.checked = !!value;
    else if (document.activeElement !== el) el.value = value;
  }
  for (const el of document.querySelectorAll('[data-layer]')) el.checked = state.layers[el.dataset.layer];
  for (const el of document.querySelectorAll('[data-export-layer]')) el.checked = state.exportLayers[el.dataset.exportLayer];
}

function onInput(el) {
  const path = el.dataset.path;
  let value;
  if (el.type === 'checkbox') value = el.checked;
  else if (el.type === 'number' || el.type === 'range') {
    value = Number(el.value);
    if (el.value === '' || !Number.isFinite(value)) return;
    const [min, max] = LIMITS[path];
    value = Math.min(max, Math.max(min, value));
  } else value = el.value;
  setPath(state, path, value);
  persist();
  render();
}

function buildControls() {
  // Opposite directions sit side by side.
  $('directions').innerHTML = DIRECTION_NAMES.map(
    (name) => `<label><input type="checkbox" data-path="solver.directions.${name}"> ${DIRECTIONS[name].label} (${DIRECTIONS[name].compass})</label>`,
  ).join('');
  $('layers').innerHTML =
    LAYERS.map((l) => `<label><input type="checkbox" data-layer="${l.id}"> ${l.label}</label>`).join('') +
    '<label><input type="checkbox" id="showStats"> Stats</label>';
  $('showStats').addEventListener('change', () => {
    ui.showStats = $('showStats').checked;
    persistUi();
    applyPanels();
  });
  $('exportLayers').innerHTML = LAYERS.map((l) => `<label><input type="checkbox" data-export-layer="${l.id}"> ${l.label}</label>`).join('');

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.path) onInput(el);
    else if (el.dataset.layer) {
      state.layers[el.dataset.layer] = el.checked;
      persist();
      layerNodes[el.dataset.layer].style.display = el.checked ? '' : 'none';
    } else if (el.dataset.exportLayer) {
      state.exportLayers[el.dataset.exportLayer] = el.checked;
      persist();
    }
  });
  // Snap typed numbers back into range once editing ends.
  document.addEventListener('change', (e) => e.target.dataset.path && syncInputs());

  $('generate').addEventListener('click', () => generate());
  $('layoutJumbles').addEventListener('click', layoutJumbles);
  $('clearJumbles').addEventListener('click', () => {
    state.jumble.result = null;
    persist();
    render(['jumble']);
    status('Cleared the jumble badges.');
  });
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.addEventListener('click', () => {
      if (running) return status('Wait for the search to finish, or press Stop, before switching.', true);
      ui.mode = button.dataset.mode;
      persistUi();
      applyMode();
      render();
    });
  }

  for (const button of document.querySelectorAll('[data-tool]')) {
    button.addEventListener('click', () => {
      view.tool = button.dataset.tool;
      for (const b of document.querySelectorAll('[data-tool]')) b.classList.toggle('active', b === button);
      svg.classList.toggle('painting', view.tool !== 'view');
      if (view.tool !== 'view' && !state.layers.zones) {
        state.layers.zones = true;
        syncInputs();
        layerNodes.zones.style.display = '';
      }
      renderToolPanel();
    });
  }
  $('paintEdges').addEventListener('click', () => {
    state.zones.push({ edges: true });
    persist();
    render(['zones', 'letters', 'jumble']);
  });
  for (const button of document.querySelectorAll('[data-collapse]')) {
    button.addEventListener('click', () => {
      ui.collapsed[button.dataset.collapse] = !ui.collapsed[button.dataset.collapse];
      persistUi();
      applyPanels();
    });
  }
  $('undoZone').addEventListener('click', undoZone);
  $('clearZones').addEventListener('click', () => {
    if (!state.zones.length || !confirm('Remove every reserved zone?')) return;
    state.zones = [];
    persist();
    render(['zones', 'letters', 'jumble']);
  });
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'z' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) {
      e.preventDefault();
      undoZone();
    }
  });

  $('refImage').addEventListener('change', () => {
    const file = $('refImage').files[0];
    if (view.refUrl) URL.revokeObjectURL(view.refUrl);
    view.refUrl = file ? URL.createObjectURL(file) : null;
    renderReference();
  });
  $('refOpacity').addEventListener('input', () => {
    view.refOpacity = Number($('refOpacity').value) / 100;
    renderReference();
  });

  $('wordlist').addEventListener('pointerover', (e) => {
    const chip = e.target.closest('.chip');
    highlightAnswer(chip?.dataset.word);
    highlightJumble(chip?.dataset.jumble);
  });
  $('wordlist').addEventListener('pointerleave', () => {
    highlightAnswer(null);
    highlightJumble(null);
  });
}

const TOOL_TEXT = {
  view: ['View', 'Pick Exclude zones above the preview to mark the areas kept for feature art.'],
  jumble: ['Jumble', 'Badges mark the letters that make up each jumble word. Point at a word under the preview to pick out its badges.'],
  zones: ['Exclude zones', 'Click a tile to exclude it from the word search, or drag across several. Click or start the drag on an excluded tile to bring tiles back instead.'],
};

// The right-hand panel shows the options for the selected tool.
function renderToolPanel() {
  const [title, intro] = TOOL_TEXT[ui.mode === 'jumble' ? 'jumble' : view.tool];
  $('toolTitle').textContent = title;
  $('toolIntro').textContent = intro;
  $('zoneTools').hidden = view.tool === 'view' || ui.mode === 'jumble';
  if (!model) return;
  const edgeCells = model.grid.cells.filter((c) => c.inside < 1 - 1e-6);
  const open = edgeCells.filter((c) => !model.reserved.has(c.key)).length;
  $('paintEdges').disabled = !open;
  $('edgeHint').textContent = edgeCells.length
    ? `Reserves every cell that is not fully inside the puzzle. ${open} of ${edgeCells.length} edge cells are still open.`
    : 'Every cell is fully inside the puzzle, so there are no edge cells to reserve.';
  $('undoZone').disabled = $('clearZones').disabled = !state.zones.length;
  $('zoneHint').textContent = `${model.reserved.size} cells reserved. Undo removes the latest click, drag or edge fill.`;
}

function applyPanels() {
  $('showStats').checked = ui.showStats;
  $('metrics').hidden = !ui.showStats;
  for (const side of ['left', 'right']) {
    const collapsed = !!ui.collapsed[side];
    document.querySelector('main').classList.toggle(`${side}-collapsed`, collapsed);
    $(`${side}Panel`).classList.toggle('collapsed', collapsed);
    document.querySelector(`[data-collapse="${side}"]`).setAttribute('aria-expanded', String(!collapsed));
  }
}

// Fade every badge except those of jumble word `number`.
function highlightJumble(number) {
  layerNodes.jumble.classList.toggle('picking', !!number);
  for (const g of layerNodes.jumble.children) g.classList.toggle('hot', g.id === `jumble-${number}`);
}

function highlightAnswer(word) {
  for (const line of layerNodes.answers.children) line.classList.toggle('hot', line.dataset.word === word);
}

// ---------- zone painting ----------

function undoZone() {
  if (!state.zones.length) return;
  state.zones.pop();
  persist();
  render(['zones', 'letters', 'jumble']);
}

function pointerMm(e) {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return [round2(p.x), round2(p.y)];
}

// The grid cell under a point in mm, if there is one.
function cellAt([x, y]) {
  return model.grid.index.get(cellKey(...pointToCell(model.grid, x, y)));
}

function setupPainting() {
  const cursor = $('cursor');
  const moveCursor = (e) => {
    const show = view.tool !== 'view';
    cursor.style.display = show ? '' : 'none';
    if (!show) return;
    const cell = cellAt(pointerMm(e));
    cursor.style.display = cell ? '' : 'none';
    if (cell) cursor.setAttribute('points', diamondPoints(model.grid, cell.x, cell.y).map((p) => p.join(',')).join(' '));
  };
  // Add the tile under each point from the last pointer position to this
  // one, so a fast drag leaves no gaps.
  const extend = (to) => {
    const from = view.stroke.last;
    const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / (model.grid.H / 3)));
    let added = false;
    for (let s = 0; s <= steps; s++) {
      const cell = cellAt([from[0] + ((to[0] - from[0]) * s) / steps, from[1] + ((to[1] - from[1]) * s) / steps]);
      if (!cell || view.stroke.keys.has(cell.key)) continue;
      view.stroke.keys.add(cell.key);
      view.stroke.tiles.push([round2(cell.x), round2(cell.y)]);
      added = true;
    }
    view.stroke.last = to;
    return added;
  };
  svg.addEventListener('pointerdown', (e) => {
    if (view.tool === 'view' || e.button !== 0) return;
    svg.setPointerCapture(e.pointerId);
    // A gesture that starts on an excluded cell erases; any other paints.
    const start = pointerMm(e);
    const erase = model.reserved.has(cellKey(...pointToCell(model.grid, start[0], start[1])));
    view.stroke = { erase, tiles: [], keys: new Set(), last: start };
    extend(start);
    render(['zones', 'letters', 'jumble']);
  });
  svg.addEventListener('pointermove', (e) => {
    moveCursor(e);
    if (!view.stroke) return;
    if (extend(pointerMm(e))) render(['zones', 'letters', 'jumble']);
  });
  const finish = () => {
    if (!view.stroke) return;
    const { erase, tiles } = view.stroke;
    if (tiles.length) state.zones.push({ erase, tiles });
    view.stroke = null;
    persist();
    render(['zones', 'letters', 'jumble']);
  };
  svg.addEventListener('pointerup', finish);
  svg.addEventListener('pointercancel', finish);
  svg.addEventListener('pointerleave', () => (cursor.style.display = 'none'));
}

// ---------- save, load, export ----------

const pickSettings = (from) => JSON.parse(JSON.stringify(Object.fromEntries(SETTINGS_KEYS.map((k) => [k, from[k]]))));
// Whole layout: the settings section plus this puzzle's words, zones and letters.
const snapshot = () => ({
  ...FORMAT,
  saved: new Date().toISOString(),
  name: state.name,
  settings: pickSettings(state),
  ...JSON.parse(JSON.stringify({ words: state.words, zones: state.zones, result: state.result, jumble: state.jumble })),
});

// Replace the settings and keep this puzzle's name, words and zones.
function applySettings(settings) {
  loadState({ name: state.name, words: state.words, zones: state.zones, result: state.result, jumble: state.jumble, settings });
}
const fileSlug = () => (state.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'layout') + '-wordsearch';

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// slot: index of the save slot this layout came from, or null for a file
// or embedded puzzle. Left out, the current slot stays as it is.
function loadState(data, slot) {
  const packed = isPacked(data);
  const layout = packed ? unpack(data) : data;
  state = normalise(layout);
  if (packed && state.result) {
    // Packed text leaves out the signatures that tie letters to their grid and inputs.
    state.result.geometry = geometrySignature(state.result.cellWidth);
    rebuildModel();
    state.result.inputs = layout.result.stale ? null : inputSignature(model.reserved);
  }
  if (slot !== undefined) setCurrentSlot(slot);
  persist();
  syncInputs();
  render();
}

function setCurrentSlot(slot) {
  ui.currentSlot = slot;
  persistUi();
  renderSlots();
}

function readSlots() {
  try {
    const slots = JSON.parse(localStorage.getItem(SLOTS_KEY) || '[]');
    return Array.from({ length: SLOT_COUNT }, (_, i) => (slots[i] && slots[i].data ? slots[i] : null));
  } catch {
    return new Array(SLOT_COUNT).fill(null);
  }
}

function writeSlots(slots) {
  try {
    localStorage.setItem(SLOTS_KEY, JSON.stringify(slots));
    return true;
  } catch {
    status('The browser storage is full. Export a JSON file instead, or clear a slot.', true);
    return false;
  }
}

// Each row's name box names what Save will store there. The row the layout
// was loaded from or last saved to is marked, and its name box also renames
// the layout on screen.
function renderSlots() {
  const slots = readSlots();
  const list = $('slots');
  list.replaceChildren();
  slots.forEach((slot, i) => {
    const current = ui.currentSlot === i && !!slot;
    const li = document.createElement('li');
    li.classList.toggle('current', current);
    const when = slot ? new Date(slot.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
    li.innerHTML =
      `<span>${i + 1}</span>` +
      `<input type="text" maxlength="60" placeholder="Empty slot" aria-label="Slot ${i + 1} name" spellcheck="false">` +
      `<button class="small" data-act="save">Save</button>` +
      `<button class="small" data-act="load" ${slot ? '' : 'disabled'}>Load</button>` +
      `<button class="small" data-act="clear" ${slot ? '' : 'disabled'}>Clear</button>` +
      (slot ? `<span class="when">${current ? 'Currently loaded · ' : ''}Saved ${when}</span>` : '');
    const input = li.querySelector('input');
    input.value = current ? state.name : slot ? slot.name : '';
    if (current) {
      input.addEventListener('input', () => {
        state.name = input.value.trim() || slot.name;
        persist();
        renderInfo();
      });
    }
    li.addEventListener('click', (e) => {
      const act = e.target.dataset?.act;
      if (!act) return;
      const all = readSlots();
      if (act === 'save') {
        if (all[i] && !current && !confirm(`Replace "${all[i].name}" in slot ${i + 1} with the current layout?`)) return;
        state.name = input.value.trim() || state.name;
        all[i] = { name: state.name, savedAt: new Date().toISOString(), data: snapshot() };
        if (!writeSlots(all)) return;
        persist();
        setCurrentSlot(i);
        renderInfo();
        status(`Saved "${state.name}" to slot ${i + 1}.`);
      } else if (act === 'load') {
        loadState(all[i].data, i);
        status(`Loaded "${all[i].name}" from slot ${i + 1}.`);
      } else if (act === 'clear') {
        if (!confirm(`Clear "${all[i].name}" from slot ${i + 1}?`)) return;
        all[i] = null;
        if (!writeSlots(all)) return;
        if (ui.currentSlot === i) ui.currentSlot = null;
        persistUi();
        renderSlots();
        status(`Cleared slot ${i + 1}.`);
      }
    });
    list.append(li);
  });
}

function setupEmbedded() {
  const select = $('embedded');
  select.innerHTML = EMBEDDED.map((e) => `<option value="${e.id}">${e.label}</option>`).join('');
  const label = () => EMBEDDED.find((e) => e.id === select.value).label;

  $('loadEmbedded').addEventListener('click', async () => {
    if (!confirm(`Load the embedded ${label()} puzzle? It replaces the current layout.`)) return;
    try {
      const data = await fetchEmbedded(select.value);
      if (!data || typeof data.words !== 'string') throw new Error('not a layout');
      // A puzzle that holds only words keeps the settings already on screen.
      loadState(data.settings ? data : { ...data, settings: pickSettings(state) }, null);
      status(`Loaded the embedded ${label()} puzzle.`);
    } catch {
      status(`Could not load the embedded ${label()} puzzle.`, true);
    }
  });

  $('saveEmbedded').addEventListener('click', async () => {
    if (!confirm(`Overwrite the embedded ${label()} puzzle file with the current layout?`)) return;
    try {
      await saveEmbedded(select.value, snapshot());
      status(`Saved the current layout to dist/embedded/${select.value}.json. Commit and deploy to share it.`);
    } catch {
      status(`Could not save the embedded ${label()} puzzle.`, true);
    }
  });
  // Writing files needs the local server, so the button stays hidden elsewhere.
  canSaveEmbedded().then((ok) => {
    $('saveEmbedded').hidden = !ok;
    if (ok) $('embeddedHint').textContent = 'Built-in puzzles that ship with the tool. Save to embedded rewrites the chosen puzzle file on this computer.';
  });
}

function setupFiles() {
  // The JSON dialog either shows the layout as packed text to copy, or takes
  // layout text pasted in to load.
  const openJsonDialog = (exporting, text, note, isError = false) => {
    $('jsonTitle').textContent = exporting ? 'Layout JSON' : 'Load layout JSON';
    $('jsonText').value = text;
    $('jsonText').readOnly = exporting;
    $('jsonText').placeholder = exporting ? '' : 'Paste layout JSON here';
    $('jsonSize').textContent = note;
    $('jsonSize').classList.toggle('error', isError);
    $('copyJson').hidden = $('downloadJson').hidden = !exporting;
    $('applyJson').hidden = $('chooseJson').hidden = exporting;
    $('copyJson').textContent = 'Copy';
    $('jsonDialog').showModal();
    $('jsonText').scrollTop = 0;
    if (!exporting) $('jsonText').focus();
  };
  $('saveJson').addEventListener('click', () => {
    rebuildModel();
    const stale = !!state.result && state.result.inputs !== inputSignature(model.reserved);
    const text = JSON.stringify(pack(snapshot(), stale));
    const tooLong = text.length > SHEET_CELL_LIMIT;
    openJsonDialog(
      true,
      text,
      `${text.length.toLocaleString()} characters, packed. ` +
        (tooLong ? `That is over the ${SHEET_CELL_LIMIT.toLocaleString()} a Google Sheets cell can hold.` : `A Google Sheets cell holds up to ${SHEET_CELL_LIMIT.toLocaleString()}.`),
      tooLong,
    );
  });
  // Load packed text or an older readable layout. Returns false if it is neither.
  const loadJsonText = (text) => {
    try {
      const data = JSON.parse(text);
      const settings = data?.settings ?? data;
      if (!isPacked(data) && (!settings || typeof settings !== 'object' || !settings.puzzle || !settings.grid)) return false;
      loadState(data, null);
      return true;
    } catch {
      return false;
    }
  };
  $('applyJson').addEventListener('click', () => {
    if (!loadJsonText($('jsonText').value)) {
      $('jsonSize').textContent = 'That text is not a word search layout. Paste the whole of the exported JSON.';
      $('jsonSize').classList.add('error');
      return;
    }
    $('jsonDialog').close();
    status(`Loaded "${state.name}" from the pasted JSON.`);
  });
  $('chooseJson').addEventListener('click', () => $('jsonFile').click());
  $('copyJson').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('jsonText').value);
    } catch {
      // Without clipboard permission, fall back to copying the selection.
      $('jsonText').select();
      document.execCommand('copy');
    }
    $('copyJson').textContent = 'Copied ✓';
    status('Copied the layout JSON to the clipboard.');
  });
  $('downloadJson').addEventListener('click', () => {
    download(`${fileSlug()}.json`, $('jsonText').value, 'application/json');
    status('Downloaded the layout as a JSON file.');
  });
  $('closeJson').addEventListener('click', () => $('jsonDialog').close());
  $('loadJson').addEventListener('click', () => openJsonDialog(false, '', 'Paste the text from Export JSON, or choose a layout file. Older, readable layout files load too.'));
  $('restoreDefaults').addEventListener('click', () => {
    if (!confirm('Restore every setting to its default? The layout name, words and zones are kept.')) return;
    applySettings(pickSettings(defaults()));
    status('Restored the default settings.');
  });
  $('jsonFile').addEventListener('change', async () => {
    const file = $('jsonFile').files[0];
    $('jsonFile').value = '';
    if (!file) return;
    $('jsonDialog').close();
    if (loadJsonText(await file.text())) status(`Loaded "${state.name}" from ${file.name}.`);
    else status(`${file.name} is not a word search layout file.`, true);
  });
  setupEmbedded();
  $('saveSvg').addEventListener('click', () => {
    rebuildModel();
    if (!LAYERS.some((l) => state.exportLayers[l.id])) return status('Tick at least one layer to export.', true);
    download(`${fileSlug()}.svg`, buildSvg(model, state.exportLayers), 'image/svg+xml');
    status(state.result ? 'Exported the SVG.' : 'Exported the SVG without letters. Generate first to include them.', !state.result);
  });
}

$('version').textContent = `v${VERSION}`;
setupPreview();
buildControls();
applyPanels();
applyMode();
setupPainting();
setupFiles();
syncInputs();
render();
renderSlots();
