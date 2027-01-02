/**
 * Service rules that were broken once (audit of January 2027: PL-11, 16, 18, 19, 20, 22, 24, 25, 28). The real code runs on
 * small stand-ins for the database and for the files' store.
 */
import type { Response } from "express";
import jwt from "jsonwebtoken";
import cloudinary from "../../config/cloudinary";
import db from "../../config/db";
import { deleteUploadFile, getAuthenticatedCloudinaryDownloadUrl } from "../../config/upload";
import { authenticate, optionalAuthenticate, type AuthRequest } from "../../middlewares/auth.middleware";
import { logSystemEvent } from "../../utils/auditLogger";
import { sendBrandedEmail } from "../../utils/sendEmail";
import { converterEnv, converterUser } from "../cad/cad.service";
import { formatUsd, maskAccount } from "../payments/payments.service";
import { deleteProject, getProjectById } from "../projects/project.service";
import { rejectRequest } from "../structural/structural.service";
import { updateManualPaymentSettingsController } from "./admin.finance.controller";
import { impersonateUser } from "./admin.service";

jest.mock("../../config/db", () => ({ __esModule: true, default: {} }));
jest.mock("../../utils/auditLogger", () => ({ logSystemEvent: jest.fn() }));
jest.mock("../../utils/sendEmail", () => ({ sendBrandedEmail: jest.fn() }));
jest.mock("../../utils/adminNotifications", () => ({ getAdminEmailRecipients: jest.fn().mockResolvedValue(["admin@example.test"]) }));
jest.mock("../messages/ban.service", () => ({ assertUserNotBanned: jest.fn(), isUserBanned: jest.fn(), bannedUserMessage: jest.fn() }));

const m = db as any;
const SECRET = "service-rules-test";
beforeEach(() => {
  jest.clearAllMocks();
  process.env.JWT_SECRET = SECRET;
  for (const k of Object.keys(m)) delete m[k];
});

const enter = async (how: typeof authenticate, token: string, method = "GET", originalUrl = "/api/users/me") => {
  const req = { cookies: { token }, headers: {}, method, originalUrl } as unknown as AuthRequest;
  const res = { cookie: jest.fn() } as unknown as Response, next = jest.fn();
  await how(req, res, next);
  return { req, res, error: next.mock.calls[0][0] as { statusCode?: number } | undefined };
};
const session = (claims: object, left = 60) => {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign({ iat: now - 1000, exp: now + left, ...claims }, SECRET);
};

describe("sessions", () => {
  it("PL-20: an administrator whose role was taken away is out at the next request", async () => {
    const token = session({ userId: "a", role: "ADMIN" });
    m.user = { findUnique: jest.fn().mockResolvedValue({ role: "CLIENT" }) };
    expect((await enter(authenticate, token)).error).toMatchObject({ statusCode: 401 });
    expect((await enter(optionalAuthenticate, token)).req.user).toBeUndefined();
    m.user.findUnique.mockResolvedValue({ role: "ADMIN" });
    expect((await enter(authenticate, token)).error).toBeUndefined();
  });

  it("PL-19: an administrator inside a user's account is not renewed, and moves no money", async () => {
    m.user = { findUnique: jest.fn().mockResolvedValue({ id: "u", role: "CLIENT", password: "x" }) };
    const { token } = await impersonateUser("u", "admin-1");
    expect(jwt.decode(token)).toMatchObject({ userId: "u", role: "CLIENT", actingAdminId: "admin-1" });

    const late = session({ userId: "u", role: "CLIENT", actingAdminId: "admin-1" });
    const read = await enter(authenticate, late);
    expect(read.error).toBeUndefined();
    expect(read.res.cookie).not.toHaveBeenCalled();
    for (const url of ["/api/payments/5/release", "/api/payments/withdraw?x=1", "/api/disputes/open", "/api/projects/p1/approve"]) {
      expect((await enter(authenticate, late, "POST", url)).error).toMatchObject({ statusCode: 403 });
    }
    expect((await enter(authenticate, late, "GET", "/api/payments/my")).error).toBeUndefined();
    // the user himself is renewed, and pays
    const own = await enter(authenticate, session({ userId: "u", role: "CLIENT" }), "POST", "/api/payments/5/release");
    expect(own.error).toBeUndefined();
    expect(own.res.cookie).toHaveBeenCalled();
  });
});

