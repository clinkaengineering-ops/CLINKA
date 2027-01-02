// Shared types for the structural assistant engine. All lengths are in
// millimetres, forces in kN, moments in kN·m, stresses in N/mm² (MPa).
import type { Stair, StairDesign } from "./stairs";
import type { Cantilever, CantileverDesign } from "./cantilevers";

export interface Pt {
  x: number;
  y: number;
}

export interface Segment {
  a: Pt;
  b: Pt;
  layer: string;
  /** handle of the entity in the CAD file this line came from (absent in files without handles) */
  src?: string;
}

export interface Arc {
  c: Pt;
  r: number;
  /** degrees */
  start: number;
  end: number;
  layer: string;
  /** a side of a polyline (its bulge), not an arc of its own */
  side?: boolean;
}

export interface DrawingText {
  at: Pt;
  text: string;
  height: number;
  layer: string;
}

export interface ParsedDrawing {
  segments: Segment[];
  arcs: Arc[];
  texts: DrawingText[];
  layers: string[];
  /** how drawing units were converted to mm */
  unitScale: number;
  unitSource: "header" | "guessed" | "content";
  /**
   * The drawing is not drawn at the building's size (drawingScale.ts): real length ÷ drawn length, already in
   * `unitScale` and in every coordinate here. Absent: drawn at its size. `scaleFrom`: what gave it.
   */
  drawnScale?: number;
  scaleFrom?: "dimensions" | "header" | "engineer";
  /** the size cannot be trusted and nothing in the file settles it: a door leaf as read, mm, and the factor that would make the doors door-sized */
  scaleDoubt?: { door: number; factor?: number; /** the file it is of, where several were read together (multiFile.ts) */ file?: string };
  /** a door leaf as read, mm (three doors and more) */
  doorLeaf?: number;
  bounds: { min: Pt; max: Pt };
  /** the engineer named the wall layers (layerRoles.ts): walls are read from them only */
  wallLayersSet?: boolean;
  /** the plan was drawn at this angle (degrees) and has been turned onto the axes (level.ts) */
  leveledBy?: number;
  /** what the architect's own program does not show: the layers switched off or frozen, and how many entities are invisible or on a paper sheet. All of it is read */
  hidden?: { layers: string[]; entities: number };
  /** filled shapes (SOLID, TRACE, HATCH): architects often draw columns this way */
  fills?: Fill[];
  /** the lengths the architect wrote (DIMENSION): his own word on how far things are apart */
  dims?: Dimension[];
  /** doors, windows and columns the architect placed as named blocks (symbols.ts) */
  symbols?: PlanSymbol[];
  /** full circles the engineer said are no wall (readingReview.ts): a dome's, still to be found as one */
  ceilingRings?: Arc[];
}

/** A symbol the architect named: one copy of a block called a door, a window or a column, and the box its lines fill. */
export interface PlanSymbol {
  kind: "door" | "window" | "column";
  name: string;
  min: Pt;
  max: Pt;
}

/** A length dimension: from a to b, measured along `dir` (a unit vector). */
export interface Dimension {
  a: Pt;
  b: Pt;
  dir: Pt;
  /** the number the CAD program measured, in the drawing's own units (NaN when the file does not keep it) */
  shown: number;
  /** what the architect typed over it ("" or "<>": nothing, the measured number shows) */
  text: string;
  layer: string;
}

/** A filled shape: its corners (DXF SOLID / TRACE), or one outline of a HATCH. */
export interface Fill {
  pts: Pt[];
  layer: string;
}

/** A wall found from two parallel lines: centreline + thickness. */
export interface Wall {
  a: Pt;
  b: Pt;
  thickness: number;
  orientation: "H" | "V";
}

