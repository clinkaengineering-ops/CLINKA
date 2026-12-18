import express, { NextFunction, Request, Response, Router } from "express";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { t3IpRateLimiter } from "../../middlewares/rateLimit";
import { convertDwgToDxf, DWG_MAX_BYTES } from "./cad.service";

const gz = promisify(gzip);
const router = Router();

/**
 * POST /api/cad/dwg-to-dxf  — body: the raw DWG bytes (application/octet-stream).
 * Open to visitors like the structural assistant page itself; limited per IP.
 */
router.post(
  "/dwg-to-dxf",
  t3IpRateLimiter,
  express.raw({ type: "application/octet-stream", limit: DWG_MAX_BYTES }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const dxf = await convertDwgToDxf(Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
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

export default router;
