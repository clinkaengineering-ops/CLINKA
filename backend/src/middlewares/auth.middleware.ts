import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import db from "../config/db";
import ApiError from "../utils/ApiError";
import {
  bannedUserMessage,
  isUserBanned,
} from "../modules/messages/ban.service";

import { isTokenRevoked, isUserSessionRevoked } from "../utils/tokenRevocation";
import generateToken from "../utils/generateToken";
import { isSessionPayload } from "../utils/purposeToken";
import { authCookieOptions } from "../config/cookies";

interface SessionPayload {
  userId: string;
  role: string;
  iat?: number;
  exp?: number;
  /** the administrator who is inside this user's account */
  actingAdminId?: string;
}

export interface AuthRequest extends Request {
  user?: SessionPayload;
}

function extractToken(req: Request): string | undefined {
  const cookieToken = req.cookies?.token;
  if (cookieToken) return cookieToken;

  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7).trim();
  return undefined;
}

function renewCookieSessionIfDue(
  req: Request,
  res: Response,
  payload: SessionPayload,
) {
  // an administrator inside a user's account stays for the time he was given, no longer
  if (payload.actingAdminId) return;
  if (req.cookies?.token && payload.exp && payload.iat && payload.userId && payload.role) {
    const nowSec = Math.floor(Date.now() / 1000);
    const totalLife = payload.exp - payload.iat;
    const timeLeft = payload.exp - nowSec;
    // Renew if token has passed 20% of its lifespan or has less than 7 days remaining
    if (timeLeft > 0 && (timeLeft < totalLife * 0.8 || timeLeft < 7 * 24 * 3600)) {
      try {
        const freshToken = generateToken(payload.userId, payload.role);
        res.cookie("token", freshToken, authCookieOptions(req.headers.origin));
      } catch {
        // Non-blocking: continue even if refreshing cookie fails
      }
    }
  }
}

/** What moves money or settles a project, by address: not for an administrator inside a user's account. */
const MONEY = /^\/api\/(payments|disputes)(\/|$)|^\/api\/projects\/[^/]+\/(approve|finish)(\/|$)/;
const movesMoney = (req: Request) => req.method !== "GET" && MONEY.test((req.originalUrl ?? "").split("?")[0]);

/** An administrator's role is read from the account each time: the session alone would keep it after it was taken away. */
async function isStillAdmin(userId: string): Promise<boolean> {
  return (await db.user.findUnique({ where: { id: userId }, select: { role: true } }))?.role === "ADMIN";
}

export async function authenticate(req: AuthRequest, res: Response, next: NextFunction) {
  try {
    const token = extractToken(req);
    if (!token) throw new ApiError(401, "Not authenticated");

    const payload = jwt.verify(token, process.env.JWT_SECRET as string) as SessionPayload;

    if (!isSessionPayload(payload)) throw new ApiError(401, "Invalid or expired token");

    if (await isTokenRevoked(token)) {
      throw new ApiError(401, "Token has been revoked");
    }

    if (payload.userId && payload.iat && await isUserSessionRevoked(payload.userId, payload.iat)) {
      throw new ApiError(401, "Session expired due to password change");
    }

    if (payload.role === "ADMIN" && !(await isStillAdmin(payload.userId))) {
      throw new ApiError(401, "Your permissions have changed. Please sign in again.");
    }
    if (payload.actingAdminId && movesMoney(req)) {
      throw new ApiError(403, "An administrator signed in as a user cannot move money or settle a project.");
    }

    req.user = payload;
    renewCookieSessionIfDue(req, res, payload);

    next();
  } catch (error) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(new ApiError(401, "Invalid or expired token"));
  }
}

export function authorize(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new ApiError(403, "You don't have permission to do this"));
    }
    next();
  };
}

/** Sets req.user when a valid token is present; does not fail when absent. */
export async function optionalAuthenticate(
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) {
  const token = extractToken(req);
  if (!token) {
    next();
    return;
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET as string) as SessionPayload;

    if (!isSessionPayload(payload) || await isTokenRevoked(token)) {
      next();
      return;
    }

    if (payload.userId && payload.iat && await isUserSessionRevoked(payload.userId, payload.iat)) {
      next();
      return;
    }

    if (payload.role === "ADMIN" && !(await isStillAdmin(payload.userId))) {
      next();
      return;
    }

    req.user = payload;
    renewCookieSessionIfDue(req, res, payload);
    next();
  } catch {
    next();
  }
}

/** Block suspended users. Optionally limit to specific roles. */
export function rejectIfBanned(...roles: string[]) {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      next();
      return;
    }
    if (roles.length > 0 && !roles.includes(req.user.role)) {
      next();
      return;
    }
    try {
      const banStatus = await isUserBanned(req.user.userId);
      if (banStatus.banned) {
        const action =
          req.user.role === "ENGINEER"
            ? "use engineer features while suspended"
            : "use this feature while suspended";
        next(
          new ApiError(
            403,
            bannedUserMessage(banStatus.expiresAt, action),
          ),
        );
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}