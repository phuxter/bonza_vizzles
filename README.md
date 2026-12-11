# Bonza Vizzles: Word Search Studio

A browser tool that lays out a word search on an isometric grid cropped to a rectangular jigsaw puzzle, and exports it as SVG for the artwork.

## Run it

```bash
python3 serve.py
```

Then open http://127.0.0.1:8135/. Keep the terminal open; Ctrl+C stops it.

## Use it

1. Set the puzzle size and the iso cell size in millimetres.
2. List the words, one per line.
3. Choose **Exclude zones** and click or drag over the tiles kept for feature art, one tile at a time. A click or drag that starts on an excluded tile brings tiles back instead. Load a sketch under **Tracing image** to paint over it. **Paint edges** in the tools panel reserves every cell that is not fully inside the puzzle. Both side panels collapse with the arrow at their top.
4. Press **Generate**. It tries many layouts for up to the **Search time** and keeps the fittest; a countdown beside the button shows the time left, the best layout so far is drawn while it searches, and **Stop** keeps it. Tick the directions words may run in under **Search**; they share letters wherever they can. **Allowed number of words to omit** sets how many words a layout may leave out and still count. Untick **Fixed width** to make the cell width a minimum: the search then looks for the widest cells that still fit the words.
5. Switch to **Jumble** in the header to add jumble words: list them and press **Layout jumbles**. Each letter of each word gets a numbered badge on a letter already on the puzzle (1 for the first word, and so on). Generating the word search again clears the badges.
6. Save to one of nine browser slots (the layout is named in its slot; the loaded slot is marked "Currently loaded"), use **Export JSON** to get the layout as packed text with a Copy button (short enough for one spreadsheet cell; **Load JSON** takes it pasted back in), or export the SVG.

Three 100-word puzzles are built in (Island, Space, Medieval): pick one under **Embedded puzzle** and press **Load embedded**. When running locally, **Save to embedded** writes the current layout back to `dist/embedded/<name>.json`.

Words run in up to six directions: the four diagonals (up-left NW, down-right SE, down-left SW, up-right NE) and straight up (N) and down (S).

The SVG is 1:1 in millimetres with live text. Its layers are `zones`, `grid`, `outline`, `answers` and `letters`.

## Deploy it

```bash
bash deploy/deploy.sh --dry-run   # checks, then lists what would upload
bash deploy/deploy.sh             # checks, uploads, invalidates CloudFront
```

The bucket, CloudFront distribution and AWS profile are read from `deploy/deploy.env`, which is not committed. Copy `deploy/deploy.env.example` to create it.

## Check it

```bash
node scripts/check.mjs
```
