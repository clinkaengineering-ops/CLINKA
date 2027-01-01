import db from "../../config/db";
import ApiError from "../../utils/ApiError";
import { logSystemEvent } from "../../utils/auditLogger";
import { ensureWallet } from "../../utils/wallet";
import { netEngineerAmount, recordPaymentLedger } from "../../utils/paymentLedger";
import { notifyAdminsDisputeEscalated } from "../../utils/adminNotifications";

/**
 * Is there money that a dispute on this project can hold (or is holding)?
 * Yes while the payment is in escrow, or released with its wallet entry still alive.
 * No once it was refunded, or a dispute was already decided for the client (entry REJECTED).
 */
function hasDisputableMoney(payment: { status: string } | null, entry: { status: string } | null) {
  if (!payment) return false;
  if (payment.status === "FUNDED") return true;
  return payment.status === "RELEASED" && !!entry && entry.status !== "REJECTED";
}

export async function openDispute(clientId: string, projectId: string, reason: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      payment: true,
      disputes: { where: { status: { in: ["OPEN", "AWAITING_ENGINEER_FIX", "ESCALATED_TO_ADMIN"] } } },
    }
  });

  if (!project) throw new ApiError(404, "Project not found");
  if (project.clientId !== clientId) throw new ApiError(403, "Only the client can open a dispute");
  if (!project.deliveredAt || !project.disputeWindowClosesAt) {
    throw new ApiError(400, "Work has not been delivered yet");
  }

  const now = new Date();
  if (now > project.disputeWindowClosesAt) {
    throw new ApiError(400, "The dispute window has closed");
  }

  if (project.disputes.length > 0) {
    throw new ApiError(400, "An active dispute already exists for this project");
  }

  return db.$transaction(async (tx) => {
    // One at a time for a project: two at once each held the engineer's amount
    await tx.$executeRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
    const active = await tx.dispute.count({
      where: { projectId, status: { in: ["OPEN", "AWAITING_ENGINEER_FIX", "ESCALATED_TO_ADMIN"] } },
    });
    if (active > 0) throw new ApiError(409, "An active dispute already exists for this project");

    // A dispute with no money behind it can never be settled and blocks every withdrawal of the engineer
    const payment = project.payment
      ? await tx.payment.findUnique({ where: { id: project.payment.id } })
      : null;
    const heldEntry = payment
      ? await tx.walletTransaction.findFirst({ where: { relatedPaymentId: payment.id } })
      : null;
    if (project.status === "CANCELLED" || !hasDisputableMoney(payment, heldEntry)) {
      throw new ApiError(409, "This project has no payment that can be disputed");
    }

    // 1. Create the dispute
    const dispute = await tx.dispute.create({
      data: {
        projectId,
        openedById: clientId,
        reason,
        status: "AWAITING_ENGINEER_FIX",
      }
    });

    // 2. Pause the dispute window on the project and allow engineer to fix
    await tx.project.update({
      where: { id: projectId },
      data: { disputePausedAt: now, status: "REVISION_REQUESTED" }
    });

    // 3. Move funds to heldByDispute
    if (payment) {
      const netAmount = netEngineerAmount(payment.amountUsd, payment.commission);
      const profile = await tx.engineerProfile.findUnique({ where: { id: payment.engineerId } });
      const wallet = await ensureWallet(tx, profile!.userId);
      
      if (payment.status === "FUNDED") {
        // Move from escrow straight to heldByDispute
        const claimed = await tx.payment.updateMany({
          where: { id: payment.id, status: "FUNDED" },
          data: { status: "RELEASED" }
        });
        if (claimed.count === 0) throw new ApiError(409, "Payment was released or refunded concurrently");
        
        await recordPaymentLedger(tx, payment.id, [
          { type: "RELEASED", amount: netAmount, note: "Dispute opened — funds held" },
          { type: "PLATFORM_COMMISSION", amount: payment.commission, note: "Platform commission retained" },
        ]);

        await tx.wallet.update({
          where: { id: wallet.id },
          data: { heldByDispute: { increment: netAmount } }
        });
        
        await tx.walletTransaction.create({
          data: {
            walletId: wallet.id,
            amount: netAmount,
            type: "RELEASED",
            status: "PENDING",
            description: `Payment for "${project.title}" (HELD BY DISPUTE)`,
            availableAt: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000), // Far future, will be resolved
            relatedPaymentId: payment.id,
          }
        });
      } else {
        // Funds are already released, so they are either in PENDING or AVAILABLE
        const wt = heldEntry;
        
        if (wt) {
          if (wt.status === "PENDING") {
            await tx.wallet.update({
              where: { id: wallet.id },
              data: { pendingBalance: { decrement: netAmount }, heldByDispute: { increment: netAmount } }
            });
            // it must not mature while it is held: resolving the dispute sets the date again
            await tx.walletTransaction.update({
              where: { id: wt.id },
              data: { availableAt: new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000) }
            });
          } else if (wt.status === "AVAILABLE") {
            await tx.wallet.update({
              where: { id: wallet.id },
              data: { availableBalance: { decrement: netAmount }, heldByDispute: { increment: netAmount } }
            });
          }
        }
      }
    }

    // 4. Audit Log
    await logSystemEvent({
      actorId: clientId,
      actorRole: "CLIENT",
      action: "disputes.open",
      targetType: "Project",
      targetId: projectId.toString(),
      afterState: { disputeId: dispute.id, reason }
    } as any);

    // 5. Notify Engineer
    const paymentRecord = project.payment;
    if (paymentRecord) {
      const profile = await tx.engineerProfile.findUnique({ where: { id: paymentRecord.engineerId } });
      await tx.notification.create({
        data: {
          userId: profile!.userId,
          type: "DISPUTE_OPENED",
          title: "Dispute Opened",
          body: `The client has opened a dispute for "${project.title}". The review window is paused.`,
          link: `/engineer/projects/${project.id}`
        }
      });
    }

    return dispute;
  });
}

