/**
 * Freezing a part of an engineer's balance by hand, and giving it back.
 *
 * Earnings still in their 7 days are rows that mature for their own amount. A freeze that lowered only the wallet's total
 * was undone when those rows matured: the frozen money came back, or the balance went below zero and the page stopped
 * working. So what is frozen is taken out of the rows too, and the audit record keeps from where: the release puts every
 * part back where it was.
 */
import db from "../../config/db";
import ApiError from "../../utils/ApiError";
import { roundMoney, settleMaturedWalletTransactions, lockWalletForUpdate } from "../../utils/wallet";

const FREEZE = "wallet.manual_freeze";
const RELEASE = "wallet.manual_unfreeze";

interface FreezeRecord {
  amount: number;
  reason: string;
  fromAvailable: number;
  fromPending: { transactionId: number; amount: number }[];
}
const recorded = (state: unknown): FreezeRecord | null => {
  const s = state as Partial<FreezeRecord> | null;
  return s && typeof s.amount === "number" && typeof s.fromAvailable === "number" && Array.isArray(s.fromPending) ? (s as FreezeRecord) : null;
};

export async function manualFreeze(adminId: string, engineerId: number, amount: number, reason: string) {
  const wanted = roundMoney(Number(amount));
  if (!Number.isFinite(wanted) || wanted <= 0) throw new ApiError(400, "The amount to freeze must be more than zero");

  const engineer = await db.engineerProfile.findUnique({ where: { id: engineerId } });
  if (!engineer) throw new ApiError(404, "Engineer not found");
  const userId = engineer.userId;
  if (!(await db.wallet.findUnique({ where: { userId } }))) throw new ApiError(404, "Engineer wallet not found");

  return db.$transaction(async (tx) => {
    // the wallet is locked here, and what has matured is counted as available before anything is taken
    const { wallet } = await settleMaturedWalletTransactions(tx, userId);
    const available = Number(wallet.availableBalance), pending = Number(wallet.pendingBalance);
    if (roundMoney(available + pending) < wanted) {
      throw new ApiError(400, "Insufficient combined available and pending balance to freeze");
    }

    const fromAvailable = roundMoney(Math.min(available, wanted));
    const pendingPart = roundMoney(wanted - fromAvailable);
    const fromPending: FreezeRecord["fromPending"] = [];
    if (pendingPart > 0) {
      const rows = await tx.walletTransaction.findMany({
        where: { walletId: wallet.id, status: "PENDING" },
        select: { id: true, amount: true, availableAt: true },
      });
      // the earnings that would be paid last are frozen first
      rows.sort((a, b) => (b.availableAt?.getTime() ?? Infinity) - (a.availableAt?.getTime() ?? Infinity) || b.id - a.id);
      let left = pendingPart;
      for (const row of rows) {
        const part = roundMoney(Math.min(left, Number(row.amount)));
        if (part <= 0) continue;
        fromPending.push({ transactionId: row.id, amount: part });
        await tx.walletTransaction.update({ where: { id: row.id }, data: { amount: { decrement: part } } });
        left = roundMoney(left - part);
        if (left <= 0) break;
      }
      if (left > 0) throw new ApiError(409, "The pending balance does not match its transactions: nothing was frozen");
    }

    await tx.wallet.update({
      where: { id: wallet.id },
      data: {
        availableBalance: { decrement: fromAvailable },
        pendingBalance: { decrement: pendingPart },
        heldByDispute: { increment: wanted },
      },
    });
    // in the same transaction: without this record the money could not be given back
    const record = await tx.systemAuditLog.create({
      data: {
        actorId: adminId,
        actorRole: "ADMIN",
        action: FREEZE,
        targetType: "Wallet",
        targetId: String(wallet.id),
        afterState: { amount: wanted, reason, fromAvailable, fromPending },
      },
    });
    await tx.notification.create({
      data: {
        userId,
        type: "MANUAL_FREEZE",
        title: "Funds Frozen",
        body: `An amount of $${wanted} has been frozen in your wallet by Admin. Reason: ${reason}`,
        link: `/engineer/escrow`,
      },
    });
    return { freezeId: record.id, frozenAmount: wanted, reason };
  });
}