export interface DesignInputs {
  /** worked out by the design, never asked: whether beams hidden in the slab frame the columns, where the system's name does not say it (gravityMoments.ts) */
  flexible?: boolean;
  /** worked out by the design, never asked: the directions in which no walls hold the building (bracing.ts) */
  sway?: import("./bracing").Sway;
  buildingType: "villa" | "residential" | "office" | "hospital" | "factory" | "assembly";
  floors: number;
  floorHeight: number; // mm
  fcu: number; // MPa
  fy: number; // MPa
  liveLoad: number; // kN/m²
  floorCover: number; // kN/m² (finishes)
  wallUnitWeight: number; // kN/m³
  cover: number; // mm, clear cover to slab bars
  maxSpan: number; // mm, preferred max distance between columns
  minSpan: number; // mm
  /** false: the 3-D frame without the lifts' and stairs' concrete walls (for comparison only; they stand in it, wallFrame.ts) */
  wallsInFrame?: boolean;
  /** false: the columns take the earthquake by the simple method (storey shear × half the storey), as before P-215 */
  columnsFromModel?: boolean;
  soilBearing: number; // kN/m², allowable (net) soil pressure
  floorsPerGroup: number; // column sections change every N floors
  /** height of the lowest (ground) storey, mm — shops and entrances are often taller */
  groundHeight?: number;
  /**
   * every storey's height, bottom to top, mm (one for each of `floors`) — when the storeys differ by more than
   * the ground one; storeys.ts is where the engine reads heights from. Absent: groundHeight then floorHeight.
   */
  storeyHeights?: number[];
  /** people use the roof (2 kN/m²) or only for maintenance (1 kN/m²) */
  roofAccessible?: boolean;
  /** stair / lift room and water tanks on the roof */
  roofRoom?: import("./roofRoom").RoofRoomInputs;
  /** special elements the engineer added to the project (dome, minaret, steel truss), in the units of their inputs */
  special?: import("./special/link").SpecialInputs;
  /** the structure outside the building: its lowest storey stands open in a yard sunk behind the plot's boundary wall (siteWorks.ts) */
  site?: import("./siteWorks").SiteInputs;
  /**
   * A swimming pool on the roof of a building with no works round it. (With them it is `site.pool`: siteInputs.ts moves
   * it there and back.) It was designed with the site's works only, so a pool drawn on a roof was left out of every
   * other building (P-315).
   */
  pool?: import("./siteWorks").PoolInput;
  /** the plans' titles and written levels put the storeys two ways: which the engineer said is right (storeyMap.ts) */
  storeyOrder?: "levels" | "titles";
  /** a basement is drawn in the file, and the engineer answered whether the building has one: `basement` holds the answer (buildingConfirm.ts) */
  basementSaid?: boolean;
  /** a pool is drawn on the roof: left out by the engineer's word, or to be designed with this depth of water, mm */
  poolSaid?: "none" | { depth: number };
  /** a basement under the building */
  basement?: import("./basement").BasementInputs;
  /** slab system: solid slab on dropped beams, hollow-block ribbed (هوردي) with hidden beams, flat slab */
  system?: SlabSystem;
  /** where the soil pressure comes from */
  /** not an input: what the ribs of a panel must take by the finished building's own analysis, given back to the design (grillage.ts) */
  ribNeeds?: Record<string, RibNeed>;
  /** …and of the slabs that are not the design floor's: "O0" the first different floor, "roof", "ground". Panels of different floors have the same names, and are not the same panels (P-306) */
  ribNeedsOf?: Record<string, Record<string, RibNeed>>;
  /** what the analysis of the whole flat floor asked for (flatPlate.ts): the least thickness (mm), the strips' steel per panel (mm² a metre) and the share of its area's load each column takes */
  flatNeeds?: { t: number; strips: Record<string, { csTop: number; csBot: number; msTop: number; msBot: number }>; shares: Record<string, number> };
  /** not an input: what the balconies with no slab behind them ask of their beams and of the columns at their ends, given back to the design (balconyBeams.ts) */
  twistNeeds?: import("./balconyBeams").TwistNeeds;
  /** not an input: the moments of the columns that stand inside the façade's face, given back to the design (columnFace.ts) */
  faceNeeds?: import("./columnFace").FaceMoments;
  soilSource?: "report" | "sand" | "clay" | "fill" | "rock";
  /**
   * the foundation system: left to the platform (isolated footings, a raft when
   * they would cover half the building, piles when the raft's pressure is above
   * the allowable one), or the engineer's choice
   */
  foundation?: "auto" | "isolated" | "raft" | "piles";
  /**
   * ECP 201: which of its two response spectra the site takes — 2 within 40 km of the Mediterranean coast, 1 in the rest
   * of Egypt. Not given: the larger of the two at the building's period, as before the question was asked (safe side).
   */
  spectrum?: 1 | 2;
  /**
   * The engineer's own sizes for the foundations, mm: the raft's thickness, and a footing's length, width and thickness
   * by the column it carries. Used where they are MORE than the design needs, never less; the bars and every check are
   * worked out again for them (P-280: a foundation could not be changed at all).
   */
  foundationMin?: { raft?: number; footings?: Record<string, { L?: number; B?: number; h?: number }> };
  /** the pile from the soil report: diameter (mm) and safe working load (kN) — never assumed */
  pile?: import("./piles").PileInputs;
  /** Egyptian seismic zone (ECP 201): 1, 2, 3, 4, 5A, 5B */
  seismicZone?: 1 | 2 | 3 | 4 | "5A" | "5B";
  /** ECP 201 soil class A (rock) … D (loose / soft); from the soil type when missing */
  soilClass?: "A" | "B" | "C" | "D";
  /** basic wind speed, m/s (ECP 201 map; 33 m/s for most of Egypt) */
  windSpeed?: number;
  /** ECP 201 exposure zone: A open, B suburbs / small towns, C centres of large cities (assumed B when not given) */
  windTerrain?: "A" | "B" | "C";
  /**
   * Saudi / American profiles (SBC 301 / ASCE 7): mapped spectral accelerations
   * of the site, g (from the code maps — never guessed), and the site class
   */
  ss?: number;
  s1?: number;
  /**
   * design accelerations SDS, SD1 (g) typed from the hazard tool / site study of
   * the edition in force — they replace the site-coefficient tables (ASCE 7-16 and
   * 7-22 changed them)
   */
  sds?: number;
  sd1?: number;
  siteClass?: "A" | "B" | "C" | "D" | "E";
  /**
   * British profile (EN 1998-1): reference peak ground acceleration agR of the
   * site, g (from the authority's map — never guessed), and the ground type
   * A … E of Table 3.1. The wind speed is then vb,0 (10-min mean at 10 m).
   */
  agR?: number;
  groundType?: "A" | "B" | "C" | "D" | "E";
  /** hollow block height for hourdi slabs (mm): 150, 200, 250, 300 — auto when missing */
  blockHeight?: number;
  /** design code profile of the project (one consistent set of codes) — essential */
  profile?: "EG" | "US" | "SA" | "UK";
  /** codes used from outside the profile, each with a written reason */
  codeOverrides?: import("./codes/basis").CodeOverride[];
  /** the engineer chose the concrete and steel grades (they are never assumed) */
  materialsConfirmed?: boolean;
  /** the engineer gave the number of floors and their heights (a building type only suggests them) */
  floorsConfirmed?: boolean;
  /** the soil pressure was typed from a soil report */
  soilBearingFromReport?: boolean;
}

