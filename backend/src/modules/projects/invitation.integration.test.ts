import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import db from "../../config/db";
import { settleMaturedWalletTransactions } from "../../utils/wallet";
import { openDispute } from "../disputes/disputes.service";
import { initiateProjectCheckout } from "../payments/payments.service";
import { expireStaleInvitations, getProjectInvitations, respondToInvitation } from "./invitation.service";
import { updateProjectProgress } from "./project.workflow.service";

const DAY = 24 * 60 * 60 * 1000;

describe("Invited engineers and matured earnings (Real PostgreSQL)", () => {
  const stamp = Date.now();
  const projects: string[] = [];
  let client: string, engineers: string[], profiles: number[];

  const account = (name: string, role: "CLIENT" | "ENGINEER") =>
    db.user.create({ data: { email: `${name}_${stamp}@test.com`, password: "secret-hash", name, role } });
  const project = async (data: { status?: "OPEN" | "IN_PROGRESS" | "COMPLETED"; deliveredAt?: Date; disputeWindowClosesAt?: Date } = {}) => {
    const p = await db.project.create({
      data: { clientId: client, title: "Invited project", description: "Integration test", budget: 300, serviceType: "DESIGN", status: "OPEN", ...data },
    });
    projects.push(p.id);
    return p.id;
  };
  const invite = (projectId: string, engineerId: string) =>
    db.projectInvitation.create({ data: { projectId, engineerId, clientId: client, expiresAt: new Date(Date.now() + DAY) } });

  before(async () => {
    client = (await account("inv_client", "CLIENT")).id;
    engineers = [(await account("inv_eng_a", "ENGINEER")).id, (await account("inv_eng_b", "ENGINEER")).id];
    profiles = [];
    for (const userId of engineers) profiles.push((await db.engineerProfile.create({ data: { userId, specialty: "CIVIL" } })).id);
  });

  after(async () => {
    const users = [client, ...engineers], inProjects = { projectId: { in: projects } };
    await db.dispute.deleteMany({ where: inProjects });
    await db.paymentLedgerEntry.deleteMany({ where: { payment: inProjects } });
    await db.payment.deleteMany({ where: inProjects });
    await db.conversation.deleteMany({ where: inProjects });
    await db.bid.deleteMany({ where: inProjects });
    await db.invitationEvent.deleteMany({ where: { invitation: inProjects } });
    await db.projectInvitation.deleteMany({ where: inProjects });
    await db.project.deleteMany({ where: { id: { in: projects } } });
    await db.wallet.deleteMany({ where: { userId: { in: users } } });
    await db.notification.deleteMany({ where: { userId: { in: users } } });
    await db.systemAuditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.engineerProfile.deleteMany({ where: { id: { in: profiles } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
  });

  it("two engineers accept at once: one gets the project, and can work on it once it is paid", async () => {
    const id = await project();
    const [a, b] = [await invite(id, engineers[0]), await invite(id, engineers[1])];
    const results = await Promise.allSettled([
      respondToInvitation(engineers[0], a.id, "ACCEPT"),
      respondToInvitation(engineers[1], b.id, "ACCEPT"),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const won = results.findIndex((r) => r.status === "fulfilled");

    const accepted = await db.bid.findMany({ where: { projectId: id, status: "ACCEPTED" } });
    assert.equal(accepted.length, 1);
    assert.equal(accepted[0].engineerId, profiles[won]);
    assert.equal(accepted[0].price.toNumber(), 300);

    await db.project.update({ where: { id }, data: { status: "IN_PROGRESS" } });
    await updateProjectProgress(engineers[won], id, { note: "Work started" });

    const list = await getProjectInvitations(client, id);
    assert.ok(list.length === 2 && list.every((i) => !("password" in i.engineer) && !("email" in i.engineer)));
  });

  it("not paid in 7 days: open again without the invitation's bid; with a transfer in review: left alone", async () => {
    const ids = [await project(), await project()];
    for (const id of ids) {
      const inv = await invite(id, engineers[0]);
      await respondToInvitation(engineers[0], inv.id, "ACCEPT");
      await db.$executeRaw`UPDATE "ProjectInvitation" SET "updatedAt" = NOW() - INTERVAL '8 days' WHERE id = ${inv.id}`;
    }
    await db.payment.create({
      data: { projectId: ids[1], clientId: client, engineerId: profiles[0], amountUsd: 300, commission: 30, status: "FUNDED" },
    });
    await expireStaleInvitations();
    assert.equal((await db.project.findUniqueOrThrow({ where: { id: ids[0] } })).status, "OPEN");
    assert.equal(await db.bid.count({ where: { projectId: ids[0] } }), 0);
    assert.equal((await db.project.findUniqueOrThrow({ where: { id: ids[1] } })).status, "AWAITING_PAYMENT");
    // a paid project's checkout cannot be opened again
    await assert.rejects(() => initiateProjectCheckout(client, ids[1], {}), /already funded/);
  });

  it("earnings of 100 and 50 read by two requests at once become 150, once", async () => {
    const wallet = await db.wallet.create({ data: { userId: engineers[1], pendingBalance: 150 } });
    const past = new Date(Date.now() - DAY);
    await db.walletTransaction.createMany({
      data: [100, 50].map((amount) => ({ walletId: wallet.id, amount, type: "RELEASED" as const, status: "PENDING" as const, availableAt: past })),
    });
    await Promise.all([1, 2].map(() => db.$transaction((tx) => settleMaturedWalletTransactions(tx, engineers[1]))));
    const now = await db.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    assert.equal(now.availableBalance.toNumber(), 150);
    assert.equal(now.pendingBalance.toNumber(), 0);
  });

  it("a dispute opened twice at once holds the amount once, and what is held does not become available", async () => {
    const id = await project({ status: "COMPLETED", deliveredAt: new Date(Date.now() - DAY), disputeWindowClosesAt: new Date(Date.now() + DAY) });
    const payment = await db.payment.create({
      data: { projectId: id, clientId: client, engineerId: profiles[0], amountUsd: 300, commission: 30, status: "RELEASED" },
    });
    const wallet = await db.wallet.upsert({
      where: { userId: engineers[0] },
      create: { userId: engineers[0], pendingBalance: 270 },
      update: { pendingBalance: 270, availableBalance: 0, heldByDispute: 0 },
    });
    await db.walletTransaction.create({
      data: { walletId: wallet.id, amount: 270, type: "RELEASED", status: "PENDING", availableAt: new Date(Date.now() + DAY), relatedPaymentId: payment.id },
    });
    const opened = await Promise.allSettled([openDispute(client, id, "First"), openDispute(client, id, "Second")]);
    assert.equal(opened.filter((r) => r.status === "fulfilled").length, 1);

    await db.$transaction((tx) => settleMaturedWalletTransactions(tx, engineers[0], new Date(Date.now() + 3 * DAY)));
    const now = await db.wallet.findUniqueOrThrow({ where: { id: wallet.id } });
    assert.deepEqual([now.heldByDispute, now.pendingBalance, now.availableBalance].map(Number), [270, 0, 0]);
  });
});
