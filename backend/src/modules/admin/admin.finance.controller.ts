import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import db from "../../config/db";
import ApiError from "../../utils/ApiError";
import ApiResponse from "../../utils/ApiResponse";
import { netEngineerAmount } from "../../utils/paymentLedger";
import { trail } from "../../utils/adminTrail";
import { getAdminEmailRecipients } from "../../utils/adminNotifications";
import { sendBrandedEmail } from "../../utils/sendEmail";

// ─── OVERVIEW METRICS ────────────────────────────────────────────────────────

export async function getFinanceOverviewController(req: Request, res: Response, next: NextFunction) {
  try {
    const [
      totalPaymentsResult,
      pendingManualPayments,
      pendingWithdrawals,
      failedTransactions
    ] = await Promise.all([
      db.payment.aggregate({
        // Received and not given back. From the payments, not the ledger: the ledger writes the commission
        // once when the escrow is funded and again when it is released, so its sum was double.
        _count: { id: true },
        _sum: { amountUsd: true, commission: true },
        where: { status: { in: ["FUNDED", "RELEASED"] } }
      }),
      db.manualPaymentSubmission.count({ where: { status: "PENDING" } }),
      db.withdrawalRequest.count({ where: { status: "PENDING_REVIEW" } }),
      db.withdrawalRequest.count({ where: { status: { in: ["FAILED_NEEDS_MANUAL_REVIEW", "FAILED", "REJECTED"] } } })
    ]);

    const received = Number(totalPaymentsResult._sum.amountUsd ?? 0);
    const commission = Number(totalPaymentsResult._sum.commission ?? 0);

    res.json(ApiResponse(200, "Finance overview retrieved", {
      totalPayments: totalPaymentsResult._count.id,
      totalMoneyReceived: received,
      pendingManualPayments,
      pendingWithdrawals,
      totalPlatformCommissions: commission,
      totalEngineerEarnings: netEngineerAmount(received, commission),
      failedTransactions
    }));
  } catch (err) {
    next(err);
  }
}

// ─── UNIFIED TRANSACTIONS LEDGER ─────────────────────────────────────────────

export async function getUnifiedTransactionsController(req: Request, res: Response, next: NextFunction) {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 50;
    const skip = (page - 1) * limit;

    // A true unified ledger in SQL would require a UNION view.
    // For Prisma, we can query PaymentLedgerEntry, WalletTransaction, and WithdrawalRequest, 
    // then merge and sort them in JS for simplicity, though this limits robust pagination if datasets are huge.
    // Since this is an admin tool, we'll fetch recent records from each and merge them.
    
    const [ledgerEntries, walletTxs, withdrawals] = await Promise.all([
      db.paymentLedgerEntry.findMany({
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { payment: { include: { project: true, client: { omit: { password: true } }, engineer: { include: { user: { omit: { password: true } } } } } } }
      }),
      db.walletTransaction.findMany({
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { wallet: { include: { user: { omit: { password: true } } } } }
      }),
      db.withdrawalRequest.findMany({
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: { user: { omit: { password: true } } }
      })
    ]);

    const unified: any[] = [];

    for (const l of ledgerEntries) {
      unified.push({
        id: `L-${l.id}`,
        date: l.createdAt,
        type: l.type,
        reference: l.paymentId ? `PAY-${l.paymentId}` : null,
        user: l.payment.client.name,
        amount: l.amount,
        currency: "USD",
        status: "COMPLETED",
        note: l.note
      });
    }

    for (const w of walletTxs) {
      unified.push({
        id: `W-${w.id}`,
        date: w.createdAt,
        type: w.type,
        reference: w.relatedPaymentId ? `PAY-${w.relatedPaymentId}` : w.relatedWithdrawalId ? `WD-${w.relatedWithdrawalId}` : null,
        user: w.wallet.user.name,
        amount: w.amount,
        currency: "USD",
        status: w.status,
        note: w.description
      });
    }

    for (const wr of withdrawals) {
      unified.push({
        id: `WD-${wr.id}`,
        date: wr.createdAt,
        type: "PAYOUT",
        reference: wr.externalReference || wr.paymobTransactionId || null,
        user: wr.user.name,
        amount: wr.amount,
        currency: wr.currency,
        status: wr.status,
        note: wr.method
      });
    }

    unified.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    // Slice for pagination (simulated)
    const paginated = unified.slice(0, limit);

    res.json(ApiResponse(200, "Transactions retrieved", paginated));
  } catch (err) {
    next(err);
  }
}

// ─── MANUAL PAYMENT SETTINGS ─────────────────────────────────────────────────

export async function getManualPaymentSettingsController(req: Request, res: Response, next: NextFunction) {
  try {
    let settings = await db.platformSettings.findFirst();
    if (!settings) {
      settings = await db.platformSettings.create({ data: { platformFeePercent: 10 } });
    }
    res.json(ApiResponse(200, "Manual payment settings retrieved", settings.manualPaymentSettings || {}));
  } catch (err) {
    next(err);
  }
}

/** The accounts clients transfer to: lists of accounts, and switches. Anything else in the body is refused. */
export const receivingAccountsSchema = z
  .record(z.string(), z.unknown())
  .refine((v) => ["bankAccounts", "instapayAccounts", "walletAccounts"].every((k) => v[k] === undefined || (Array.isArray(v[k]) && (v[k] as unknown[]).every((a) => a !== null && typeof a === "object" && !Array.isArray(a)))), "Accounts must be lists")
  .refine((v) => JSON.stringify(v).length <= 50_000, "Too large");

/** A stolen admin session could turn every payment elsewhere: the administrators hear of the change at once. No account number is in it. */
async function tellReceivingAccountsChanged() {
  try {
    const to = await getAdminEmailRecipients();
    if (!to.length) return;
    const text = "The accounts clients transfer money to were changed on the admin page. If none of you did this, sign every administrator out and change the passwords now.";
    await sendBrandedEmail({ to, subject: "CLINKA: the receiving accounts were changed", html: `<p>${text}</p>`, text });
  } catch (error) {
    console.warn("Failed to send the receiving accounts e-mail:", error instanceof Error ? error.message : "Unknown error");
  }
}

export async function updateManualPaymentSettingsController(req: Request, res: Response, next: NextFunction) {
  try {
    const manualPaymentSettings = receivingAccountsSchema.parse(req.body?.manualPaymentSettings) as object;
    let settings = await db.platformSettings.findFirst();
    const before = settings?.manualPaymentSettings ?? null;
    
    if (!settings) {
      settings = await db.platformSettings.create({ 
        data: { platformFeePercent: 10, manualPaymentSettings } 
      });
    } else {
      settings = await db.platformSettings.update({
        where: { id: settings.id },
        data: { manualPaymentSettings }
      });
    }
    
    // where clients send their money: the log keeps both, and every administrator is told
    if (JSON.stringify(before) !== JSON.stringify(settings.manualPaymentSettings)) {
      await trail(req, "admin.receiving_accounts_changed", "PlatformSettings", settings.id, before, settings.manualPaymentSettings);
      await tellReceivingAccountsChanged();
    }

    res.json(ApiResponse(200, "Manual payment settings updated", settings.manualPaymentSettings));
  } catch (err) {
    next(err);
  }
}