/** Gives a frozen amount back: what was available is available, what was waiting for its 7 days waits for them still. */
export async function releaseFreeze(adminId: string, freezeId: number, reason: string) {
  const freeze = await db.systemAuditLog.findUnique({ where: { id: freezeId } });
  if (!freeze || freeze.action !== FREEZE) throw new ApiError(404, "Freeze not found");
  const record = recorded(freeze.afterState);
  if (!record) throw new ApiError(409, "This freeze was made before its source was recorded: it needs a manual review");
  const owner = await db.wallet.findUnique({ where: { id: Number(freeze.targetId) } });
  if (!owner) throw new ApiError(404, "Engineer wallet not found");

  return db.$transaction(async (tx) => {
    const wallet = await lockWalletForUpdate(tx, owner.userId);
    // read after the lock: two clicks give the money back once
    if ((await releasedIds(tx, [freeze.targetId])).has(freezeId)) throw new ApiError(409, "This freeze has already been released");

    let toAvailable = record.fromAvailable, toPending = 0;
    for (const part of record.fromPending) {
      const row = await tx.walletTransaction.findUnique({ where: { id: part.transactionId } });
      if (!row || row.status === "REJECTED") throw new ApiError(409, "The earnings this was frozen from were refunded to the client: it needs a manual review");
      await tx.walletTransaction.update({ where: { id: row.id }, data: { amount: { increment: part.amount } } });
      if (row.status === "PENDING") toPending = roundMoney(toPending + part.amount);
      else toAvailable = roundMoney(toAvailable + part.amount);
    }
    const moved = await tx.wallet.updateMany({
      where: { id: wallet.id, heldByDispute: { gte: record.amount } },
      data: {
        heldByDispute: { decrement: record.amount },
        availableBalance: { increment: toAvailable },
        pendingBalance: { increment: toPending },
      },
    });
    if (moved.count === 0) throw new ApiError(409, "The held balance is less than this freeze: it needs a manual review");

    await tx.systemAuditLog.create({
      data: {
        actorId: adminId,
        actorRole: "ADMIN",
        action: RELEASE,
        targetType: "Wallet",
        targetId: freeze.targetId,
        afterState: { freezeId, amount: record.amount, reason, toAvailable, toPending },
      },
    });
    await tx.notification.create({
      data: {
        userId: owner.userId,
        type: "MANUAL_UNFREEZE",
        title: "Funds Released",
        body: `The frozen amount of $${record.amount} has been returned to your wallet.`,
        link: `/engineer/escrow`,
      },
    });
    return { freezeId, releasedAmount: record.amount, toAvailable, toPending };
  });
}

async function releasedIds(client: Pick<typeof db, "systemAuditLog">, walletIds: string[]): Promise<Set<number>> {
  const rows = await client.systemAuditLog.findMany({ where: { action: RELEASE, targetId: { in: walletIds } }, select: { afterState: true } });
  return new Set(rows.map((r) => (r.afterState as { freezeId?: number } | null)?.freezeId).filter((v): v is number => typeof v === "number"));
}

/** The freezes still standing, the newest first. */
export async function listActiveFreezes() {
  const rows = await db.systemAuditLog.findMany({ where: { action: FREEZE }, orderBy: { id: "desc" }, take: 200 });
  const wallets = [...new Set(rows.map((r) => r.targetId))];
  const [gone, owners] = await Promise.all([
    releasedIds(db, wallets),
    db.wallet.findMany({ where: { id: { in: wallets.map(Number) } }, select: { id: true, user: { select: { name: true, email: true } } } }),
  ]);
  const ownerOf = new Map(owners.map((w) => [String(w.id), w.user]));
  return rows.filter((r) => !gone.has(r.id)).map((r) => {
    const s = r.afterState as { amount?: number; reason?: string } | null, user = ownerOf.get(r.targetId);
    return { id: r.id, at: r.timestamp, amount: Number(s?.amount ?? 0), reason: s?.reason ?? "", engineer: user?.name ?? "", email: user?.email ?? "", releasable: !!recorded(r.afterState) };
  });
}
