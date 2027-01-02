import { trail } from "../../utils/adminTrail";
import express, { Router, Response, NextFunction, Request } from "express";
import { authenticate, authorize, AuthRequest } from "../../middlewares/auth.middleware";
import { adminRateLimit, adminReadRateLimit } from "../../middlewares/adminRateLimit";
import { t2Limiters, t3IpRateLimiter, t4AccountRateLimit } from "../../middlewares/rateLimit";
import ApiResponse from "../../utils/ApiResponse";
import {
  getEntitlement,
  recordUsage,
  checkPromo,
  requestSubscription,
  listRequests,
  activateRequest,
  rejectRequest,
  createPromo,
  listPromos,
  setPromoActive,
} from "./structural.service";
import { getReceivingAccounts } from "../payments/manual-payment.service";
import { getPart, listProjects, MAX_PART_BYTES, openPlace, partOf, putPart, removeProject } from "./projects.service";
import { STRUCTURAL_PLANS, YEARLY_DISCOUNT_PCT } from "./structural.plans";
import { AiReadingRequest, aiReadingConfigured, readDrawingWithAi } from "./aiReading.service";
import { createUserIdRateLimit } from "../../middlewares/rateLimit";
import ApiError from "../../utils/ApiError";
import { authCookieOptions } from "../../config/cookies";
import { DEVICE_COOKIE, ipKey, newDeviceId, readDeviceId } from "./freeGuard";

/**
 * The browser's id (a random value in a cookie, set the first time a signed-in
 * engineer asks for the plan): the free allowance is shared by the accounts
 * opened from one browser.
 */
function deviceOf(req: Request, res: Response): string {
  const known = readDeviceId(req.cookies);
  if (known) return known;
  const id = newDeviceId();
  res.cookie(DEVICE_COOKIE, id, { ...authCookieOptions(req.headers.origin), maxAge: 2 * 365 * 24 * 60 * 60 * 1000 });
  return id;
}

/** what ties a request to the other accounts of the same person */
const tiesOf = (req: Request, res: Response) => ({ deviceId: deviceOf(req, res), ipKey: ipKey(req.ip || req.socket?.remoteAddress) });

/** Structural assistant plans — mounted at /api/structural. */
const router = Router();

type H = (req: AuthRequest, res: Response) => Promise<void>;
const wrap = (fn: H) => (req: Request, res: Response, next: NextFunction) =>
  fn(req as AuthRequest, res).catch(next);

router.get("/plans", t4AccountRateLimit, wrap(async (_req, res) => {
  res.status(200).json(ApiResponse(200, "Plans", { plans: Object.values(STRUCTURAL_PLANS), yearlyDiscountPct: YEARLY_DISCOUNT_PCT }));
}));

router.get("/entitlement", authenticate, t4AccountRateLimit, wrap(async (req, res) => {
  const data = await getEntitlement(String(req.user!.userId), new Date(), tiesOf(req, res));
  res.status(200).json(ApiResponse(200, "Entitlement", data));
}));

router.post("/usage", authenticate, t4AccountRateLimit, wrap(async (req, res) => {
  const data = await recordUsage(String(req.user!.userId), req.body?.projectKey, tiesOf(req, res));
  res.status(200).json(ApiResponse(200, data.counted ? "Project counted" : "Project already counted", data));
}));

router.post("/promo/check", t3IpRateLimiter, wrap(async (req, res) => {
  const data = await checkPromo(req.body?.code);
  res.status(200).json(ApiResponse(200, data.valid ? "Valid code" : "Invalid code", data));
}));

// Where to transfer the price of a plan. Any signed-in user may buy one, with or without a project.
router.get("/payment-accounts", authenticate, t4AccountRateLimit, wrap(async (_req, res) => {
  res.status(200).json(ApiResponse(200, "Payment accounts", await getReceivingAccounts()));
}));

router.post("/subscribe", authenticate, ...t2Limiters, wrap(async (req, res) => {
  const sub = await requestSubscription(String(req.user!.userId), req.body ?? {});
  res.status(201).json(ApiResponse(201, "Request received", { ...sub, amountUsd: Number(sub.amountUsd) }));
}));

// ─── The projects an engineer keeps on the account ─────────────────────────

const me = (req: AuthRequest) => String(req.user!.userId);