/**
 * The floor system the engineer picks: one for the whole floor, or "auto" —
 * the platform picks per panel (solid for small spans, hourdi for medium,
 * beam grids for halls). "hidden": a solid slab as deep as a hourdi with its
 * beams hidden in it.
 */
export type SlabSystem = "solid" | "hourdi" | "flat" | "hidden" | "auto";
/** The system of one slab panel (what "auto" chooses between). */
export type PanelSystem = "solid" | "hourdi" | "hidden";

export interface GridLine {
  id: string; // "A", "B", … for X lines and "1", "2", … for Y lines
  axis: "X" | "Y"; // X line = vertical line at x; Y line = horizontal line at y
  pos: number;
}

export interface Column {
  id: string;
  xi: number; // index into X grid lines
  yi: number; // index into Y grid lines
  at: Pt;
  /** column placed away from walls (needs architect review) */
  inRoom: boolean;
  /** the way its long side runs on the sheets (orientation.ts), for the 3-D model to stand it the same way; a drawn size says it itself */
  along?: "X" | "Y";
  /** the limits its section must not pass (columnFace.ts): the façade's outer face where the works round the building are designed, a window's jamb in any building */
  face?: import("./columnFace").ColumnFaces;
  /** set by the engineer */
  manual?: boolean;
  /** added by the platform where the architect's columns left too long a beam (needs agreement) */
  added?: boolean;
  /** a corner of the rooms on the roof with no column under it: it stands on the terrace slab's beam, for one storey (roofRooms.ts) */
  roofPost?: boolean;
  /** drawn by the architect: size along X (w) and Y (h), mm */
  arch?: { w: number; h: number; round?: boolean; /** drawn turned by this angle, degrees (archColumns.ts): w and h are then its own sides */ angle?: number };
  /** moved along its axis off the grid's corner, onto the sloped wall at the building's edge */
  onSloped?: boolean;
  /** drawn by the engineer anywhere on the plan (freeElements.ts): the key it was drawn with */
  freeUid?: string;
}

