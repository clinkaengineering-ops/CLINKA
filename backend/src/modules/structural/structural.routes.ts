import { Router, Response, NextFunction, Request } from "express";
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
import { STRUCTURAL_PLANS, YEARLY_DISCOUNT_PCT } from "./structural.plans";

/** Structural assistant plans — mounted at /api/structural. */
const router = Router();

type H = (req: AuthRequest, res: Response) => Promise<void>;
const wrap = (fn: H) => (req: Request, res: Response, next: NextFunction) =>
  fn(req as AuthRequest, res).catch(next);

router.get("/plans", t4AccountRateLimit, wrap(async (_req, res) => {
  res.status(200).json(ApiResponse(200, "Plans", { plans: Object.values(STRUCTURAL_PLANS), yearlyDiscountPct: YEARLY_DISCOUNT_PCT }));
}));

router.get("/entitlement", authenticate, t4AccountRateLimit, wrap(async (req, res) => {
  const data = await getEntitlement(String(req.user!.userId));
  res.status(200).json(ApiResponse(200, "Entitlement", data));
}));

router.post("/usage", authenticate, t4AccountRateLimit, wrap(async (req, res) => {
  const data = await recordUsage(String(req.user!.userId), req.body?.projectKey);
  res.status(200).json(ApiResponse(200, data.counted ? "Project counted" : "Project already counted", data));
}));

router.post("/promo/check", t3IpRateLimiter, wrap(async (req, res) => {
  const data = await checkPromo(req.body?.code);
  res.status(200).json(ApiResponse(200, data.valid ? "Valid code" : "Invalid code", data));
}));

router.post("/subscribe", authenticate, ...t2Limiters, wrap(async (req, res) => {
  const sub = await requestSubscription(String(req.user!.userId), req.body ?? {});
  res.status(201).json(ApiResponse(201, "Request received", { ...sub, amountUsd: Number(sub.amountUsd) }));
}));

// ─── Admin ─────────────────────────────────────────────────────────────────

router.get("/admin/requests", authenticate, authorize("ADMIN"), adminReadRateLimit, wrap(async (req, res) => {
  res.status(200).json(ApiResponse(200, "Requests", await listRequests(req.query.status)));
}));

router.post("/admin/requests/:id/activate", authenticate, authorize("ADMIN"), adminRateLimit, wrap(async (req, res) => {
  const sub = await activateRequest(Number(req.params.id), String(req.user!.userId));
  res.status(200).json(ApiResponse(200, "Plan activated", { ...sub, amountUsd: Number(sub.amountUsd) }));
}));

router.post("/admin/requests/:id/reject", authenticate, authorize("ADMIN"), adminRateLimit, wrap(async (req, res) => {
  const sub = await rejectRequest(Number(req.params.id), String(req.user!.userId), req.body?.note);
  res.status(200).json(ApiResponse(200, "Request rejected", { ...sub, amountUsd: Number(sub.amountUsd) }));
}));

router.get("/admin/promos", authenticate, authorize("ADMIN"), adminReadRateLimit, wrap(async (_req, res) => {
  res.status(200).json(ApiResponse(200, "Promo codes", await listPromos()));
}));

router.post("/admin/promos", authenticate, authorize("ADMIN"), adminRateLimit, wrap(async (req, res) => {
  res.status(201).json(ApiResponse(201, "Promo code created", await createPromo(req.body ?? {})));
}));

router.patch("/admin/promos/:code", authenticate, authorize("ADMIN"), adminRateLimit, wrap(async (req, res) => {
  res.status(200).json(ApiResponse(200, "Promo code updated", await setPromoActive(req.params.code, !!req.body?.active)));
}));

export default router;
