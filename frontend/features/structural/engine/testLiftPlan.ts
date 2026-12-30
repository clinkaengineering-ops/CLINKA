// The sample villa with a lift in it, for the tests: its car and counterweight at the crossing of the walls x = 5 m and
// y = 7 m, walls on its four sides, and a door of 0.7 m in the one on the right.
import { sampleVillaDxf } from "./sampleVilla";

const line = (x1: number, y1: number, x2: number, y2: number, layer: string) => `0\nLINE\n8\n${layer}\n10\n${x1}\n20\n${y1}\n30\n0\n11\n${x2}\n21\n${y2}\n31\n0\n`;
const box = (x: number, y: number, w: number, h: number, layer: string) => line(x, y, x + w, y, layer) + line(x, y + h, x + w, y + h, layer) + line(x, y, x, y + h, layer) + line(x + w, y, x + w, y + h, layer);

/** the clear room of the lift, wall face to wall face */
export const LIFT = { at: { x: 6025, y: 8282.5 }, w: 1800, h: 2315 };

export const liftVillaDxf = (): string => {
  const ents = box(5200, 7600, 1300, 1400, "elv") + box(6600, 7600, 200, 1400, "elv") + box(6925, 7125, 250, 275, "A-WALL") + box(6925, 8100, 250, 1340, "A-WALL");
  const end = "0\nENDSEC\n0\nEOF\n", plan = sampleVillaDxf(), k = plan.lastIndexOf(end);
  return plan.slice(0, k) + ents + plan.slice(k);
};