export async function resolveDispute(adminId: string, projectId: string, resolution: "ENGINEER" | "CLIENT", reason: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: {
      payment: true,
      disputes: { where: { status: { in: ["OPEN", "AWAITING_ENGINEER_FIX", "ESCALATED_TO_ADMIN"] } } },
    }
  });

  if (!project) throw new ApiError(404, "Project not found");
  const activeDispute = project.disputes[0];
  if (!activeDispute) throw new ApiError(400, "No active dispute for this project");

  return db.$transaction(async (tx) => {
    if (!project.payment) throw new ApiError(500, "No payment record found");

    if (typeof tx.$executeRaw === "function") {
      await tx.$executeRaw`SELECT id FROM "Payment" WHERE id = ${project.payment.id} FOR UPDATE`;
    }
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: project.payment.id } });
    const wt = await tx.walletTransaction.findFirst({ where: { relatedPaymentId: payment.id } });
    // opening a dispute releases the escrow into the held balance, so held money is always RELEASED here
    const holdsMoney = payment.status === "RELEASED" && hasDisputableMoney(payment, wt);

    const netAmount = netEngineerAmount(payment.amountUsd, payment.commission);
    const profile = await tx.engineerProfile.findUnique({ where: { id: payment.engineerId } });
    const wallet = await ensureWallet(tx, profile!.userId);

    // Database-atomic claim: claim the active dispute
    const disputeClaim = await tx.dispute.updateMany({
      where: {
        id: activeDispute.id,
        status: { in: ["OPEN", "AWAITING_ENGINEER_FIX", "ESCALATED_TO_ADMIN"] },
      },
      data: {
        status: resolution === "ENGINEER" ? "RESOLVED_ENGINEER" : "RESOLVED_CLIENT",
        resolvedAt: new Date(),
        resolvedById: adminId,
        resolutionNote: reason,
      },
    });

    if (disputeClaim.count === 0) {
      throw new ApiError(409, "Conflict: dispute was already resolved concurrently");
    }

    const availableAt = project.deliveredAt
      ? new Date(project.deliveredAt.getTime() + 7 * 24 * 60 * 60 * 1000)
      : new Date();
    const isAvailable = new Date() >= availableAt;

    // Decrement heldByDispute safely (enforcing non-negative balance).
    // An old dispute opened with no money behind it is only closed: no balance moves.
    const walletUpdate = !holdsMoney ? { count: 1 } : await tx.wallet.updateMany({
      where: {
        id: wallet.id,
        heldByDispute: { gte: netAmount },
      },
      data: {
        heldByDispute: { decrement: netAmount },
        ...(resolution === "ENGINEER"
          ? isAvailable
            ? { availableBalance: { increment: netAmount } }
            : { pendingBalance: { increment: netAmount } }
          : {}),
      },
    });

    if (walletUpdate.count === 0) {
      throw new ApiError(409, "Conflict: insufficient heldByDispute balance to resolve dispute");
    }

    if (!holdsMoney) {
      if (payment.status === "REFUNDED" || wt?.status === "REJECTED") {
        // opening it had brought a cancelled project back to "revision requested"
        await tx.project.update({
          where: { id: projectId },
          data: { status: "CANCELLED", disputePausedAt: null },
        });
      }
    } else if (resolution === "ENGINEER") {
      if (wt) {
        await tx.walletTransaction.update({
          where: { id: wt.id },
          data: { status: isAvailable ? "AVAILABLE" : "PENDING", availableAt },
        });
      }

      await tx.project.update({
        where: { id: projectId },
        data: { status: "COMPLETED" },
      });
    } else {
      if (wt) {
        await tx.walletTransaction.update({
          where: { id: wt.id },
          data: { status: "REJECTED" },
        });
      }
      // The client won: the money is owed back to them, so the payment and the project must say so
      const refunded = await tx.payment.updateMany({
        where: { id: payment.id, status: "RELEASED" },
        data: { status: "REFUNDED" },
      });
      if (refunded.count === 0) throw new ApiError(409, "Payment was already refunded concurrently");
      await recordPaymentLedger(tx, payment.id, [
        { type: "REFUNDED", amount: payment.amountUsd, note: "Dispute resolved for the client — full amount owed back" },
      ]);
      await tx.project.update({
        where: { id: projectId },
        data: { status: "CANCELLED", disputePausedAt: null },
      });
    }

    await logSystemEvent({
      actorId: adminId,
      actorRole: "ADMIN",
      action: "disputes.resolve",
      targetType: "Project",
      targetId: projectId.toString(),
      afterState: {
        resolution,
        reason,
        disputeId: activeDispute.id,
        heldAmount: holdsMoney ? netAmount : 0,
        refundOwedUsd: holdsMoney && resolution === "CLIENT" ? Number(payment.amountUsd) : 0,
      }
    } as any);

    // Notify Client and Engineer
    await tx.notification.createMany({
      data: [
        {
          userId: profile!.userId,
          type: "DISPUTE_RESOLVED",
          title: "Dispute Resolved",
          body: `The dispute for "${project.title}" has been resolved in favor of the ${resolution === "ENGINEER" ? "Engineer" : "Client"}.`,
          link: `/projects/${project.id}`
        },
        {
          userId: project.clientId,
          type: "DISPUTE_RESOLVED",
          title: "Dispute Resolved",
          body: `The dispute for "${project.title}" has been resolved in favor of the ${resolution === "ENGINEER" ? "Engineer" : "Client"}.`,
          link: `/projects/${project.id}`
        }
      ]
    });

    return activeDispute;
  });
}

