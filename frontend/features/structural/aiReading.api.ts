// The AI's reading of a drawing: what each sheet is, what each doubtful layer holds.
// Asked only when the engineer presses the button; the server holds the key.
import api from "@/lib/axios";
import type { LayerRole } from "./engine/layerRoles";

type Envelope<T> = { data: T };
// no global error pop-up and no redirect to sign-in: the page shows its own message
const quiet = { silent: true, skipAuthRedirect: true } as object;

export type AiSheetKind = "plan" | "elevation" | "section" | "structural" | "detail" | "site" | "other";
export type AiFloor = "basement" | "ground" | "mezzanine" | "first" | "typical" | "upper" | "roof" | "unknown";
export type AiConfidence = "high" | "medium" | "low";

export interface AiSheetAnswer { id: number; kind: AiSheetKind; floor: AiFloor; confidence: AiConfidence; why: string }
export interface AiLayerAnswer { name: string; role: LayerRole; confidence: AiConfidence; why: string }
export interface AiReading { sheets: AiSheetAnswer[]; layers: AiLayerAnswer[]; remarks: string[]; model: string }

export interface AiReadingBody {
  sheets: { id: number; title: string; walls: number; doors: number; image: string }[];
  layers?: { name: string; lines: number; length: number; guess: string; image: string }[];
}

/** the server's limits (aiReading.service.ts) */
export const AI_MAX_SHEETS = 12;
export const AI_MAX_LAYERS = 8;

/** Is the AI reading set up on the server? False on any failure: the page then shows nothing of it. */
export const aiReadingAvailable = (): Promise<boolean> =>
  api
    .get<Envelope<{ available: boolean }>>("/structural/ai-reading", quiet)
    .then((r) => !!r.data.data?.available)
    .catch(() => false);

export const askAiReading = (body: AiReadingBody): Promise<AiReading> =>
  api
    .post<Envelope<AiReading>>("/structural/ai-reading", JSON.stringify(body), {
      ...quiet,
      // images: the server's ordinary JSON parser stops at 100 kB, this type has its own
      headers: { "Content-Type": "application/vnd.clinka.reading+json" },
      timeout: 180_000,
      transformRequest: [(d: unknown) => d],
    })
    .then((r) => r.data.data);
