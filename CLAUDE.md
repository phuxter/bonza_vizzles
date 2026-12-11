# Bonza Vizzles: Word Search Studio

Tools for making physical jigsaw puzzles ("Vizzles"). Each puzzle is an illustrated scene (first theme: tropical island; space and medieval follow) with a word search hidden in it. Letters sit on an isometric grid that is cropped to the rectangular puzzle. Large feature items (Kraken, Anaconda, …) occupy reserved zones that get no letters.

This repo holds the **word search tool**: a browser app that arranges words on the iso grid and exports the layout as SVG for the artist (Ben) to paint over.

## Run and check

- `python3 serve.py` serves `dist/` at http://127.0.0.1:8135/ (standard library only, `--port` to change).
- `node scripts/check.mjs` runs the grid, solver and SVG checks. Run it after changing anything in `dist/js/`.

- `bash deploy/deploy.sh` publishes `dist/` to S3/CloudFront (prototyping); `--dry-run` uploads nothing. The bucket, distribution and AWS profile live in the git-ignored `deploy/deploy.env` because this repo is public; never commit them. The `deploy-vizzles` skill in `.claude/skills/` wraps it and says when to bump `dist/js/version.js`.

There is no build step and no dependencies. `dist/` is the source, written as plain ES modules.

## Layout

- `dist/js/grid.js`: iso geometry in mm. Cells are diamonds addressed `(u, v)`; +u runs south-east, +v runs south-west. Also grid-line clipping and reserved-zone lookup.
- `dist/js/solver.js`: seeded word placement and filler letters. No DOM. `createSolver()` is a resumable search: greedy starts, then improvement moves that evict a few words and try to place more. `solve()` runs it to the end. `EFFORTS` sets how long each effort level searches.
- `dist/js/generator.js`: tries many candidate layouts (one solver run per cell width and seed) and keeps the fittest. With `grid.fixedWidth` off, `grid.cellWidth` is a minimum and the generator searches for the widest cells that still fit the words.
- `dist/js/solver-worker.js`: runs the generator in a Web Worker with progress, the time limit and stop. A search cut short keeps the best layout so far.
- `scripts/capacity.mjs`: measures how many of the embedded 100-word lists fit at different cell sizes, with and without the stand-in feature zones in `scripts/zones.mjs`.
- `dist/js/jumble.js`: jumble words. `assignJumbles()` picks one letter already on the puzzle for each letter of each jumble word (spare cells first, then word cells, spread apart, one badge per cell). No DOM, seeded.
- `dist/js/pack.js`: the packed layout format (`f: 'bvws3'`) that Export JSON produces, about a sixth of the size of the readable layout so it fits in a Google Sheets cell. `pack()` and `unpack()` convert to and from a version 2 layout; the format is described at the top of the file.
- `dist/js/svg.js`: per-layer SVG markup shared by the live preview and the export, so the two cannot drift apart.
- `dist/embedded/*.json`: the built-in puzzles (Island, Space, Medieval) as layout files, listed in `dist/js/embedded.js`. They start with 100 words each and no settings. `serve.py` accepts `PUT /api/embedded/<id>` so the page can save the current layout over one; the button is hidden when `GET api/status` fails, as it does on the deployed site.
- `dist/js/app.js`: UI, state, autosave, save slots, JSON and SVG export.

## Rules of the domain

- All sizes are millimetres. The default puzzle is 490 × 360 mm, matching the knife (die-cut) file.
- Words read in up to six directions on three axes: the iso diagonals UP = NW (shown as Up-left), DOWN = SE (Down-right), LEFT = SW (Down-left), RIGHT = NE (Up-right), and the vertical NORTH (Up) and SOUTH (Down), which step to the tile directly above or below, a cell height apart. `solver.directions` holds a checkbox per direction; all are on by default. The keys are stored in saved results and in the SVG's `data-direction`, so keep them.
- The app always searches at crossing 100%: words share letters wherever they can, to fit more words and wider cells.
- Words may share letters where they cross but do not have to. Two words never overlap or run on along the same line.
- Letters are upright, centred in their cell, and exported as live `<text>`.
- Reserved zones are stored as points in mm, not as cell keys, so they survive a change of grid size. Clicking or dragging excludes one tile at a time (`{ erase, tiles }`, the centres of the tiles touched); older layouts may also hold round brush strokes (`{ erase, r, pts }`). A `{ edges: true }` zone (the Paint edges button) reserves every cell cut by the puzzle edge.
- Edge cells are chosen by `grid.edgeMode`: `bleed` (any part inside) or `most` (90% or more inside). Any other saved value loads as `most`.
- One candidate (seed, cell width, effort, inputs) must always produce the same layout. Keep the solver and generator free of clocks and `Math.random`; only the worker reads the clock, to enforce `solver.timeLimit`. Generate starts from a random seed, explores many candidates and stores the winner's seed, cell width and effort in the result, so a `single` generator job can repeat it.
- A layout is valid when it omits at most `solver.maxOmit` words. Fitness is valid first, then most words, then widest cells (the generator's `prefer: 'cells'` option, unused by the app, puts widest cells first). A fixed-width layout with no omitted words is perfect and ends the search early.
- With a variable width the layout is drawn and exported at `result.cellWidth`, not `grid.cellWidth`. Use `model.gridSettings` for geometry.
- The search maximises the number of words placed, then letters placed. Capacity is limited by cells: each cell holds one letter and at most one word per axis. With the stand-in Island zones the vertical axis adds about 3 to 5 words at a given cell width.
- SVG layers are top-level groups with stable ids: `zones`, `grid`, `outline`, `answers`, `letters` (with `letters-words` and `letters-filler` inside), `jumble` (one `jumble-N` group per jumble word). Ben's workflow depends on these names.
- Saved JSON carries `version`. A layout file has a `settings` section (puzzle, grid, text, solver, layers, exportLayers) beside the puzzle's own `name`, `words`, `zones`, `result` and `jumble` (`words` plus the laid-out `result`). `normalise()` in `app.js` must keep loading older files (version 1 had the settings at the top level). Save slots, autosave and the embedded puzzles use this readable form; Export JSON packs it, and Load JSON accepts packed text (pasted or a file) as well as readable files. Packed cell ids, direction bits and layer bits depend on the order of `DIRECTION_NAMES` and `LAYERS`, so only ever append to those.

- The app has two modes, Word Search and Jumble (`ui.mode`, kept per browser). The box promises 100 words: about 85 to 90 word search words (riddle answers and category words, one list) plus jumble words. Jumble mode only edits `jumble.words` and lays out badges; badge N marks the letters of the Nth jumble word.
- Jumble badges are tied to the letters they were laid out on (`jumble.result.basis`). Generating the word search again drops them.

## Not built yet

Separate riddle and category lists, token art types for jumbles, smarter filler letters, keeping letters clear of piece cut lines, theme presets, and the knife tool integration.
