import type { NextFunction, Request, Response } from "express";
import { isAllowedApiOrigin } from "../config/cors";
import ApiError from "../utils/ApiError";

const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

function sameHost(origin: string, host: string | undefined): boolean {
  try {
    return Boolean(host) && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * The site and the API are on two hosts, so the browser sends the session cookie with a form posted from any other
 * site too. CORS hides the answer but the request is still carried out. A request that changes something with the
 * cookie must therefore come from our own pages. Servers (payment webhooks) and Bearer tokens send no cookie.
 */
export function rejectCrossSiteWrites(req: Request, _res: Response, next: NextFunction) {
  if (READ_ONLY.has(req.method) || !req.cookies?.token) return next();
  const origin = req.headers.origin;
  const ours = origin
    ? isAllowedApiOrigin(origin) || sameHost(origin, req.headers.host)
    : req.headers["sec-fetch-site"] !== "cross-site";
  if (ours) return next();
  next(new ApiError(403, "Request blocked: it did not come from the CLINKA site"));
}