export interface Beam {
  id: string;
  a: Pt;
  b: Pt;
  axis: "X" | "Y"; // runs along X direction (horizontal) or Y (vertical)
  line: number; // grid line index it sits on
  from: number; // index along the perpendicular grid
  to: number;
  length: number;
  /** a wall sits on this beam */
  carriesWall: boolean;
  wallThickness: number;
  /** a wall on less than half of it: its weight as mm of thickness all along (beamWall.ts) */
  wallPart?: number;
  contStart: boolean;
  contEnd: boolean;
  /** a beam of the grid dividing a hall (no column under its crossings) */
  grid?: boolean;
  /** not along its axis: one of its columns was moved onto a sloped edge wall */
  skew?: boolean;
  /**
   * An end taken to the beam under a sloped wall (slabEdges.ts: fitBeamsToEdges). "rests": it lies on that beam, held
   * there. "holds": the sloped beam ends there with no column — this beam is a bracket carrying it at its tip.
   */
  onSloped?: { a?: "rests" | "holds"; b?: "rests" | "holds" };
  /**
   * An end at a corner of the floor with no column in it (beamEnds.ts). "holds": this beam runs a short way past its
   * column to the corner and carries, at its tip, the beam that "rests" there.
   */
  corner?: { a?: "rests" | "holds"; b?: "rests" | "holds" };
}

export interface SlabPanel {
  id: string;
  xi: number; // left X grid index
  yi: number; // bottom Y grid index
  xi2: number; // right X grid index
  yi2: number; // top Y grid index
  /** made of grid cells that do not fill its bounding rectangle */
  irregular?: boolean;
  min: Pt;
  max: Pt;
  /** neighbours exist on each side (continuity) */
  cont: { left: boolean; right: boolean; bottom: boolean; top: boolean };
  /** a wet room (bathroom, kitchen) from the architect's room names: solid slab, lowered */
  wet?: boolean;
  /** the wet room is only a part of this panel: the panel stays solid at the floor's level, and only the room drops (P-269) */
  wetPart?: boolean;
  /** weight of the brick walls standing inside the panel (not on its beams), kN */
  wallLoad?: number;
  /** its own system when the floor mixes systems */
  system?: PanelSystem;
  /** a bay of a beam grid dividing a hall */
  inGrid?: boolean;
  /**
   * The real slab, where it is not the rectangle min–max: an L-shaped panel, a panel a sloped or curved
   * edge cuts. Area in m²; `cutFactor` the share of its grid cells' area that is real slab (≤ 1);
   * `poly` its outline in drawing coordinates when one polygon holds it; `shape` that polygon's name.
   */
  area?: number;
  cutFactor?: number;
  poly?: Pt[];
  shape?: import("./polygon").ShapeName;
  /** per side of `poly` (side k runs from corner k to corner k + 1): does the slab run on past it into a neighbouring panel? */
  edgeCont?: boolean[];
  /**
   * per side of `poly`: nothing holds the slab along it (a side made by the engineer's cut with no beam and no wall
   * under it). A free edge takes no load and lets the slab deflect; the other sides are held as before.
   */
  edgeFree?: boolean[];
  /** wells and shafts inside the panel (not taking it up): holes of its plate analysis */
  wells?: { at: Pt; w: number; h: number }[];
}

