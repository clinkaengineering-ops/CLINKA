// The storey's height, from the steps the architect drew (P-176). A plan gives no heights, and the page starts from an
// ordinary one: with 24 risers drawn, 3.00 m makes steps of 125 mm that nobody builds. It is offered, never put in: the
// loads and the columns hang on it, and only a section or the engineer knows it.
import { STAIR, withCode } from "./codes/active";
import { flightRisers, type Stair } from "./stairs";
import { storeyHeights } from "./storeys";
import type { DesignInputs } from "./types";

/** the riser of an ordinary stair, mm */
const USUAL_RISER = 160;
/** a storey a stair of one floor climbs, mm: steps that ask for more were misread, or climb something else */
const STOREY = { min: 2700, max: 5000 };

export interface StoreyHint {
  /** the height offered, mm */
  height: number;
  /** the heights the steps drawn can climb, mm */
  min: number;
  max: number;
  risers: number;
  /** with the height given now, mm */
  riser: number;
  /** read on the drawing's own sections, and the steps suit it */
  fromLevels: boolean;
}

/** Null: the steps suit the heights given, the stairs do not agree on one height, or there is no whole stair to count. */
export function storeyFromStairs(stairs: Stair[] | undefined, inputs: DesignInputs, level?: number | null): StoreyHint | null {
  if (inputs.storeyHeights?.length) return null; // each storey's own height was written: nobody guesses over it
  return withCode(inputs.profile, () => {
    const counts = (stairs ?? []).filter((s) => s.flights.length > 1).map((s) => flightRisers(s).reduce((a, n) => a + n, 0));
    const suits = (n: number, h: number) => h / n >= STAIR.riserMin && h / n <= STAIR.riserMax;
    const off = counts.find((n) => ![inputs.floorHeight, ...storeyHeights(inputs)].some((h) => suits(n, h)));
    if (off === undefined) return null;
    const min = Math.max(STOREY.min, ...counts.map((n) => Math.ceil((n * STAIR.riserMin) / 50) * 50)), max = Math.min(STOREY.max, ...counts.map((n) => Math.floor((n * STAIR.riserMax) / 50) * 50));
    if (min > max) return null;
    const fromLevels = !!level && level >= min && level <= max;
    const height = fromLevels ? Math.round(level!) : Math.min(max, Math.max(min, Math.round((off * USUAL_RISER) / 100) * 100));
    return { height, min, max, risers: off, riser: Math.round(inputs.floorHeight / off), fromLevels };
  });
}
