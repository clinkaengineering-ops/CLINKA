# Non-regression protocol

Mandatory for every change to CLINKA, by anyone, person or AI. An improvement stays an improvement in every later version.

## Before the change

1. Read `frontend/features/structural/engine/quality/knownDefects.ts` for the modules you will touch: do not repeat an old mistake.
2. List what depends on the code: who imports it, the data it shares, the 2-D plan, the 3-D view, the calculations, the sheets, the exports, **and projects already saved with an engineer's edits**. If you cannot tell, find out first.
3. Run the tests of those parts and note what fails already.
4. Work on a branch. Make the smallest change that removes the cause.

## The change

- Fix the cause, for every project; never for one drawing. Do not hide an element, loosen a check, or skip a test.
- A structural decision (a column's or beam's place, a support, a section, reinforcement, a load, an assumption) is never changed silently: it is said on the page, and the engineer can undo it. A project already edited keeps what its edits were made on.
- A defect gets a number `P-###`, a test that fails without the fix, and a line in `knownDefects.ts`: fault, cause, commit, test. The commit gives the date, the version and the files. A defect whose cause is not known stays `open`.

## After the change

| Protection | Where | Run (in `frontend/`) |
|---|---|---|
| Every defect ever fixed | `knownDefects.ts`, held to its tests by `quality.test.ts` | `npm run test:structural` |
| Accepted results: plans, sections, forces, steel, four codes, saved edits | `quality/baseline.json` | same |
| Nothing taken away: tests, checks, defects, results | `scripts/regression-guard.mjs` | `npm run guard` |
| The page itself: open, design, edit, undo, reload | `tests/structural/` | `npm run test:e2e:structural` |
| The rest of the platform | all other tests | `npm run test:coverage` |

A number in the baseline changed? If you did not mean it, it is a regression: stop, find the first change that caused it, and take that change back. If you meant it, run with `UPDATE_BASELINE=1` and add to `regression-approvals.json`:

```json
{ "date": "YYYY-MM-DD", "kind": "baseline-changed", "what": "villa EG", "reason": "why the new value is right", "approvedBy": "who said yes" }
```

The same file approves a test, check or defect that has to go (`test-removed`, `test-switched-off`, `check-removed`, `defect-dropped`). Only the owner approves.

## The real drawings (on the owner's PC)

The tests above run on buildings drawn in code: the engineer's drawings are never in this repository. A change that passes them all can still change what the platform does with hundreds of real drawings (P-322 changed the concrete of 136 of 200, and no test saw it). So every change to the engine is also walked over the real drawings, before a merge is asked for:

```
node scripts/corpus/corpus.mjs run     --root "<drawings>" --out "<corpus folder>" --split val,regression --name after-<what> --move
node scripts/corpus/corpus.mjs compare --out "<corpus folder>" --name after-<what>
```

- **A regression** (a status that fell, a check that now fails, a software failure) stops the merge until it is explained or repaired.
- **A change** in what was read or designed is shown to the owner; the kept results move only with his approval: `accept --by "<his words>"`, written to `accepted.log`.
- A drawing a defect was confirmed on becomes a permanent regression case: `regress --id F… --defect P-…`.
- The split of a drawing (develop · validate · blind) is told by its own bytes and never changes. **The blind set is not opened while repairing**: it is walked only to judge readiness (`--split blind --blind`), and reported in totals.
- Every walk kept in `runs/` is shown side by side by `node scripts/corpus/corpus.mjs dashboard --out "<corpus folder>"`: it walks nothing and writes `dashboard.html` (one file, in Arabic) there. Separate measurements, never one overall figure: each status counted on its own, how many drawings change when moved (walls, columns, beams, slabs), the latest walk against the kept results, failures split into software / asked of the engineer / not supported, the permanent regression cases, and how many drawings have confirmed ground truth. Walks of different sets of drawings are never put in one trend; a blind drawing is counted, never listed.
- The kept results say what the platform did, not that it is right: they stop a change going unseen. Whether a design is right is told by ground truth an engineer confirmed (`truth` in the register), never assumed.

## Merging

GitHub runs all of the above on every push to a `feat/` branch and on every pull request. Merge into `master` only when it is green **and** the owner has said yes to that merge. To go back: `git revert` the change; nothing is deleted from history.

## The report of each change

What was asked · cause · files · what could be affected · tests before and after · results that changed · what was not verified · status: **VERIFIED**, **VERIFIED WITH LIMITATIONS**, **NEEDS REVIEW**, **FAILED** or **ROLLED BACK**. Passing tests are evidence about the software, not a certificate that a building is safe.