export interface Layout {
  grid: { x: GridLine[]; y: GridLine[] };
  /** the places of the plan drawn as windows (windowShapes.ts): the columns are held clear of them, and checked against them (columnFace.ts, columnWindows.ts) */
  windows?: import("./columnFace").WindowBox[];
  /** inside[xi][yi]: is grid cell (xi, yi) part of the building */
  inside: boolean[][];
  columns: Column[];
  beams: Beam[];
  slabs: SlabPanel[];
  warnings: string[];
  /** elevator shafts / light wells: openings in the slab ("shaft": an elevator with core walls; "well": a light well or service opening) */
  openings?: { at: Pt; w: number; h: number; kind?: "shaft" | "well"; /** a lift read from its car alone (liftCar.ts) */ lift?: boolean; /** a lift known by its name, or by a box on the columns' layer, with no wall drawn (liftCore.ts) */ marked?: boolean; /** a small duct for pipes */ duct?: boolean; /** drawn by the engineer (freeElements.ts) */ uid?: string }[];
  /** the bent concrete walls of the lifts and stairs, as drawn (coreShapes.ts); absent on a plan read before they were */
  cores?: import("./coreShapes").CoreShape[];
  /** the cores are the engineer's word alone, on a plan whose bent walls were not read: its other floors are not read for them either */
  coresUnread?: boolean;
  /** a project edited while a lift's name was taken as proof of concrete walls: its floors are still read so */
  assumedShafts?: boolean;
  /** the architect's names of his axes, for the floors to carry too (axisNames.ts) */
  axisNames?: import("./axisNames").AxisNames;
  /** the columns were moved off the straight axes into the walls (planFit.ts) */
  settled?: import("./planFit").Settled;
  /** stairs found on the architect's plan */
  stairs?: Stair[];
  /** round stairs inside the building (a hole is left for each) and minarets found on the plan (specialElements.ts) */
  roundStairs?: import("./specialElements").RoundStair[];
  minarets?: import("./specialElements").Minaret[];
  /** domes drawn on the plan: found and said, never designed unasked */
  domes?: import("./specialElements").DomeMark[];
  /** cantilever slabs (balconies) beyond the outer beams */
  cantilevers?: Cantilever[];
  /** the lines the outside was poured round to tell the floor from the outside (outside.ts) — kept for the geometry check; absent when the walls were open */
  floorLines?: Segment[];
  /** how the drawing's unit was settled, and its factor to mm (for the geometry check) */
  drawingUnits?: { source: "header" | "guessed" | "content"; scale: number };
  /** floor area inside the walls within the grid's extent, m², measured on the raster of outside.ts — independent of the panels */
  insideArea?: number;
  /** grid cells a sloped or curved edge runs through: slab pieces outside the grid, and panels cut by the edge */
  edgeCells?: import("./slabEdges").EdgeCell[];
  /** steps up to an entrance or between two levels (stairs.ts): on the ground, not designed — shown and told */
  steps?: import("./stairs").Steps[];
  /** cells the drawn lines close that are no floor: an entrance's landing, a strip beyond the last wall (layout.ts) */
  guests?: import("./guestAxes").Guests;
  /** pocket balconies in a corner of the upper floors, and the columns on transfer beams that hold it (pocketCorner.ts) */
  pockets?: import("./pocketCorner").PocketCorner[];
  outsideStrips?: { min: Pt; max: Pt }[];
  /** stair drawings the platform could not read as stairs (stairs.ts): for the engineer to look at */
  unreadStairs?: import("./stairs").UnreadStair[];
  /**
   * The walls of the plan that run neither along X nor along Y (unread.ts), as the layout was proposed with them.
   * The design puts a beam under each run of them (slopedBeams.ts) — from here, so that the analysis model, the
   * 3-D view, the sheets and the quantities all hold the same beams.
   */
  slopedWalls?: { a: Pt; b: Pt; thickness: number; curved?: boolean }[];
  /** beams the engineer drew anywhere on the plan: designed with the beams under sloped walls */
  freeBeams?: import("./freeElements").FreeBeam[];
  /** slabs the engineer drew (freeSlabs.ts), and the grid cells they made floor that the walls did not */
  freeSlabs?: import("./freeSlabs").FreeSlab[];
  forcedCells?: [number, number][];
  /** the parts of those cells the drawn outlines do not cover, that were taken out again: no slab there */
  freeSlabVoids?: import("./types").Pt[][];
  /** the entrances' steps cut out of this slab (entrances.ts), their outlines */
  entranceWells?: import("./types").Pt[][];
  /** beams under sloped walls the engineer took out, by slopedKey (freeElements.ts): not designed, the wall stays on the slab */
  skipSloped?: string[];
  /** the pieces the engineer cut out of the slabs (slabCuts.ts): no slab there, and none is expected by the checks */
  slabCuts?: import("./slabCuts").SlabCut[];
  /** of those, the ones that were NOT made (they split a slab, lie inside one, touch none, or are not valid): by uid */
  slabCutsOff?: string[];
  /** halls divided by a beam grid ("auto" system): their rectangles and the grid's column / beam settings */
  halls?: { rects: { min: Pt; max: Pt }[]; columns: Record<string, boolean>; beams: Record<string, boolean> };
}

export interface BarSet {
  count: number;
  dia: number;
  label: string; // e.g. "5Φ10/m'" or "3Φ16"
  area: number; // mm² provided
}

