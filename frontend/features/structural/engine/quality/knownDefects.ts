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
  fixed("P-109", "design", "a281146", "Columns under transfer beams got their last check by the Egyptian code in every project", "that check ran outside the project's code", "codes/otherCodes.test.ts", "P-109: their last check is by the project's code, not the Egyptian one"),
  fixed("P-110", "design", "a281146", "Bars laid out and depths taken under a cover of 25 mm in Saudi and American projects (theirs is 40)", "the cover was written as a number, not read from the code in force", "codes/otherCodes.test.ts", "P-110: a beam 25 cm wide takes 5Φ16 in one row under a cover of 25 mm, and two rows under the 40 mm of ACI 318"),
  fixed("P-111", "design", "a281146", "The dead load alone (1.4 D) was not looked at for slabs, beams, columns and tie beams in Saudi and American projects", "their loads were added up with the factors of 1.2 D + 1.6 L only", "codes/otherCodes.test.ts", "P-111: a slab, by hand: 1.4 D governs with a live load of 0.5, 1.2 D + 1.6 L with 2"),
  fixed("P-112", "codes/trace", "a281146", "Calculations of other codes' projects recorded under the Egyptian code's name, with no word that its method was used", "a rule with no counterpart in the project's code fell back on the Egyptian one", "codes/otherCodes.test.ts", "P-112: no calculation of a Saudi, American or British project is recorded under the Egyptian code's name"),
  fixed("P-122", "quality", "a281146", "A right raft of a Saudi or American project reported as given too much load", "its own weight, a tenth of the columns' load, was compared with the columns' load alone", "codes/otherCodes.test.ts", "P-122: a raft's own weight is not counted against the columns: a right one passes in every code, a short one fails"),
  fixed("P-121", "codes", "670fc24", "Column slenderness and ties, columns with earthquake, deflection, stairs, balconies, basement walls and uplift of Saudi and American projects were by the Egyptian method", "their own rules were not written", "codes/saudiCode.test.ts", "P-121: SBC and ACI rules for deflection, basement and uplift; the British project still says the Egyptian method"),
  fixed("P-123", "codes", "670fc24", "Saudi projects were designed for 1.2 D + 1.6 L: loads some 12 % under their code's", "SBC 301 was taken to have the factors of ASCE 7; its Eq. 2-1 asks 1.4 D + 1.7 L where there is no special inspection", "codes/saudiCode.test.ts", "P-123: gravity is 1.4 D + 1.7 L — 1.2 D + 1.6 L is only for buildings under special inspection"),
  open("P-124", "codes", "Column slenderness and ties, columns with earthquake, long-term deflection, stairs, balconies, basement walls and uplift of British projects are by the Egyptian method", "the Eurocode's own rules are not written; said on the page, the sheets and in the report"),
  open("P-114", "layout", "Curved halls and wings in another direction get no slabs", "one grid of two directions at right angles"),
  open("P-115", "unread", "A sloped pipe or arrow can be read as a wall", "two parallel lines a wall's thickness apart are enough"),
  open("P-116", "planCheck", "A sheet of details can be designed as a floor plan", "walls and doors enough pass for a plan"),
  fixed("P-125", "pdfReader", "d429843", "A PDF plotted from CAD was read as one heap of lines, all on one layer", "the layers written in the file were not looked at", "pdfPlans.test.ts", "P-125: every line keeps the CAD layer it was plotted from; a layer that is off is not read, nor a path that only clips"),
  fixed("P-126", "walls", "d429843", "A dimension line beside a wall was paired with its face, and the wall itself was lost", "two parallel lines a wall's thickness apart were enough", "pdfPlans.test.ts", "P-126: one beside a wall does not make a second, thicker wall with its face"),
  fixed("P-127", "walls", "d429843", "Walls drawn on a layer with a general name, such as 0, were read mixed with everything else", "only a layer's name could make it the walls' layer", "pdfPlans.test.ts", "P-127: walls on a layer nobody would call walls are read from it alone when it holds nearly all the double lines"),
  fixed("P-128", "pdfReader", "d429843", "A sheet printed to fit the paper was taken as 1:100, its spans up to 16 % too long", "the scale was guessed from the doors, and called sure", "pdfPlans.test.ts", "P-128: is found from the lengths of the dimension lines and the walls' thickness, to a millimetre or two in ten metres"),
  fixed("P-129", "sheets", "d429843", "A building's overall dimension was shown as a sheet of its own", "its digits, plotted as strokes, gave it lines enough for a sheet", "pdfPlans.test.ts", "P-129: the building's overall dimension beside it, its digits drawn as strokes, is no sheet of its own"),
  fixed("P-130", "stairs", "3626352", "The steps of a building's entrance were designed as a second stair and repeated on every floor", "eight steps in a row were enough for a stair; whether they climb the storey was not asked", "logicalFloors.test.ts", "P-130: eight steps at the entrance, beside a stair that climbs the storey, are no second stair repeated on every floor"),
  fixed("P-131", "buildingFloors", "3626352", "The ground floor's plan was repeated on the floors above although the first floor's plan was given", "slabs left over went to the plan the columns start from, whatever floor it is", "logicalFloors.test.ts", "P-131: with the columns started from the ground floor, the floors above repeat the upper floor's plan, not the ground's"),
  fixed("P-132", "cantilevers", "3626352", "Where an upper floor stands out past the ground floor's facade, its strip and its balconies were cut away", "the building's axes are the lower floor's, and nothing beyond the last one was kept", "logicalFloors.test.ts", "P-132: the metre past the façade's axis is a slab carried from its beam, with the wall on its tip"),
  fixed("P-133", "solids", "3626352", "Balconies were designed and on the sheets, but never drawn in the 3-D view", "the view had no solid for them", "logicalFloors.test.ts", "P-133: a balcony is seen in 3-D on the floors that have it, and what stands out is under the roof too"),
  fixed("P-134", "quality", "3626352", "A right design was stopped for slabs and beams missing from the bar schedule, when no slab has the start plan", "the check asked for the start plan's elements, built or not, and never for the other floors' and the roof's", "logicalFloors.test.ts", "P-134: the schedule is held against what is built, floor by floor — and a floor missing from it is caught"),
];
