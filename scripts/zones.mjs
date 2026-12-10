// Stand-in feature zones for capacity tests, roughly where the island artwork has them.
const puzzle = { width: 490, height: 360 };

// Feature art footprints as brush strokes, in fractions of the puzzle size.
const at = (fx, fy) => [fx * puzzle.width, fy * puzzle.height];
const stroke = (r, ...pts) => ({ erase: false, r, pts: pts.map((p) => at(...p)) });
export const ISLAND_ZONES = [
  stroke(20, [0.06, 0.32], [0.17, 0.2], [0.31, 0.13]), // anaconda
  stroke(24, [0.27, 0.3]), // palm
  stroke(26, [0.6, 0.2], [0.6, 0.26]), // pineapple
  stroke(48, [0.84, 0.08], [0.95, 0.18]), // temple
  stroke(22, [0.12, 0.47], [0.23, 0.47]), // crab
  stroke(20, [0.39, 0.52], [0.39, 0.66]), // pelican
  stroke(28, [0.68, 0.64]), // anchor
  stroke(24, [0.12, 0.8], [0.32, 0.8]), // whale
  stroke(34, [0.43, 0.88], [0.57, 0.88]), // kraken
  stroke(30, [0.78, 0.9], [0.95, 0.9]), // shipwreck
  stroke(22, [0.05, 0.97]), // mermaid
];

