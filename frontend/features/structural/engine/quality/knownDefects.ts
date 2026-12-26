// Faults of the platform itself that were confirmed on real projects: what caused each, where it was put right, and the
// test that fails if it comes back. knownDefects.test.ts holds this list to the tests: a line whose test was renamed or
// deleted fails there. Those still open have no test, and say so.
export interface KnownDefect {
  id: string;
  module: string;
  fault: string;
  cause: string;
  status: "fixed" | "open";
  /** the commit that put it right */
  commit?: string;
  test?: { file: string; title: string };
}

const fixed = (id: string, module: string, commit: string, fault: string, cause: string, file: string, title: string): KnownDefect => ({ id, module, commit, fault, cause, status: "fixed", test: { file, title } });
const open = (id: string, module: string, fault: string, cause: string): KnownDefect => ({ id, module, fault, cause, status: "open" });

export const KNOWN_DEFECTS: KnownDefect[] = [
  fixed("P-001", "dxfParser", "8600e25", "Arcs of a mirrored block drawn on the wrong side", "the block's mirroring was not applied to its arcs", "dxfReader.test.ts", "a mirrored block's arc is on its mirrored side"),
  fixed("P-002", "slabEdges", "cff0b2b", "A sloped wall with a window did not cut the slab", "its pieces were read as separate walls, each too short to be an edge", "slabEdges.test.ts", "a wall broken by a window is one wall: the slab is cut along it"),
  fixed("P-003", "slabEdges", "f59ce41", "Grid beams left standing beyond a sloped edge", "the beams were made before the slab was cut", "slabEdges.test.ts", "the two beams on the cut corner's outer sides go; the others stay"),
  fixed("P-004", "floorEdits", "3527853", "Deleting one column removed another", "an edit was keyed by a grid index that moved when an axis was added", "editIndex.test.ts", "every column deleted by its index on the plan is the one that goes"),
  fixed("P-005", "floorEdits", "cdf1513", "A beam deleted on the plan stayed in the 3-D view", "floors with a plan of their own did not take the building's edits", "floorEdits.test.ts", "a beam deleted on every floor is on none"),
  fixed("P-006", "freeSlabs", "77b7630", "A hair-wide strip between a drawn slab and its beam", "a corner a few mm off an axis was left there", "freeSlabs.test.ts", "is the same clean triangle: its corners are taken onto the axes"),
  fixed("P-007", "columnPM", "13e8ce5", "Hall columns designed for one storey's height", "a gallery's level was taken to hold columns it does not touch", "gallery.test.ts", "their unbraced height is the two storeys together"),
  fixed("P-008", "lateral", "2d29465", "A minaret clear of the slabs taken for an earthquake wall", "any closed shaft was given a share of the base shear", "finalAuditFixes.test.ts", "a tower clear of every slab takes no earthquake"),
  fixed("P-009", "specialElements", "2d29465", "A dome lost once its ring was not a wall", "domes were looked for among the walls only", "finalAuditFixes.test.ts", "leaves the walls and is still found as a dome"),
  fixed("P-010", "footings", "a6c5b93", "Footings not checked under the earthquake's moment", "only the axial load was given to them", "finalAuditStage2.test.ts", "every isolated footing given passes with the earthquake, or is named"),
  fixed("P-011", "buildingModel", "8a3b582", "A planted column's load did not reach the ground", "the analysis stood it on nothing", "transferPath.test.ts", "the model has no column under the beam"),
  fixed("P-012", "footings", "405c5bd", "Raft steel wrong by a rule of thumb", "one coefficient on the largest span, for every strip", "raftSprings.test.ts", "OpenSees: a regular raft of 5 × 4.6 m bays"),
  fixed("P-013", "buildingModel", "edf9ece", "One loose beam stopped the whole 3-D analysis", "the model could not be solved with a mechanism in it", "buildingModel.test.ts", "a beam resting on nothing is left out of the 3-D model, and the rest is analysed"),
  fixed("P-101", "layout", "4956597", "The automatic layout left beam ends with nothing under them", "beams followed walls to where the wall stopped, and floor corners without a column were left", "beamEnds.test.ts", "a beam under a wall that stops inside the floor is run on to the next beam"),
  open("P-102", "buildingModel", "Live load is on every span at once in the 3-D analysis", "no pattern loading"),
  open("P-103", "frame3d", "Deep beams come out a little too stiff", "shear deformation is not in the 3-D frame"),
  open("P-104", "footings", "Combined footings take the resultant at their centre", "eccentricity along the footing is not solved"),
  open("P-105", "drawings", "Transfer beams have no detail on the sheets", "designed as preliminary only"),
  open("P-106", "buildingModel", "Shear walls are not in the 3-D frame", "their share is worked out apart"),
  open("P-107", "floorDesign", "A corner of an upper floor with its own plan can hang where the building has no column below", "a column there must start at the foundations: the engineer decides"),
  fixed("P-108", "slopedBeams", "f36beb6", "A beam under a sloped wall could end on nothing", "it stopped where its wall stops; its supports were looked for only among what was already there", "slopedEnds.test.ts", "run on along the wall's own line to the next beam"),
  fixed("P-113", "quality", "f36beb6", "A design with a large part of its floor under no slab was not stopped", "the geometry check only asks for a look, since the walls may be a fence's", "quality/quality.test.ts", "P-113: a large part of the floor under no slab stops the geometry gate until the engineer says it is meant"),
  open("P-120", "slopedEnds", "Two sloped walls that meet, or one at the slab's edge, still leave a beam end on nothing", "no support in reach along the wall's line: a column is the engineer's to add"),
  open("P-109", "design", "Columns under transfer beams get their last check by the Egyptian code in every project", "that check runs outside the project's code"),
  open("P-114", "layout", "Curved halls and wings in another direction get no slabs", "one grid of two directions at right angles"),
  open("P-115", "unread", "A sloped pipe or arrow can be read as a wall", "two parallel lines a wall's thickness apart are enough"),
  open("P-116", "planCheck", "A sheet of details can be designed as a floor plan", "walls and doors enough pass for a plan"),
];
