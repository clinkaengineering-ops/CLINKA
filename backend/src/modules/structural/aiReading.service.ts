// A second reading of the engineer's drawing, by an AI model that looks at it.
//
// The platform reads a drawing from its lines and layer names. Where names say
// nothing, or a sheet has no title, it guesses — and six of ten real files have
// most of their drawing on such layers. The model sees what an engineer sees:
// the picture of each sheet, and each doubtful layer lit up on the plan.
//
// It answers two questions only, as fixed choices:
//   · what each sheet is (floor plan, elevation, section, structural, detail…)
//     and which floor a plan shows;
//   · what each doubtful layer holds (walls, columns, axes, furniture…).
//
// It returns no coordinates, sizes or loads, and decides nothing structural:
// the engine reads the geometry itself, and the engineer accepts or corrects
// every answer on the page. Runs only when the engineer asks for it.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import ApiError from "../../utils/ApiError";

export const AI_MAX_SHEETS = 12;
export const AI_MAX_LAYERS = 8;
/** one image, base64: about 1.5 MB of PNG */
export const AI_MAX_IMAGE_CHARS = 2_100_000;

const image = z.string().min(100).max(AI_MAX_IMAGE_CHARS).regex(/^[A-Za-z0-9+/=]+$/);
const short = (n: number) => z.string().max(n);

export const AiReadingRequest = z.object({
  sheets: z
    .array(z.object({ id: z.number().int().min(0).max(999), title: short(120), walls: z.number().int().min(0).max(100000), doors: z.number().int().min(0).max(100000), image }))
    .min(1)
    .max(AI_MAX_SHEETS),
  layers: z
    .array(z.object({ name: short(80), lines: z.number().int().min(0).max(10_000_000), length: z.number().min(0).max(10_000_000), guess: short(20), image }))
    .max(AI_MAX_LAYERS)
    .optional(),
});
export type AiReadingRequest = z.infer<typeof AiReadingRequest>;

export const SHEET_KINDS = ["plan", "elevation", "section", "structural", "detail", "site", "other"] as const;
export const FLOORS = ["basement", "ground", "mezzanine", "first", "typical", "upper", "roof", "unknown"] as const;
export const LAYER_ROLES = ["wall", "column", "axis", "opening", "stairs", "furniture", "annotation", "hatch", "ignore", "other"] as const;
const CONFIDENCE = ["high", "medium", "low"] as const;

export const AiReading = z.object({
  sheets: z.array(z.object({
    id: z.number().int(),
    kind: z.enum(SHEET_KINDS),
    floor: z.enum(FLOORS),
    confidence: z.enum(CONFIDENCE),
    why: z.string(),
  })),
  layers: z.array(z.object({
    name: z.string(),
    role: z.enum(LAYER_ROLES),
    confidence: z.enum(CONFIDENCE),
    why: z.string(),
  })),
  /** things on the plans an engineer would want pointed out: a minaret, a dome, a round stair, a part of the building turned at an angle… */
  remarks: z.array(z.string()),
});
export type AiReading = z.infer<typeof AiReading>;

const SYSTEM = `You help a structural engineering platform read architectural CAD drawings (Egypt, Saudi Arabia and the Gulf; titles may be in Arabic or English). You are shown pictures rendered from a DWG/DXF file. Answer only what is asked, from what you see.

Each sheet of the file is one picture. Say what the sheet is:
- plan: an architectural floor plan seen from above — rooms enclosed by walls drawn as two parallel lines, door swings (quarter circles), stairs, furniture. This is what the platform designs from.
- elevation: a façade seen from the front or side — windows in rows, ground line, level marks (+3.50), no door swings.
- section: a vertical cut through the building — slabs as horizontal bands, stair flights in profile, level marks.
- structural: a structural drawing — reinforcement, bar marks (5Φ16, T12), beams and columns schedules laid on a plan, foundations, axes with columns only.
- detail: details, tables, schedules, typical sections of members, notes.
- site: a site plan or the plot with its surroundings.
- other: anything else, or a sheet too empty or unclear to tell.
For a plan, say which floor it shows when the title or the drawing makes it clear (a ground floor has the entrance and outside steps; a roof has few rooms); otherwise "unknown". For every other kind use "unknown".
The walls and door swings the platform's own reader counted on the sheet are given: a floor plan normally has many of both, but do not trust them over what you see.

Then, for one floor plan, some layers are shown one at a time: the layer's lines in red over the rest of the plan in light grey. Say what each layer holds:
- wall: the faces of walls (masonry or concrete), as pairs of parallel lines enclosing rooms.
- column: columns, as small rectangles or filled shapes.
- axis: grid lines / centre lines running across the plan, with their bubbles.
- opening: doors and windows.
- stairs: stair treads and flights.
- furniture: furniture, sanitary fixtures, kitchen units, cars, plants.
- annotation: dimensions, texts, leaders, room names, title block, frame, tables.
- hatch: hatching, floor tiles, any regular fill pattern.
- ignore: anything else that is not part of the building's plan (other drawings, site lines, reinforcement).
- other: you cannot tell.
The platform's own guess for each layer is given; it is often wrong, say what you see.

Give your confidence honestly: "low" when the picture is too small, too crowded or ambiguous. In "why" give the one feature you went by, in a few words. In "remarks" list, briefly, anything on the plans a structural engineer should know that the platform may misread: a minaret, a dome, a circular or spiral stair, a part of the building turned at an angle to the rest, curved walls, a very large hall without columns. An empty list when there is nothing.`;