export async function escalateDispute(actorId: string, actorRole: string, projectId: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: { 
      client: { select: { id: true, name: true, email: true } },
      payment: {
        include: {
          engineer: {
            include: {
              user: { select: { id: true, name: true, email: true } }
            }
          }
        }
      },
      disputes: { where: { status: { in: ["OPEN", "AWAITING_ENGINEER_FIX"] } } } 
    },
  });

  if (!project) throw new ApiError(404, "Project not found");

  const isClient = project.clientId === actorId;
  const isEngineer = project.payment?.engineer?.user?.id === actorId;
  const isAdmin = actorRole === "ADMIN";

  if (!isClient && !isEngineer && !isAdmin) {
    throw new ApiError(403, "You do not have permission to escalate this dispute");
  }

  const activeDispute = project.disputes[0];
  if (!activeDispute) throw new ApiError(400, "No active dispute eligible for escalation");

  const updatedDispute = await db.$transaction(async (tx) => {
    const updated = await tx.dispute.update({
      where: { id: activeDispute.id },
      data: { status: "ESCALATED_TO_ADMIN" }
    });

    await logSystemEvent({
      actorId: actorId ?? null,
      actorRole: actorId ? "CLIENT" : "SYSTEM",
      action: "disputes.escalate",
      targetType: "Project",
      targetId: projectId.toString(),
      afterState: { disputeId: activeDispute.id }
    } as any);

    // Notify Client and Engineer
    const payment = project.payment;
    if (payment) {
      const profile = await tx.engineerProfile.findUnique({ where: { id: payment.engineerId } });
      if (profile) {
        await tx.notification.createMany({
          data: [
            {
              userId: profile.userId,
              type: "DISPUTE_ESCALATED",
              title: "Dispute Escalated",
              body: `The dispute for "${project.title}" has been escalated to Admin.`,
              link: `/projects/${project.id}`
            },
            {
              userId: project.clientId,
              type: "DISPUTE_ESCALATED",
              title: "Dispute Escalated",
              body: `The dispute for "${project.title}" has been escalated to Admin.`,
              link: `/projects/${project.id}`
            }
          ]
        });
      }
    }

    return updated;
  });

  // Notify Admins via email and in-app notifications
  try {
    const engineerUser = project.payment?.engineer?.user;
    const amountStr = project.payment?.amountUsd
      ? `$${Number(project.payment.amountUsd).toFixed(2)}`
      : undefined;

    await notifyAdminsDisputeEscalated({
      disputeId: activeDispute.id,
      projectId: project.id,
      projectTitle: project.title,
      clientName: project.client?.name,
      clientEmail: project.client?.email,
      engineerName: engineerUser?.name,
      engineerEmail: engineerUser?.email,
      reason: activeDispute.reason,
      amount: amountStr,
      escalatedAt: new Date(),
    });
  } catch (err) {
    console.error("Failed to notify admins of dispute escalation:", err);
  }

  return updatedDispute;
}

