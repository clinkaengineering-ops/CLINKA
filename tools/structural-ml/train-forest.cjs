// Trains the platform's own reading models: random forests that say what a layer holds, or what a sheet is, from
// its numbers (frontend/features/structural/engine/layerFeatures.ts, sheetFeatures.ts). Truth: the layers whose
// NAMES state their role; the sheets whose TITLES state what they are.
//
//   node train-forest.cjs layers.jsonl <out-dir>                                   (the layer model)
//   node train-forest.cjs sheets.jsonl <out-dir> sheet plan,elevation,section,other  (the sheet model)
//   BAG=30000 TREES=40 DEPTH=10 MIN_LEAF=20 node train-forest.cjs lines.jsonl <out-dir> line wall,other  (the wall-line model)
//
// 1. measures the model on files it never saw (5 folds; copies of one file always stay together);
// 2. trains the final model on everything and writes it as JSON for the engine;
// 3. writes two half-models (each trained on half of the files) for the blind reading benchmark,
//    which must never be judged on a file the model learned from.
const fs = require("fs");
const path = require("path");

const IN = process.argv[2] || path.join(__dirname, "layers.jsonl");
const OUT = process.argv[3] || __dirname;
const NAME = process.argv[4] || "layer";
const CLASSES = process.argv[5] ? process.argv[5].split(",") : ["wall", "column", "axis", "opening", "stairs", "furniture", "annotation", "hatch", "ignore"];
const TREES = Number(process.env.TREES || 60), DEPTH = Number(process.env.DEPTH || 11), MIN_LEAF = Number(process.env.MIN_LEAF || 4), BINS = 24;
// BAG: each tree learns from this many examples drawn at random (0: as many as there are) — for the large sets
const BAG = Number(process.env.BAG || 0);

// a small seeded generator: the same forest every run
let seed = 20261222;
const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