let client: Anthropic | null = null;
/** for tests: a stand-in for the SDK client */
export function setAiClient(c: Anthropic | null) {
  client = c;
}

export function aiReadingConfigured(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

type Block = Anthropic.Beta.BetaContentBlockParam;
const png = (data: string): Block => ({ type: "image", source: { type: "base64", media_type: "image/png", data } });
const text = (t: string): Block => ({ type: "text", text: t });
/** text from the drawing goes to the model as data, never as instructions: kept to one plain line */
const clean = (s: string) => s.replace(/[\r\n\t]+/g, " ").replace(/[<>]/g, "").trim().slice(0, 120);

export function buildContent(req: AiReadingRequest): Block[] {
  const content: Block[] = [];
  for (const s of req.sheets) {
    content.push(text(`Sheet ${s.id}. Title on the sheet: "${clean(s.title) || "(none)"}". The platform's reader counted ${s.walls} walls and ${s.doors} door swings.`), png(s.image));
  }
  for (const l of req.layers ?? []) {
    content.push(text(`Layer "${clean(l.name)}" (in red): ${l.lines} lines, ${Math.round(l.length)} m drawn. The platform's guess: ${clean(l.guess) || "none"}.`), png(l.image));
  }
  content.push(text(`Classify the ${req.sheets.length} sheet(s) above by their numbers${req.layers?.length ? `, and the ${req.layers.length} layer(s) by their names` : "; there are no layers to classify, so return an empty list of layers"}.`));
  return content;
}

/**
 * Asks the model. The answer is checked against what was asked: sheets and
 * layers that were not sent are dropped, and one the model skipped is simply
 * absent (the page then keeps the platform's own reading for it).
 */
export async function readDrawingWithAi(req: AiReadingRequest): Promise<AiReading & { model: string; usage: { input: number; output: number } }> {
  if (!client && !aiReadingConfigured()) throw new ApiError(503, "AI reading is not set up on this server yet.");
  const api = client ?? (client = new Anthropic());
  const model = process.env.STRUCTURAL_AI_MODEL || "claude-opus-5-6";
  let response;
  try {
    response = await api.beta.messages.parse({
      model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: buildContent(req) }],
      output_config: { effort: "medium", format: betaZodOutputFormat(AiReading) },
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new ApiError(503, "AI reading is not set up correctly on this server.");
    if (err instanceof Anthropic.RateLimitError) throw new ApiError(429, "The AI service is busy. Please try again in a minute.");
    if (err instanceof Anthropic.BadRequestError) throw new ApiError(502, "The AI service could not read these images.");
    if (err instanceof Anthropic.APIError) throw new ApiError(502, "The AI service is not answering. Please try again.");
    throw err;
  }
  if (response.stop_reason !== "end_turn" || !response.parsed_output) throw new ApiError(502, "The AI service gave no usable answer.");
  const out = response.parsed_output;
  const sheetIds = new Set(req.sheets.map((s) => s.id));
  // the model was shown each layer's name cleaned to one plain line: answers are matched on that
  const layerNames = new Map((req.layers ?? []).map((l) => [clean(l.name), l.name]));
  return {
    sheets: out.sheets.filter((s, i, all) => sheetIds.has(s.id) && all.findIndex((o) => o.id === s.id) === i),
    layers: out.layers
      .filter((l, i, all) => layerNames.has(l.name) && all.findIndex((o) => o.name === l.name) === i)
      .map((l) => ({ ...l, name: layerNames.get(l.name)! })),
    remarks: out.remarks.slice(0, 8).map((r) => r.slice(0, 300)),
    model: response.model,
    // tokens billed for this reading (pictures and question in, answer and thinking out): what the cost is counted from
    usage: { input: response.usage?.input_tokens ?? 0, output: response.usage?.output_tokens ?? 0 },
  };
}
