// Where a drawing's failure comes from: one of thirteen stages, the first that can have made it.
//
// A walk of a real drawing ends in a status and, where it did not pass, in the stage it stopped at or the checks that
// failed. Counted one drawing at a time that says little; grouped by where the fault was made, the same cause shows
// across many projects and is repaired once, for all of them.

export const CATEGORIES = [
  "file-ingestion",
  "cad-parsing",
  "geometry-extraction",
  "visual-recognition",
  "semantic-interpretation",
  "engineering-reasoning",
  "model-generation",
  "connectivity",
  "sync-2d-3d",
  "analysis",
  "design",
  "export",
  "user-workflow",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** software failed (a crash, a hang, nothing produced) · the engineer is asked · the drawing is not something the platform designs from */
export type Nature = "software" | "engineering" | "not-supported";

export interface WalkOutcome {
  status: string;
  stage: string;
  why?: string;
  /** the ids of the platform's own checks that failed, comma separated */
  fail?: string;
}

/** the category of one failing check, by its id */
export function checkCategory(id: string): Category {
  if (/^issue-(beamEnd|noPath|colNoBeam|modelMissing|beamNoSlab)/.test(id) || id === "val-beams-statics") return "connectivity";
  if (/^issue-(model|solid|view|sheet)/.test(id) || id === "val-model-3d" || /^dr-/.test(id)) return "sync-2d-3d";
  if (id === "geo-units-scale" || /^geo-/.test(id)) return "geometry-extraction";
  if (id === "floor-covered" || id === "plan-fit" || /^issue-(beamTwice|colTwice|beamInVoid|col)/.test(id) || id === "val-slabs" || /slabs\.panel$/.test(id)) return "model-generation";
  if (/analysis\.|seismic\.|wind\.|stability|drift/.test(id) || /^an-/.test(id)) return "analysis";
  return "design"; // every other calc-*, val-* and ds-* check judges a member's design
}

/** Where the fault of a walk was made, and of what nature; null for a drawing that passed. */
export function classify(o: WalkOutcome): { category: Category; nature: Nature; all: Category[] } | null {
  if (o.status === "PASS") return null;
  const one = (category: Category, nature: Nature) => ({ category, nature, all: [category] });
  const why = o.why ?? "";
  if (o.stage === "convert") return one("file-ingestion", /over \d+ MB|too large/i.test(why) ? "not-supported" : "software");
  if (o.stage === "read") return one("cad-parsing", o.status === "BLOCKED" || /^(empty|xref|binary)/.test(why) ? "not-supported" : "software");
  if (o.stage === "hang" || o.stage === "crash") return one(/layout|grid/.test(why) ? "geometry-extraction" : "model-generation", "software");
  if (o.stage === "sheets") return one("visual-recognition", "software");
  if (o.stage === "plan") return one("semantic-interpretation", o.status === "UNSUPPORTED" ? "not-supported" : "software");
  if (o.stage === "layout") {
    if (/too many columns|too-large|several buildings/.test(why)) return one("semantic-interpretation", "engineering");
    return one("geometry-extraction", "software");
  }
  if (o.stage === "design") return one("design", "software");
  if (o.stage === "sheets-out" || o.stage === "export") return one("export", "software");
  if (o.stage === "checks") return one("engineering-reasoning", "software");
  if (o.stage === "model") return one("sync-2d-3d", "software");
  const ids = (o.fail ?? "").split(",").filter(Boolean);
  if (ids.length) {
    const all = [...new Set(ids.map(checkCategory))];
    // the earliest stage among them made the fault: what follows rests on it
    const first = CATEGORIES.find((c) => all.includes(c))!;
    return { category: first, nature: "engineering", all };
  }
  if (/size is in doubt/.test(why)) return one("geometry-extraction", "engineering");
  return one("design", "engineering");
}