export async function manualFreeze(adminId: string, engineerId: number, amount: number, reason: string) {
  const engineerProfile = await db.engineerProfile.findUnique({ where: { id: engineerId } });
  if (!engineerProfile) throw new ApiError(404, "Engineer not found");
  
  const engineerUserId = engineerProfile.userId;
  const wallet = await db.wallet.findUnique({ where: { userId: engineerUserId } });
  if (!wallet) throw new ApiError(404, "Engineer wallet not found");

  if (wallet.availableBalance.toNumber() + wallet.pendingBalance.toNumber() < amount) {
    throw new ApiError(400, "Insufficient combined available and pending balance to freeze");
  }

  return db.$transaction(async (tx) => {
    let remainingToFreeze = amount;
    
    // Freeze from available first, then pending
    const availableToFreeze = Math.min(wallet.availableBalance.toNumber(), remainingToFreeze);
    remainingToFreeze -= availableToFreeze;
    const pendingToFreeze = Math.min(wallet.pendingBalance.toNumber(), remainingToFreeze);
    
    await tx.wallet.update({
      where: { id: wallet.id },
      data: {
        availableBalance: { decrement: availableToFreeze },
        pendingBalance: { decrement: pendingToFreeze },
        heldByDispute: { increment: amount }
      }
    });

    await logSystemEvent({
      actorId: adminId,
      actorRole: "ADMIN",
      action: "wallet.manual_freeze",
      targetType: "Wallet",
      targetId: wallet.id.toString(),
      afterState: { amount, reason }
    } as any);

    // Notify Engineer
    await tx.notification.create({
      data: {
        userId: engineerUserId,
        type: "MANUAL_FREEZE",
        title: "Funds Frozen",
        body: `An amount of $${amount} has been frozen in your wallet by Admin. Reason: ${reason}`,
        link: `/engineer/escrow`
      }
    });

    return { frozenAmount: amount, reason };
  });
}