export interface SlabDesign {
  id: string;
  la: number; // short span mm
  lb: number; // long span mm
  /** the real slab's area, m², where it is not la × lb (an L-shaped or a cut panel) */
  area?: number;
  /**
   * a panel that is not a rectangle, designed from its own plate analysis (slabPlate.ts): its shape, the design
   * moments (kN·m/m: bottom along X, bottom along Y, top over the continuous sides), the largest elastic
   * deflection of the uncracked slab (mm), the analysis' reactions ÷ load, and its size
   */
  plate?: { shape: string; mX: number; mY: number; mNeg: number; wElastic: number; equilibrium: number; triangles: number; continuityKnown: boolean; wells: number };
  type: "two-way" | "one-way";
  thickness: number;
  wu: number; // kN/m²
  /** bottom steel along short span / long span, top steel over supports */
  bottomShort: BarSet;
  bottomLong: BarSet;
  top: BarSet;
  ok: boolean;
  notes: string[];
  /** the design moments of a solid panel, kN·m/m: bottom along its short and its long side, top over its supports */
  moments?: { short: number; long: number; top: number };
  /** how this panel is built */
  kind?: "solid" | "ribbed" | "flat";
  /** hourdi: ribs */
  rib?: {
    dir: "X" | "Y" | "both";
    bars: string;
    blockH: number;
    spacing: number;
    width: number;
    /** extra top bars over the continuous supports (the bent bar is already there) */
    top?: string;
    topBar?: BarSet;
    /** cross ribs across a one-way span (ECP 203-2025 §6-2-2-2): 0, 1 at mid-span or 3 */
    cross?: number;
    /** solid zone (no blocks) from each supporting beam, mm: 300 at least, wider where the rib web cannot take the shear or the hogging moment */
    solidStrip?: number;
    /** the part of the panel outside its beams that is solid (0–1): its weight and its concrete (hourdi.ts) */
    solidShare?: number;
    /** what each side asks of that zone, mm: wide where ribs end on the beam and are short there, 300 along a beam they run beside (hourdi.ts solidFrom) */
    zones?: Record<"left" | "right" | "bottom" | "top", number>;
    /** a wider solid zone at one side, mm from the beam's axis: behind a balcony */
    solidSides?: Partial<Record<"left" | "right" | "bottom" | "top", number>>;
    /** ribs added across the panel's own behind a balcony, where they stand along the ribs' direction, mm */
    crossAt?: number[];
    /** the solid parts round the columns that stand inside the panel, away from its beams (P-307) */
    heads?: import("./hourdi").RibHead[];
  };
  /** flat slab: the walls standing on it, spread over the floor in its load, kN/m² (not factored) */
  walls?: number;
  /** flat slab: column strip / middle strip steel per metre */
  strips?: { csTop: BarSet; csBot: BarSet; msTop: BarSet; msBot: BarSet };
}

/** what the ribs of a panel must take: moments (kN·m per rib), and how far from the beams' axes the floor must be solid for their shear (mm), the most of its sides and each of them */
export interface RibNeed {
  pos: number;
  neg: number;
  strip: number;
  sides?: Partial<Record<"left" | "right" | "bottom" | "top", number>>;
  /** the solid parts asked for round the columns inside the panel */
  heads?: import("./hourdi").RibHead[];
}

export interface BeamDesign {
  /** no slab on either side of it: its whole depth is its own weight (beamSelf.ts) */
  bare?: boolean;
  /** what a square metre of the beam's width weighs over the slab counted there, kN/m²: solid concrete in place of a hollow or a thinner slab (hourdi.ts) */
  fill?: number;
  id: string;
  type: string; // B1, B2 … after grouping
  b: number;
  h: number;
  length: number;
  wu: number; // kN/m
  /** the live-load part of wu (ultimate), kN/m — for pattern loading */
  wl?: number;
  /** where the moments come from: frame analysis or code coefficients */
  analysis?: "frame" | "coefficients";
  mPos: number;
  mNeg: number;
  vu: number;
  bottom: BarSet;
  top: BarSet;
  stirrups: string;
  /** the stirrups of the middle half of the span, where they are fewer than `stirrups` (those of the two end quarters): stirrupZones.ts */
  stirrupsMid?: string;
  /** with `stirrupsMid`: the shear the middle half of this beam was designed for, kN — 0.8 of its largest, and never less than the earthquake's or the wind's */
  vMid?: number;
  ok: boolean;
  notes: string[];
  /** hidden in the slab depth (hourdi) instead of dropped */
  hidden?: boolean;
  /** side bars asked for by the design (torsion); left out: those of a deep beam (beamDetailing.ts) */
  side?: Pick<BarSet, "count" | "dia" | "label">;
  /** a balcony twists it: the torque it was designed for with its shear, and the bars given for it over those of bending, mm² */
  twist?: { t: number; v: number; along: number };
  /** long-term deflection under service loads, mm, against L/250 */
  deflection?: { total: number; allowed: number; ok: boolean };
  /** no section tried carries it: the last one tried, what it had to carry, and what stopped it */
  failed?: { by: "bending" | "shear"; b: number; h: number; mu: number; vu: number };
}

