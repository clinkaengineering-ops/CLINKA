// Inputs for tests and local checks: the usual values PLUS the essential data
// an engineer must give (code profile, seismic zone, soil, materials), so the
// engine's input gate lets the design run. Never used by the app itself.
import { DEFAULT_INPUTS as BASE } from "./design";
import type { DesignInputs } from "./types";

export const TEST_INPUTS: DesignInputs = {
  ...BASE,
  profile: "EG",
  seismicZone: 3,
  soilSource: "sand",
  materialsConfirmed: true,
  floorsConfirmed: true,
};
