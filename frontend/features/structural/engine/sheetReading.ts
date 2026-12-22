// Where the platform's own sheet model plugs into the sheet classification.
// Kept apart from both (no imports but types) so neither has to import the other.
import type { ParsedDrawing } from "./types";

export interface SheetCounts { walls: number; doors: number; levels: number; rebar: number }
export interface SheetVerdict { role: "plan" | "elevation" | "section" | "other"; sure: number }

export const sheetReading: {
  /** what the model takes a sheet for (readingModel.ts sets it); null: the hand rules alone */
  judge: ((crop: ParsedDrawing, counts: SheetCounts) => SheetVerdict) | null;
  /** the model's say on an untitled sheet counts from this confidence; and the sheet is not marked "check" from this one */
  from: number;
  sureFrom: number;
} = { judge: null, from: 0.6, sureFrom: 0.85 };
