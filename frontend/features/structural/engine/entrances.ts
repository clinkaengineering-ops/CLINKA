// The steps of an entrance, taken out of the slab they climb to. The entrance's own slab comes in at +0.15 over the yard
// and its steps go up from there to the floor behind; the floor was designed whole over them, with its edge beam across
// the door (P-261). Here the steps' piece is cut out of the lowest slab, a beam is put along the line where they arrive,
// and the edge beam over them goes: the entrance's dropped beam (siteWorks.ts) stands between the same two columns.
//
// Only where the entrance takes the whole bay between its two columns. Where it is narrower than the bay (a door in a
// longer façade) the edge beam still carries the slab beside it: nothing is cut, and that is said, for the engineer.
import type { FreeBeam } from "./freeElements";
import { applySlabCuts, type SlabCut } from "./slabCuts";
import { SITE, entranceColumns, entranceSteps, type SiteInputs } from "./siteWorks";
import type { Layout, Pt } from "./types";

export const ENTRANCE_KEY = "entrance:";
/** what of the bay the entrance may leave beside it, mm: the columns themselves and a wall's thickness */
const BESIDE = 700;

/** Does a beam run along the side of an entrance's well? Its slab is there on one side only: it cannot be a band hidden in it. */
export function besideEntrance(layout: Pick<Layout, "entranceWells">, bm: { a: Pt; b: Pt }): boolean {
  const L = Math.hypot(bm.b.x - bm.a.x, bm.b.y - bm.a.y) || 1, u = { x: (bm.b.x - bm.a.x) / L, y: (bm.b.y - bm.a.y) / L };
  const off = (p: Pt) => Math.abs((p.x - bm.a.x) * u.y - (p.y - bm.a.y) * u.x), along = (p: Pt) => (p.x - bm.a.x) * u.x + (p.y - bm.a.y) * u.y;
  return (layout.entranceWells ?? []).some((w) => w.some((p, k) => { const q = w[(k + 1) % w.length]; return off(p) < 300 && off(q) < 300 && Math.min(L, Math.max(along(p), along(q))) - Math.max(0, Math.min(along(p), along(q))) > 300; }));
}

/** The lowest slab with its entrances open: cut, trimmed and without the beam that closed them. */
export function openEntrances(layout: Layout, site: SiteInputs | undefined): Layout {
  if (!site?.bridges?.length) return layout;
  const cuts: SlabCut[] = [], heads: FreeBeam[] = [], gone = new Set<string>();
  let narrow = 0;
  site.bridges.forEach((b, i) => {
    const { left, right } = entranceColumns(b, layout);
    if (!left || !right) return; // (said with the site's design)
    const bay = Math.hypot(right.at.x - left.at.x, right.at.y - left.at.y), width = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y);
    const over = layout.beams.filter((m) => [[m.a, m.b], [m.b, m.a]].some(([p, q]) => Math.hypot(p.x - left.at.x, p.y - left.at.y) < 60 && Math.hypot(q.x - right.at.x, q.y - right.at.y) < 60));
    if (width < bay - BESIDE || !over.length) { narrow++; return; }
    const v = { x: (right.at.x - left.at.x) / bay, y: (right.at.y - left.at.y) / bay }, mid = { x: (b.a.x + b.b.x) / 2, y: (b.a.y + b.b.y) / 2 };
    const s = (left.at.x - mid.x) * -v.y + (left.at.y - mid.y) * v.x > 0 ? 1 : -1, n = { x: -v.y * s, y: v.x * s };
    const run = (entranceSteps(site) - 1) * SITE.going, at = (p: Pt, d: number) => ({ x: Math.round(p.x + n.x * d), y: Math.round(p.y + n.y * d) });
    // (from a little outside the edge, so that no sliver of slab is left along it)
    cuts.push({ uid: `${ENTRANCE_KEY}${i}`, poly: [at(left.at, -200), at(right.at, -200), at(right.at, run), at(left.at, run)] });
    heads.push({ uid: `${ENTRANCE_KEY}${i}:head`, a: at(left.at, run), b: at(right.at, run) });
    over.forEach((m) => gone.add(m.id));
  });
  const said = narrow ? [`entrance-in-bay:${narrow}`] : [];
  if (!cuts.length) return said.length ? { ...layout, warnings: [...layout.warnings, ...said] } : layout;
  // (the engineer's own cuts are already made: only these are given, and his list is put back)
  const cut = applySlabCuts({ ...layout, freeBeams: [...(layout.freeBeams ?? []), ...heads] }, cuts);
  const { slabCuts: _mine, slabCutsOff: _off, ...rest } = cut;
  return {
    ...rest, ...(layout.slabCuts ? { slabCuts: layout.slabCuts } : {}), ...(layout.slabCutsOff ? { slabCutsOff: layout.slabCutsOff } : {}),
    beams: cut.beams.filter((m) => !gone.has(m.id)),
    entranceWells: cuts.map((c) => c.poly),
    warnings: [...cut.warnings.filter((w) => layout.warnings.includes(w) || !w.startsWith("slab-cut:")), ...said, `entrance-open:${cuts.length}`],
  };
}
