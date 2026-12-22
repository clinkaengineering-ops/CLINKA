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
2. `node train-layers.cjs layers.jsonl <out-dir>` trains the forest (60 trees,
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