router.get("/projects", authenticate, t4AccountRateLimit, wrap(async (req, res) => {
  res.status(200).json(ApiResponse(200, "Projects", await listProjects(me(req))));
}));
router.post("/projects", authenticate, t4AccountRateLimit, wrap(async (req, res) => {
  res.status(200).json(ApiResponse(200, "Project", await openPlace(me(req), req.body ?? {})));
}));
router.put("/projects/:id/:part", authenticate, t4AccountRateLimit, express.raw({ type: "application/octet-stream", limit: MAX_PART_BYTES }), wrap(async (req, res) => {
  const data = await putPart(me(req), Number(req.params.id), partOf(req.params.part), req.body, { mark: req.query.mark, savedAt: req.query.savedAt });
  res.status(200).json(ApiResponse(200, "Kept", data));
}));
router.get("/projects/:id/:part", authenticate, t4AccountRateLimit, wrap(async (req, res) => {
  const data = await getPart(me(req), Number(req.params.id), partOf(req.params.part));
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Cache-Control", "no-store, private");
  res.status(200).send(data);
}));
router.delete("/projects/:id", authenticate, t4AccountRateLimit, wrap(async (req, res) => {
  await removeProject(me(req), Number(req.params.id));
  res.status(200).json(ApiResponse(200, "Deleted"));
}));

// ─── Admin ─────────────────────────────────────────────────────────────────

router.get("/admin/requests", authenticate, authorize("ADMIN"), adminReadRateLimit, wrap(async (req, res) => {
  res.status(200).json(ApiResponse(200, "Requests", await listRequests(req.query.status)));
}));

router.post("/admin/requests/:id/activate", authenticate, authorize("ADMIN"), adminRateLimit, wrap(async (req, res) => {
  const sub = await activateRequest(Number(req.params.id), String(req.user!.userId));
  await trail(req, "structural.plan_activated", "StructuralSubscription", sub.id, { status: "PENDING" }, { status: sub.status, periodEnd: sub.periodEnd });
  res.status(200).json(ApiResponse(200, "Plan activated", { ...sub, amountUsd: Number(sub.amountUsd) }));
}));

router.post("/admin/requests/:id/reject", authenticate, authorize("ADMIN"), adminRateLimit, wrap(async (req, res) => {
  const sub = await rejectRequest(Number(req.params.id), String(req.user!.userId), req.body?.note);
  await trail(req, "structural.plan_rejected", "StructuralSubscription", sub.id, { status: "PENDING" }, { status: sub.status, note: sub.note });
  res.status(200).json(ApiResponse(200, "Request rejected", { ...sub, amountUsd: Number(sub.amountUsd) }));
}));

router.get("/admin/promos", authenticate, authorize("ADMIN"), adminReadRateLimit, wrap(async (_req, res) => {
  res.status(200).json(ApiResponse(200, "Promo codes", await listPromos()));
}));

router.post("/admin/promos", authenticate, authorize("ADMIN"), adminRateLimit, wrap(async (req, res) => {
  const promo = await createPromo(req.body ?? {});
  await trail(req, "structural.promo_created", "StructuralPromoCode", promo.code, undefined, promo);
  res.status(201).json(ApiResponse(201, "Promo code created", promo));
}));

router.patch("/admin/promos/:code", authenticate, authorize("ADMIN"), adminRateLimit, wrap(async (req, res) => {
  const promo = await setPromoActive(req.params.code, !!req.body?.active);
  await trail(req, "structural.promo_updated", "StructuralPromoCode", promo.code, undefined, { active: promo.active });
  res.status(200).json(ApiResponse(200, "Promo code updated", promo));
}));

/**
 * The AI's reading of a drawing (what each sheet is, what each doubtful layer
 * holds). It costs money on every call, so: signed-in engineers only, a dozen
 * calls an hour each, and only when the engineer presses the button.
 */
const aiReadingLimit = createUserIdRateLimit({
  windowMs: 60 * 60 * 1000,
  max: 12,
  message: "You have asked for the AI reading many times this hour. Please try again later.",
  name: "structural.ai-reading",
  audit: false,
});

/** GET /api/structural/ai-reading — is the AI reading set up on this server? (the page hides the button when it is not) */
router.get("/ai-reading", t4AccountRateLimit, wrap(async (_req, res) => {
  res.status(200).json(ApiResponse(200, "AI reading", { available: aiReadingConfigured() }));
}));

/**
 * POST /api/structural/ai-reading — pictures of the sheets and of the doubtful
 * layers. Sent as "application/vnd.clinka.reading+json": the app's own JSON
 * parser stops at 100 kB, and these are images.
 */
router.post(
  "/ai-reading",
  authenticate,
  aiReadingLimit,
  express.json({ limit: "32mb", type: "application/vnd.clinka.reading+json" }),
  wrap(async (req, res) => {
    const parsed = AiReadingRequest.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, "The drawing pictures sent are not valid.");
    const data = await readDrawingWithAi(parsed.data);
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(ApiResponse(200, "AI reading", data));
  }),
);

export default router;
