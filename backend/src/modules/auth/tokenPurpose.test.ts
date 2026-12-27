import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import db from "../../config/db";
import generateToken from "../../utils/generateToken";
import { passwordFingerprint, signPurposeToken } from "../../utils/purposeToken";
import { authenticate, optionalAuthenticate, type AuthRequest } from "../../middlewares/auth.middleware";
import { resetPassword, verifyEmail } from "./auth.service";

jest.mock("../../config/db", () => ({
  __esModule: true,
  default: { user: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() } },
}));
jest.mock("../../config/mailer", () => ({ __esModule: true, default: { sendMail: jest.fn() } }));

const row = { id: "u1", role: "CLIENT", email: "a@test.com", password: "old-hash", isVerified: false };
const users = db.user as unknown as { findUnique: jest.Mock; update: jest.Mock; updateMany: jest.Mock };

describe("a token is good for one thing only", () => {
  beforeEach(() => {
    process.env.JWT_SECRET = "test-dummy-jwt-secret-minimum-32-chars-long!";
    jest.clearAllMocks();
    users.findUnique.mockResolvedValue({ ...row });
    users.update.mockResolvedValue({ ...row, isVerified: true });
    users.updateMany.mockResolvedValue({ count: 1 });
    jest.spyOn(bcrypt, "hash").mockImplementation(async () => "new-hash");
  });

  const resetLink = () => signPurposeToken("password-reset", { userId: "u1", pwd: passwordFingerprint("old-hash") }, "15m");

  it("a reset link changes the password, once", async () => {
    const link = resetLink();
    await resetPassword(link, "NewPassword1!");
    expect(users.updateMany).toHaveBeenCalledWith({ where: { id: "u1", password: "old-hash" }, data: { password: "new-hash" } });

    users.findUnique.mockResolvedValue({ ...row, password: "new-hash" });
    await expect(resetPassword(link, "Another1!")).rejects.toThrow(/Invalid or expired/);
    expect(users.updateMany).toHaveBeenCalledTimes(1);
  });

  it("the same link sent twice at once works once", async () => {
    users.updateMany.mockResolvedValue({ count: 0 });
    await expect(resetPassword(resetLink(), "NewPassword1!")).rejects.toThrow(/Invalid or expired/);
  });

  it("neither a session, nor an e-mail link, nor an old kind of token resets a password", async () => {
    const old = jwt.sign({ userId: "u1" }, process.env.JWT_SECRET as string, { expiresIn: "15m" });
    for (const t of [generateToken("u1", "CLIENT"), signPurposeToken("verify-email", { userId: "u1" }, "1d"), old]) {
      await expect(resetPassword(t, "NewPassword1!")).rejects.toThrow(/Invalid or expired/);
    }
    expect(users.updateMany).not.toHaveBeenCalled();
  });

  it("a verification link signs in when it verifies the address, and not again", async () => {
    const link = signPurposeToken("verify-email", { userId: "u1" }, "1d");
    const first = await verifyEmail(link);
    expect(first.token).toBeTruthy();
    expect(first.user).not.toHaveProperty("password");

    users.findUnique.mockResolvedValue({ ...row, isVerified: true });
    const again = await verifyEmail(link);
    expect(again.token).toBeNull();
    expect(again.user).not.toHaveProperty("password");
  });

  it("a reset link or a session does not verify an address", async () => {
    for (const t of [resetLink(), generateToken("u1", "CLIENT")]) await expect(verifyEmail(t)).rejects.toThrow(/Invalid or expired/);
  });

  it("a link from an e-mail is not a session", async () => {
    for (const token of [resetLink(), signPurposeToken("verify-email", { userId: "u1" }, "1d")]) {
      const req = { cookies: {}, headers: { authorization: `Bearer ${token}` } } as unknown as AuthRequest;
      const next = jest.fn();
      await authenticate(req, {} as never, next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
      await optionalAuthenticate(req, {} as never, jest.fn());
      expect(req.user).toBeUndefined();
    }
  });
});
