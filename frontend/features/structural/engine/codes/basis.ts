// Design basis and the input gate.
//
// Essential data changes the safety of the result: when any of it is missing
// the engine refuses to design and says what to provide. Secondary data has a
// usual value; when the engineer did not give it, the usual value is used and
// listed as an assumption to confirm (in the review screen and the report).
import type { DesignInputs } from "../types";
import { PROFILES, type ProfileId } from "./index";

export interface MissingItem {
  /** key used for the message and to jump to the question */
  key: "profile" | "profile-unavailable" | "code-mixing" | "floors" | "floorHeight" | "seismicZone" | "soil" | "soilBearing" | "materials";
}

export interface AssumptionItem {
  key: "windSpeed" | "soilClass" | "soilBearingTypical" | "floorCover" | "wallUnitWeight" | "liveLoad";
  value: string;
}

/** Code overrides: using a code from outside the project profile, with a written reason. */
export interface CodeOverride {
  role: "loads" | "seismic" | "wind" | "concrete";
  code: string;
  reason: string;
}

export class MissingDataError extends Error {
  constructor(public missing: MissingItem[]) {
    super(`missing design data: ${missing.map((m) => m.key).join(", ")}`);
  }
}

export function profileOf(inputs: DesignInputs) {
  return PROFILES.find((p) => p.id === inputs.profile);
}

/** What stops the design, and what is assumed. */
export function checkDesignInputs(inputs: DesignInputs): { missing: MissingItem[]; assumptions: AssumptionItem[] } {
  const missing: MissingItem[] = [];
  const assumptions: AssumptionItem[] = [];
  const profile = profileOf(inputs);
  if (!inputs.profile) missing.push({ key: "profile" });
  else if (!profile?.available) missing.push({ key: "profile-unavailable" });
  // a code from outside the profile needs a written reason
  if ((inputs.codeOverrides ?? []).some((o) => !o.reason || o.reason.trim().length < 10)) missing.push({ key: "code-mixing" });
  if (!(inputs.floors >= 1) || !inputs.floorsConfirmed) missing.push({ key: "floors" });
  if (!(inputs.floorHeight >= 2000)) missing.push({ key: "floorHeight" });
  if (inputs.seismicZone === undefined) missing.push({ key: "seismicZone" });
  if (!inputs.soilSource) missing.push({ key: "soil" });
  else if (inputs.soilSource === "report" && !(inputs.soilBearing > 0 && inputs.soilBearingFromReport)) missing.push({ key: "soilBearing" });
  if (!inputs.materialsConfirmed) missing.push({ key: "materials" });

  if (inputs.windSpeed === undefined) assumptions.push({ key: "windSpeed", value: "33 m/s" });
  if (inputs.soilSource && inputs.soilClass === undefined) assumptions.push({ key: "soilClass", value: inputs.soilSource === "rock" ? "A" : inputs.soilSource === "fill" ? "D" : "C" });
  if (inputs.soilSource && inputs.soilSource !== "report") assumptions.push({ key: "soilBearingTypical", value: `${(inputs.soilBearing / 100).toFixed(1)} kg/cm²` });
  assumptions.push({ key: "floorCover", value: `${inputs.floorCover} kN/m²` });
  assumptions.push({ key: "wallUnitWeight", value: `${inputs.wallUnitWeight} kN/m³` });
  assumptions.push({ key: "liveLoad", value: `${inputs.liveLoad} kN/m²` });
  return { missing, assumptions };
}

export type { ProfileId };
