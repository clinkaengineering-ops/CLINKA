import crypto from "crypto";
import jwt from "jsonwebtoken";

/**
 * Links sent by e-mail are signed with the same secret as a session, so each says what it is for, and is refused
 * for anything else: a session is not a password reset, and a reset link is not a login.
 */
export type TokenPurpose = "password-reset" | "verify-email";

export function signPurposeToken(
  purpose: TokenPurpose,
  claims: { userId: string; pwd?: string },
  expiresIn: "15m" | "1d",
): string {
  return jwt.sign({ ...claims, purpose }, process.env.JWT_SECRET as string, { expiresIn });
}

/** Throws when the token is not valid, has expired, or was made for something else. */
export function verifyPurposeToken(token: string, purpose: TokenPurpose): { userId: string; pwd?: string } {
  const payload = jwt.verify(token, process.env.JWT_SECRET as string) as {
    userId?: string;
    pwd?: string;
    purpose?: string;
  };
  if (payload.purpose !== purpose || !payload.userId) throw new Error("Token was made for another purpose");
  return { userId: payload.userId, pwd: payload.pwd };
}

/** A session always has a user and a role; a token with a purpose is never one. */
export function isSessionPayload(payload: unknown): boolean {
  const p = payload as { userId?: unknown; role?: unknown; purpose?: unknown } | null;
  return Boolean(p && p.userId && p.role && !p.purpose);
}

/** Changes with the password, so a reset link works once: after it is used the fingerprint in it is an old one. */
export function passwordFingerprint(passwordHash: string): string {
  return crypto.createHash("sha256").update(passwordHash).digest("hex").slice(0, 24);
}