export interface ColumnDesign {
  id: string;
  type: string; // C1, C2 …
  b: number;
  t: number;
  pu: number; // kN (total, all floors)
  /**
   * the ultimate axial load that reaches the foundation, kN: the loads the
   * column carries, WITHOUT the 10 % the column's own design adds for
   * eccentricity (that allowance is for the column section, not a load), and
   * not less than the 3-D analysis found. Footings, rafts and piles use it.
   */
  axial?: number;
  /** what the earthquake's overturning adds to (or takes off) the axial load at its foot, kN — from the 3-D analysis, a building held by frames */
  quakeN?: number;
  /** the same with its sign (+: pressed), for the earthquake along X and along Y: the force's own, and its accidental twist's (either way), kN */
  quakeSigned?: { x: [number, number]; y: [number, number] };
  /** it carries a transfer beam: the axial load and the moments the beam's end gives it (ultimate gravity, kN and kN·m), in the storeys up to `upTo` */
  transferM?: { n: number; strong: number; weak: number; upTo: number };
  tribArea: number; // m² per floor
  /** its section does not get smaller going up: the storeys above would sway too much (modelDrift.ts) */
  full?: boolean;
  bars: BarSet;
  ties: string;
  ok: boolean;
  notes: string[];
  /** a column that passes a floor unheld (a hall open to the floor below): the height it is unbraced over, mm */
  unbraced?: number;
  /** load of one floor on this column (slab + beams + walls, ultimate, without the column), kN */
  perFloor?: number;
  /**
   * Gravity moments from unbalanced spans (edge / corner columns): mX, mY the
   * column moments of the typical storey from the frames along X and Y, dX, dY the design moments at the
   * lowest storey (storey share + slenderness), kN·m. The top storey (whole
   * roof moment) is checked in the floor-by-floor schedule.
   */
  gravity?: {
    mX: number;
    mY: number;
    /** column moments of the top storey (column below the roof only), kN·m */
    mXTop: number;
    mYTop: number;
    /** frame analysis or code coefficients */
    source: "frame" | "coefficients";
    dX: number;
    dY: number;
    position: "interior" | "edge" | "corner";
    slender: boolean;
    xIsLong: boolean;
  };
}

/** One floor that differs from the design floor, designed from its own plan. */
export interface OtherFloorDesign {
  title: string;
  /** how many floor slabs of the building have this plan; 0: no floor slab — the plan the roof is built on, over a floor smaller than its own slab */
  count: number;
  /** this floor sits below the design floor in the building (else above it) */
  below?: boolean;
  /** the slabs of the building it is, when they are said one by one (floorEdits.ts) */
  levels?: number[];
  slabThickness: number;
  thinSlabThickness?: number;
  system?: SlabSystem;
  slabs: SlabDesign[];
  beams: BeamDesign[];
  quantities: FloorQuantities;
  /** total ultimate load of this floor reaching the columns, kN */
  floorLoad: number;
  /** punching at its columns, with the drop panels (punching.ts); flat slabs only */
  punching?: import("./punching").PunchingCheck[];
  /** its load on each column of the building (by the design floor's column id), kN */
  columnLoads: Record<string, number>;
  /** columns of the building this floor does not reach (a set-back) */
  ended: string[];
  /** the part of its slab that roofs rooms of the floor below this floor does not cover, m² */
  terrace?: number;
  /** this floor's own layout (on the building's axes and columns): for its sheets, bar schedule and model */
  layout: Layout;
  /** this floor's column id → the building's column id */
  ids: Record<string, string>;
  /** this floor's own beams under its own sloped walls (slopedBeams.ts) */
  slopedBeams?: import("./slopedBeams").SlopedBeamDesign[];
  /** this floor's own balconies */
  cantilevers?: CantileverDesign[];
  /** the brick walls standing on its beams: thickness and length, mm (for the independent check) */
  beamWalls: { t: number; len: number }[];
  warnings: string[];
}

/** One floor's concrete, m³, and steel, t, as it was designed for gravity; `columns`, `webs`: the part of the concrete in its columns and in its beams below the slab */
export interface FloorQuantities { concrete: number; steel: number; columns?: number; webs?: number }