describe("what a project's page tells whom", () => {
  const receipt = { id: 1, status: "PENDING", proofUrl: "https://files.test/receipt.jpg", transferReference: "TR-77" };
  const project = () => ({
    id: "p", clientId: "client", status: "IN_PROGRESS", progressNote: "half the sheets are done",
    bids: [{ status: "ACCEPTED", description: "d", engineer: { user: { id: "engineer" } } }],
    payment: { id: 9, status: "PENDING", manualSubmissions: [receipt] }, submissions: [],
  });
  beforeEach(() => { m.project = { findUnique: jest.fn().mockImplementation(async () => project()) }; });

  it("PL-18: the engineer learns that a transfer is under review, and nothing of the client's receipt", async () => {
    const seen = await getProjectById("p", "engineer", "ENGINEER");
    expect(seen.payment?.manualSubmissions).toEqual([{ status: "PENDING" }]);
    expect((await getProjectById("p", "client", "CLIENT")).payment?.manualSubmissions).toEqual([receipt]);
  });

  it("PL-25: the engineer's progress note is for the two people in the deal", async () => {
    expect((await getProjectById("p", "client", "CLIENT")).progressNote).toBe("half the sheets are done");
    expect((await getProjectById("p")).progressNote).toBeNull();
  });

  it("PL-28: a project with offers is refused with a reason, not a server error", async () => {
    m.project.findUnique.mockResolvedValue({ id: "p", clientId: "client", status: "OPEN" });
    m.projectDeliverable = { findMany: jest.fn().mockResolvedValue([]) };
    m.project.delete = jest.fn().mockRejectedValue(Object.assign(new Error("Foreign key constraint violated"), { code: "P2003" }));
    await expect(deleteProject("client", "p")).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("administration", () => {
  it("PL-22: a change of the accounts clients transfer to is written down with both values, and mailed without numbers", async () => {
    const before = { bankAccounts: [{ iban: "EG11" }] }, after = { bankAccounts: [{ iban: "EG99" }] };
    m.platformSettings = { findFirst: jest.fn().mockResolvedValue({ id: 1, manualPaymentSettings: before }), update: jest.fn().mockResolvedValue({ id: 1, manualPaymentSettings: after }) };
    const res = { json: jest.fn() } as unknown as Response, next = jest.fn();
    await updateManualPaymentSettingsController({ body: { manualPaymentSettings: after }, user: { userId: "admin-1", role: "ADMIN" } } as any, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(logSystemEvent).toHaveBeenCalledWith(expect.objectContaining({ actorId: "admin-1", action: "admin.receiving_accounts_changed", beforeState: before, afterState: after }));
    expect(sendBrandedEmail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify((sendBrandedEmail as jest.Mock).mock.calls)).not.toContain("EG99");

    await updateManualPaymentSettingsController({ body: { manualPaymentSettings: { bankAccounts: "EG99" } } } as any, res, next);
    expect(next).toHaveBeenCalledTimes(1); // refused: not a list
    expect(m.platformSettings.update).toHaveBeenCalledTimes(1);
  });

  it("PL-16: a plan activated a moment ago is not turned to rejected", async () => {
    m.structuralSubscription = { findUnique: jest.fn().mockResolvedValue({ id: 1, status: "PENDING" }), updateMany: jest.fn().mockResolvedValue({ count: 0 }) };
    await expect(rejectRequest(1, "admin-1")).rejects.toMatchObject({ statusCode: 409 });
    expect(m.structuralSubscription.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 1, status: "PENDING" } }));
  });

  it("PL-28: an amount is written as an amount, and an account by its last four", () => {
    expect(formatUsd(512.345)).toBe("$512.35");
    expect(maskAccount("EG38 0019 0005 0000 0000 2631 8000 2")).toBe("•••• 0002");
    expect(maskAccount("123")).toBe("••••");
    expect(maskAccount(undefined)).toBe("N/A");
  });
});

describe("files", () => {
  it("PL-24: the converter is given no secret of the server", () => {
    expect(converterEnv({ PATH: "/bin", TEMP: "/tmp", DATABASE_URL: "postgres://secret", JWT_SECRET: "s", ANTHROPIC_API_KEY: "k" } as never)).toEqual({ PATH: "/bin", TEMP: "/tmp" });
  });

  it("PL-11: a private file saved under its signed address is opened and deleted; another signature is refused", async () => {
    cloudinary.config({ cloud_name: "test-cloud", api_key: "1", api_secret: "secret" });
    const plain = "https://res.cloudinary.com/test-cloud/raw/authenticated/v12/documents/abc.pdf";
    const signed = getAuthenticatedCloudinaryDownloadUrl(plain);
    expect(signed).toContain("/s--");
    expect(getAuthenticatedCloudinaryDownloadUrl(signed)).toBe(signed);
    expect(() => getAuthenticatedCloudinaryDownloadUrl(signed.replace("abc.pdf", "other.pdf"))).toThrow(/signature/i);

    const destroy = jest.spyOn(cloudinary.uploader, "destroy").mockResolvedValue({ result: "ok" } as never);
    await deleteUploadFile(signed);
    expect(destroy).toHaveBeenCalledWith("documents/abc.pdf", expect.objectContaining({ resource_type: "raw", type: "authenticated" }));
  });
});

describe("PL-24: who the converter runs as", () => {
  it("on a server that is root, as a user who owns nothing; elsewhere as the site does", () => {
    expect(converterUser(0)).toEqual({ uid: 65534, gid: 65534 });
    expect(converterUser(1000)).toEqual({});
    expect(converterUser(undefined)).toEqual(process.getuid?.() === 0 ? { uid: 65534, gid: 65534 } : {});
  });
});
