# The structural assistant's own reading model

`frontend/features/structural/engine/models/layerModel.json` is a random forest
that says what a drawing layer holds (walls, columns, axes, doors and windows,
stairs, furniture, dimensions and text, hatch, reinforcement) from what is drawn
on it. It runs in the browser: no drawing leaves the engineer's computer and it
costs nothing to run. It reads the layers whose **names say nothing** ("0", "2",
"ELE"), which hold most of the drawing in six of ten real files.

## How it was made

1. `frontend/features/structural/engine/mlLayersExtract.local.test.ts` (a local
   probe, not run in CI) turns every layer of every sheet of the owner's real
   drawings into 23 numbers (`layerFeatures.ts`) and writes them, with the role
   the layer's name states when it states one, to `layers.jsonl`.
   December 2026: 1,380 files, 4,482 sheets, 51,882 layers, 27,685 with a
   named role. The drawings themselves are not in the repository.
2. `node train-forest.cjs layers.jsonl <out-dir>` trains the forest (60 trees,
   depth 11), measures it on files it never saw (five folds; copies of one file
   always in the same fold), and writes `layer-model.json`, two half-models for
   the blind reading benchmark, and `layers-report.txt`.
3. `layer-model.json` is copied to
   `frontend/features/structural/engine/models/layerModel.json`.

Adding, removing or reordering a feature in `layerFeatures.ts` means doing all
three again: the model's input is that list, in that order.

## What it measured (`layers-report.txt`)

- right on 78 % of the named layers of files it never saw;
- when it gives walls half of its votes or more, 93 % of those layers truly are
  walls (the hand rules it replaces: 34 %);
- when it is at least 60 % sure of any role, it is right 94 % of the time.

The truth it learns from is the layer's name, which is noisy (a layer called
"WALL" that holds the sheet's frame counts against it).

## What it changed in the reading

With every layer name hidden, on 265 real floors, each read by a half-model
that never saw the file: 84 % of the floors read within 15 % of the walls read
from the named wall layer. The hand rules alone gave 60 %; before either, 15 %.
`walls.ts` (`wallReading.model`) holds the three thresholds that measurement
chose.

# The sheet model

`frontend/features/structural/engine/models/sheetModel.json` says what a sheet
with **no telling title** is: a floor plan, or not one (a structural sheet,
details, tables, a site plan).

- Made the same way: `mlSheetsExtract.local.test.ts` writes 31 numbers a sheet
  (`sheetFeatures.ts`; they include what the sheet's layers hold, read by the
  layer half-model that never saw the file) with what the title says
  (`roleFromTitle`), then
  `node train-forest.cjs sheets.jsonl <out-dir> sheet plan,elevation,section,other`.
- December 2026: 3,660 sheets of 545 files, 2,167 with a kind stated by the
  title: 1,145 plans, 1,013 others, 9 sections and **no elevations** — the
  offices' elevations carry no title the platform can read. So the model knows
  plans from non-plans; the rule "level marks and no door swings" still names
  elevations.
- On files it never saw (`sheets-report.txt`): right on 83 %; 95 % when it is
  at least 80 % sure.
- In the reading: sheets with their titles hidden, each file read by
  half-models that never saw it — 81 % classed as the title says, against 68 %
  by the rules of thumb.
- A level line's name taken for a title ("ROOFDECK LN.", "منسوب سطح الخرسانة")
  no longer makes a sheet a floor plan.

# The wall-line model

`frontend/features/structural/engine/models/lineModel.json` says, of every
straight line of a plan, whether it is the face of a wall — for the plan kept
on **one layer**, where the two models above have nothing to go by.

- `mlLinesExtract.local.test.ts` (PART / OF split the files) writes 37 numbers
  a line (`lineFeatures.ts`, none from a layer's name) for up to 160 lines on
  layers named walls and 160 on layers named anything else, from each plan
  sheet whose walls are read from a named layer; then
  `BAG=40000 TREES=40 DEPTH=10 MIN_LEAF=25 node train-forest.cjs lines.jsonl <out-dir> line wall,other`.
- December 2026: 448,324 lines of 1,580 sheets.
- On files it never saw (`lines-report.txt`): right about a line 78 % of the
  time; of the lines it gives 70 % or more, 91 % are wall faces.
- In the reading (`probeBlind` with `ONE=1 LMODE=model`): plans with every
  layer merged into one, each read by a half-model that never saw it — 36 % of
  the floors within 15 % of the walls on the named layer, median 1.16 times.
  Without the model: 3 %, 2.5 times.
- It is a line-by-line judge and is wrong about one line in five: `walls.ts`
  (`wallReading.line`) uses it only where layers cannot tell, reads a clean
  drawing whole, and does not hear it when it cuts too deep. What was tried and
  did not help is noted there.
