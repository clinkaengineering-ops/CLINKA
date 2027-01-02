import jwt from "jsonwebtoken";

/** `claims.actingAdminId`: an administrator inside this user's account; such a session is never renewed and moves no money. */
function generateToken(userId: string, role: string, expiresIn?: string | number, claims?: { actingAdminId: string }) {
  const secret = process.env.JWT_SECRET;

  if (!secret) {
    throw new Error("JWT_SECRET is not defined");
  }

  return jwt.sign(
    { ...claims, userId, role },
    secret,
    {
      expiresIn: (expiresIn || process.env.JWT_EXPIRES_IN || "30d") as any,
    }
  );
}


export default generateToken;