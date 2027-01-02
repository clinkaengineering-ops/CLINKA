import express, { NextFunction, Request, Response, Router } from "express";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { t3IpRateLimiter } from "../../middlewares/rateLimit";
import { convertDwgToDxf, convertDxfToDwg, DWG_MAX_BYTES, DXF_MAX_BYTES } from "./cad.service";
import db from "../../config/db";
import { authenticate, authorize, optionalAuthenticate, type AuthRequest } from "../../middlewares/auth.middleware";

const gz = promisify(gzip);
const router = Router();

/**
 * POST /api/cad/dwg-to-dxf  — body: the raw DWG bytes (application/octet-stream).
 * Open to visitors like the structural assistant page itself; limited per IP.
 */
router.post(
  "/dwg-to-dxf",
  optionalAuthenticate,
  t3IpRateLimiter,
  express.raw({ type: "application/octet-stream", limit: DWG_MAX_BYTES }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dxf = await convertDwgToDxf(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), undefined, Boolean((req as AuthRequest).user));
      // DXF is ~5× the DWG; text compresses well.
      const body = await gz(dxf);
      res.setHeader("Content-Type", "application/dxf");
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(body);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/cad/dxf-to-dwg — body: the DXF text of the structural sheets (application/octet-stream), as the page
 * wrote it. Answers with the DWG bytes. Limited per IP like the upload conversion.
 */
router.post(
  "/dxf-to-dwg",
  optionalAuthenticate,
  t3IpRateLimiter,
  express.raw({ type: "application/octet-stream", limit: DXF_MAX_BYTES }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dwg = await convertDxfToDwg(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0), undefined, Boolean((req as AuthRequest).user));
      res.setHeader("Content-Type", "application/acad");
      res.setHeader("Cache-Control", "no-store");
      res.status(200).send(dwg);
    } catch (err) {
      next(err);
    }
  },
);

/**
 * POST /api/cad/learning — one anonymous learning record from the structural
 * assistant (numbers only, sent only when the engineer ticks "help the platform
 * learn"). No user id, no IP and no drawing are stored with it.
 */
const PROFILES = new Set(["EG", "SA", "US", "UK"]);
router.post(
  "/learning",
  t3IpRateLimiter,
  express.json({ limit: "16kb" }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const r = req.body as Record<string, unknown> | undefined;
      const str = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 40;
      if (!r || typeof r !== "object" || r.v !== 1 || !PROFILES.has(r.profile as string) || !str(r.buildingType) || !str(r.system) || !str(r.colMode) || typeof r.floors !== "number" || typeof r.planArea !== "number") {
        res.status(400).json({ success: false, message: "invalid learning record" });
        return;
      }
      await db.structuralLearningRecord.create({ data: { profile: r.profile as string, buildingType: r.buildingType as string, data: r as object } });
      res.status(201).json({ success: true });
    } catch (err) {
      next(err);
    }
  },
);

/** GET /api/cad/learning — the latest records, for the platform's administrators. */
router.get("/learning", authenticate, authorize("ADMIN"), async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const rows = await db.structuralLearningRecord.findMany({ orderBy: { createdAt: "desc" }, take: 5000, select: { createdAt: true, data: true } });
    res.status(200).json({ success: true, data: rows });
  } catch (err) {
    next(err);
  }
});

export default router;