export interface DesignResult {
  /** whether beams hidden in the slab frame the columns, where the system's name says otherwise (gravityMoments.ts) */
  flexible?: boolean;
  /** the directions in which no walls hold the building, and what that adds to its columns (bracing.ts) */
  sway?: import("./bracing").Sway;
  /** the moments of the columns whose centre stands off the beams' axis, inside the façade's face (columnFace.ts), kN·m */
  faceMoments?: import("./columnFace").FaceMoments;
  /** beams under sloped walls, designed apart from the grid (the design floor) */
  slopedBeams?: import("./slopedBeams").SlopedBeamDesign[];
  slabThickness: number; // uniform thickness used for the floor (a mixed floor: its deep zone)
  /** a mixed floor: the thin (solid, dropped-beam) zone's thickness */
  thinSlabThickness?: number;
  slabs: SlabDesign[];
  beams: BeamDesign[];
  columns: ColumnDesign[];
  quantities: FloorQuantities; // one typical floor
  warnings: string[];
  system?: SlabSystem;
  /** stair waist slabs */
  stairs?: StairDesign[];
  /** cantilever slabs (balconies) */
  cantilevers?: CantileverDesign[];
  /** the roof slab and its beams (lighter loads, no partitions, parapet) */
  roof?: {
    slabThickness: number;
    slabs: SlabDesign[];
    beams: BeamDesign[];
    quantities: { concrete: number; steel: number };
    thinSlabThickness?: number;
    /**
     * The plan it is built on, when that is not the design floor's: a roof over a set-back floor has that floor's
     * plan (`floor`: its index in otherFloors; `ids`: its column ids → the building's).
     */
    layout?: Layout;
    ids?: Record<string, string>;
    floor?: number;
    /** total ultimate load of the roof floor reaching the columns, kN (for the checks) */
    floorLoad: number;
    /** punching at its columns, with the drop panels (punching.ts); flat slabs only */
    punching?: import("./punching").PunchingCheck[];
    /** the roof's load on each column, kN */
    columnLoads: Record<string, number>;
  };
  /**
   * Floors that differ from the design floor (a tower's shops, a set-back…): each
   * designed from its own plan on the same columns, and counted `count` times
   * among the floor slabs instead of the design floor.
   */
  otherFloors?: OtherFloorDesign[];
  /** the basement: the ground floor slab over it and its retaining walls */
  basement?: {
    slabThickness: number;
    slabs: SlabDesign[];
    beams: BeamDesign[];
    /**
     * The ground floor's own plan, which this slab is made from where the columns start from another floor's (P-317):
     * its layout on the building's columns, its column ids → the building's, its title, and its place in `otherFloors`
     * (an entry no floor slab has, as the roof's own plan is). Absent: the plan the columns start from.
     */
    layout?: Layout;
    ids?: Record<string, string>;
    plan?: string;
    floor?: number;
    floorLoad: number;
    columnLoads: Record<string, number>;
    /** punching at its columns, with the drop panels (punching.ts); flat slabs only */
    punching?: import("./punching").PunchingCheck[];
    wall: import("./basement").RetainingWallDesign;
    /** high water table only: floating check and the floor slab under the water */
    uplift?: import("./basement").UpliftCheck;
  };
  /** what the whole building weighs on its foundations at one time, and where (standingWeight.ts); absent: no 3-D analysis */
  weight?: import("./standingWeight").StandingWeight;
  /** stair room and tanks on the roof, and the core columns carrying them */
  roofRoom?: import("./roofRoom").RoofRoomLoads;
  /** the boundary wall, the ramp, the entrances' slabs, the roof's pool (siteWorks.ts) */
  site?: import("./siteWorks").SiteDesign;
  /** stairs the other floors' plans show and the design floor's does not, on how many storeys each (with `site` only, as yet) */
  floorStairs?: { stair: Stair; design: import("./stairs").StairDesign; count: number }[];
  /** the special elements designed with the building and the columns they load */
  special?: import("./special/link").SpecialResult;
  /** gravity frame analysis: plane frames and solves (absent: code coefficients) */
  analysis?: { frames: number; solves: number };
  /** flat slab punching checks per column */
  punching?: import("./punching").PunchingCheck[];
  /** earthquake + wind (ECP 201) and core shear walls */
  lateral?: import("./lateral").LateralResult;
  /** every calculation step with the code rule it comes from */
  records?: import("./codes/types").CalcRecord[];
  /** the whole building analysed in 3-D (as ETABS / SAP2000) against the design */
  model3d?: import("./buildingModel").Model3dCheck;
  /** independent checks of the result (load balance, capacities, ranges) */
  validation?: import("./validation").ValidationResult;
  /** the transfer beam under each planted column: a preliminary size by statics (transferBeams.ts) */
  transfers?: import("./transferBeams").TransferBeamDesign[];
  /** the model's geometry, checked before the analysis (geometryCheck.ts); a failure keeps the model out of the 3-D analysis */
  geometry?: import("./geometryCheck").GeometryReport;
}
