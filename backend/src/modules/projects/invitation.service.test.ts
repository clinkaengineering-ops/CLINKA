import db from "../../config/db";
import { expireStaleInvitations, getProjectInvitations, respondToInvitation } from "./invitation.service";
import { INVITED_BID } from "./invitedBid";

jest.mock("../../config/db", () => {
  const f = () => jest.fn();
  const tx = {
    $executeRaw: f(),
    project: { findUnique: f(), findUniqueOrThrow: f(), updateMany: f() },
    projectInvitation: { findUnique: f(), findFirst: f(), findMany: f(), update: f(), updateMany: f() },
    invitationEvent: { create: f(), findFirst: f() },
    engineerProfile: { findUnique: f() },
    bid: { findFirst: f(), create: f(), deleteMany: f() },
    payment: { findUnique: f() },
    conversation: { upsert: f(), findUnique: f(), create: f(), update: f() },
  };
  return { __esModule: true, default: { ...tx, $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)) } };
});
jest.mock("../../utils/notifications", () => ({ createNotification: jest.fn() }));
jest.mock("../messages/ban.service", () => ({ assertUserNotBanned: jest.fn() }));

const m = db as unknown as Record<string, Record<string, jest.Mock>>;
const invitation = {
  id: 5, projectId: "p1", engineerId: "eng", clientId: "cli", status: "PENDING", expiresAt: new Date(Date.now() + 1e6),
  project: { id: "p1", title: "Villa" }, engineer: { name: "E" },
};

beforeEach(() => {
  jest.clearAllMocks();
  m.projectInvitation.findUnique.mockResolvedValue(invitation);
  m.projectInvitation.findMany.mockResolvedValue([]);
  m.projectInvitation.update.mockResolvedValue({ ...invitation, status: "ACCEPTED" });
  // no other engineer accepted; then the invitation just accepted
  m.projectInvitation.findFirst.mockReset().mockResolvedValueOnce(null).mockResolvedValue({ ...invitation, status: "ACCEPTED" });
  m.project.updateMany.mockResolvedValue({ count: 1 });
  m.project.findUniqueOrThrow.mockResolvedValue({ budget: 300 });
  m.engineerProfile.findUnique.mockResolvedValue({ id: 42 });
  m.bid.findFirst.mockResolvedValue(null);
});

describe("an engineer who accepts an invitation", () => {
  it("is the project's engineer everywhere: an accepted bid at the budget is written", async () => {
    await respondToInvitation("eng", 5, "ACCEPT");
    expect(m.project.updateMany).toHaveBeenCalledWith({ where: { id: "p1", status: "OPEN" }, data: { status: "AWAITING_PAYMENT" } });
    expect(m.bid.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ projectId: "p1", engineerId: 42, price: 300, status: "ACCEPTED", description: INVITED_BID }),
    });
  });

  it("cannot take a project whose client already chose someone", async () => {
    m.project.updateMany.mockResolvedValue({ count: 0 });
    await expect(respondToInvitation("eng", 5, "ACCEPT")).rejects.toThrow(/no longer open/);
    expect(m.bid.create).not.toHaveBeenCalled();
  });
});

describe("an accepted invitation the client did not pay within 7 days", () => {
  const stale = { ...invitation, status: "ACCEPTED", project: { title: "Villa" } };
  // the three lists asked for, in order: without a bid, expired, waiting for payment
  beforeEach(() => m.projectInvitation.findMany.mockReset().mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([stale]));

  it("reopens the project and takes back only the bid of the invitation", async () => {
    m.payment.findUnique.mockResolvedValue({ status: "PENDING", manualSubmissions: [] });
    await expireStaleInvitations();
    expect(m.project.updateMany).toHaveBeenCalledWith({ where: { id: "p1", status: "AWAITING_PAYMENT" }, data: { status: "OPEN" } });
    expect(m.bid.deleteMany).toHaveBeenCalledWith({ where: { projectId: "p1", status: "ACCEPTED", description: INVITED_BID } });
  });

  it("stays when the transfer is paid or waits for the admin to check it", async () => {
    m.payment.findUnique.mockResolvedValue({ status: "PENDING", manualSubmissions: [{ id: 1 }] });
    await expireStaleInvitations();
    expect(m.project.updateMany).not.toHaveBeenCalled();
  });
});

it("invitations accepted before the bid was written get theirs", async () => {
  m.projectInvitation.findMany.mockReset().mockResolvedValueOnce([{ projectId: "p1" }]).mockResolvedValue([]);
  m.projectInvitation.findFirst.mockReset().mockResolvedValue({ ...invitation, status: "ACCEPTED" });
  await expireStaleInvitations();
  expect(m.bid.create).toHaveBeenCalledTimes(1);
});

it("the client's list of invitations asks only for what the page shows of the engineer", async () => {
  m.project.findUnique.mockResolvedValue({ id: "p1", clientId: "cli" });
  await getProjectInvitations("cli", "p1");
  const { engineer } = m.projectInvitation.findMany.mock.calls[0][0].include;
  expect(Object.keys(engineer.select).sort()).toEqual(["avatarUrl", "id", "name", "profile"]);
});