const rows = fs.readFileSync(IN, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
const data = rows.filter((r) => r.y && CLASSES.includes(r.y)).map((r) => ({ x: r.x, y: CLASSES.indexOf(r.y), g: r.g }));
const F = data[0].x.length, C = CLASSES.length;
console.log(`${NAME}s ${rows.length}, with a stated kind ${data.length}, features ${F}`);

function trainTree(S, w) {
  const f = [], t = [], l = [], r = [], p = [];
  const mtry = Math.max(2, Math.round(Math.sqrt(F)));
  const build = (idx, depth) => {
    const node = f.length;
    f.push(-1); t.push(0); l.push(-1); r.push(-1); p.push(null);
    const counts = new Float64Array(C);
    let total = 0;
    for (const i of idx) { counts[S[i].y] += w[S[i].y]; total += w[S[i].y]; }
    let gini = 1;
    for (let c = 0; c < C; c++) gini -= (counts[c] / total) ** 2;
    const leaf = () => { p[node] = Array.from(counts, (v) => Math.round((v / total) * 100) / 100); };
    if (depth >= DEPTH || idx.length < 2 * MIN_LEAF || gini < 1e-6) { leaf(); return node; }
    let best = null;
    const tried = new Set();
    while (tried.size < mtry) tried.add(Math.floor(rnd() * F));
    for (const k of tried) {
      const vals = idx.map((i) => S[i].x[k]).sort((a, b) => a - b);
      if (vals[0] === vals[vals.length - 1]) continue;
      const cuts = new Set();
      for (let b = 1; b < BINS; b++) { const v = vals[Math.floor((b * vals.length) / BINS)]; if (v > vals[0]) cuts.add(v); }
      for (const cut of cuts) {
        const L = new Float64Array(C);
        let nl = 0, wl = 0;
        for (const i of idx) if (S[i].x[k] < cut) { L[S[i].y] += w[S[i].y]; wl += w[S[i].y]; nl++; }
        if (nl < MIN_LEAF || idx.length - nl < MIN_LEAF) continue;
        const wr = total - wl;
        let gl = 1, gr = 1;
        for (let c = 0; c < C; c++) { gl -= (L[c] / wl) ** 2; gr -= ((counts[c] - L[c]) / wr) ** 2; }
        const score = (wl * gl + wr * gr) / total;
        if (!best || score < best.score) best = { score, k, cut };
      }
    }
    if (!best || best.score >= gini - 1e-9) { leaf(); return node; }
    f[node] = best.k; t[node] = best.cut;
    l[node] = build(idx.filter((i) => S[i].x[best.k] < best.cut), depth + 1);
    r[node] = build(idx.filter((i) => S[i].x[best.k] >= best.cut), depth + 1);
    return node;
  };
  // a bootstrap sample of the layers
  const idx = Array.from({ length: BAG ? Math.min(BAG, S.length) : S.length }, () => Math.floor(rnd() * S.length));
  build(idx, 0);
  return { f, t, l, r, p };
}

function trainForest(S) {
  // rare kinds of layer weigh as much as common ones (to a point), so "annotation" does not drown the rest
  const n = new Array(C).fill(0);
  for (const s of S) n[s.y]++;
  const w = n.map((v) => (v ? Math.min(8, S.length / (C * v)) : 1));
  return Array.from({ length: TREES }, () => trainTree(S, w));
}

function predict(forest, x) {
  const out = new Float64Array(C);
  for (const tr of forest) {
    let n = 0;
    while (tr.f[n] >= 0) n = x[tr.f[n]] < tr.t[n] ? tr.l[n] : tr.r[n];
    for (let c = 0; c < C; c++) out[c] += tr.p[n][c];
  }
  return Array.from(out, (v) => v / forest.length);
}

// ---- 1. on files never seen
const FOLDS = 5;
const conf = Array.from({ length: C }, () => new Array(C).fill(0));
const sure = { 0.6: [0, 0, 0], 0.8: [0, 0, 0], 0.9: [0, 0, 0] }; // [answers, right, of all]
const wallAt = { 0.5: [0, 0], 0.7: [0, 0], 0.85: [0, 0] }; // [called wall, truly wall]
let wallsTotal = 0;
for (let k = 0; k < FOLDS; k++) {
  const train = data.filter((d) => hash(d.g) % FOLDS !== k), test = data.filter((d) => hash(d.g) % FOLDS === k);
  const forest = trainForest(train);
  for (const d of test) {
    const pr = predict(forest, d.x);
    let top = 0;
    for (let c = 1; c < C; c++) if (pr[c] > pr[top]) top = c;
    conf[d.y][top]++;
    for (const th of Object.keys(sure)) { sure[th][2]++; if (pr[top] >= +th) { sure[th][0]++; if (top === d.y) sure[th][1]++; } }
    if (d.y === 0) wallsTotal++;
    for (const th of Object.keys(wallAt)) if (pr[0] >= +th) { wallAt[th][0]++; if (d.y === 0) wallAt[th][1]++; }
  }
  console.log(`fold ${k + 1}: trained on ${train.length}, tested on ${test.length}`);
}
const lines = [`${NAME}s with a stated kind: ${data.length}; measured on files the model never saw (${FOLDS} folds, copies of a file kept together)`, ""];
let right = 0, all = 0;
lines.push(`${"truth \\ said".padEnd(12)}${CLASSES.map((c) => c.slice(0, 9).padStart(10)).join("")}${"recall".padStart(9)}`);
conf.forEach((row, y) => {
  const n = row.reduce((s, v) => s + v, 0);
  right += row[y]; all += n;
  lines.push(`${CLASSES[y].padEnd(12)}${row.map((v) => String(v).padStart(10)).join("")}${(n ? Math.round((100 * row[y]) / n) + "%" : "-").padStart(9)}`);
});
lines.push(`${"precision".padEnd(12)}${CLASSES.map((_, c) => { const n = conf.reduce((s, row) => s + row[c], 0); return (n ? Math.round((100 * conf[c][c]) / n) + "%" : "-").padStart(10); }).join("")}`);
lines.push("", `right overall: ${right} of ${all} (${Math.round((100 * right) / all)}%)`);
for (const th of Object.keys(sure)) lines.push(`when the model is at least ${Math.round(th * 100)}% sure: it answers for ${Math.round((100 * sure[th][0]) / sure[th][2])}% of the ${NAME}s and is right ${Math.round((100 * sure[th][1]) / Math.max(1, sure[th][0]))}% of the time`);
for (const th of Object.keys(wallAt)) lines.push(`"${CLASSES[0]}" at ${Math.round(th * 100)}% or more: ${wallAt[th][0]} ${NAME}s called so, ${Math.round((100 * wallAt[th][1]) / Math.max(1, wallAt[th][0]))}% truly so; ${Math.round((100 * wallAt[th][1]) / Math.max(1, wallsTotal))}% of all of them found`);
fs.writeFileSync(path.join(OUT, `${NAME}s-report.txt`), lines.join("\n"), "utf8");
console.log(lines.join("\n"));

// ---- 2 and 3. the models
// leaves keep their shares; inner nodes carry 0 in place of the list (smaller file)
const pack = (forest, note) => JSON.stringify({ note, classes: CLASSES, features: F, trees: forest.map((tr) => ({ f: tr.f, t: tr.t, l: tr.l, r: tr.r, p: tr.p.map((v) => v || 0) })) });
const final = trainForest(data);
fs.writeFileSync(path.join(OUT, `${NAME}-model.json`), pack(final, `random forest, ${TREES} trees, trained on ${data.length} ${NAME}s of real drawings`), "utf8");
for (const half of [0, 1]) {
  const forest = trainForest(data.filter((d) => hash(d.g) % 2 === half));
  fs.writeFileSync(path.join(OUT, `${NAME}-model-half${half}.json`), pack(forest, `half ${half}: for files whose group hash is ${1 - half} (mod 2)`), "utf8");
}
console.log(`model: ${(fs.statSync(path.join(OUT, `${NAME}-model.json`)).size / 1024).toFixed(0)} kB`);
