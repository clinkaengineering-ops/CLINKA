import db from "../../config/db";
import type { Prisma } from "../../generated/prisma/client";
import { sanitizeWithdrawalForEngineer } from "../payouts/payout.presenter";
import { exchangeRateService } from "../exchange-rate";
import { PaymobProvider } from "./providers/paymob.provider";
import { BALANCE_HELD_STATUSES } from "../payouts/payout.state";
import { getClientUrl } from "../../config/clientUrl";
import {
  buildPaymobCheckoutUrl,
  getPaymobConfig,
  getPaymobPayoutConfig,
  isPaymobPayoutConfigured,
} from "../../config/paymob";

import ApiError from "../../utils/ApiError";
import {
  createPaymobIntention,
  listConfiguredPaymobMethods,
} from "./paymob.api";
import {
  fetchPaymobTransactionById,
  inquirePaymobTransactionByMerchantOrderId,
  inquirePaymobTransactionByOrderId,
  validatePaymobTransactionForPayment,
} from "./paymob.inquiry";
import {
  parsePaymobSpecialReference,
  verifyPaymobTransactionHmac,
  type PaymobTransactionObject,
} from "./paymob.webhook";
import {
  collectGatewayIds,
  parseCheckoutReturnQuery,
} from "./checkoutReturnQuery";
import {
  getLegacyReservedWithdrawalAmount,
} from "../payouts/payout.service";
import {
  // CreateWithdrawalRequestInput, // OLD_WITHDRAWAL: commented out for auto-withdrawal
  AutoWithdrawalInput,
  InitiateCheckoutInput,
  paymobWebhookSchema,
  type VerifyCheckoutReturnInput,
} from "./payments.validation";
import {
  netEngineerAmount,
  recordPaymentLedger,
} from "../../utils/paymentLedger";
import { isReviewableStatus } from "../projects/project.status";
import transporter from "../../config/mailer";
import {
  getEmailFrom,
  withdrawalNotificationEmailHtml,
} from "../../utils/emailTemplate";
import { getAdminEmailRecipients } from "../../utils/adminNotifications";
import {
  ensureWallet,
  settleMaturedWalletTransactions,
  walletHoldReleaseDate,
} from "../../utils/wallet";
function toNumber(value: number | { toString(): string }) {
  return typeof value === "number" ? value : Number(value.toString());
}
function amountToCents(amount: number) {
  return Math.round(amount * 100);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const CHECKOUT_VERIFY_POLL_ATTEMPTS = 6;
const CHECKOUT_VERIFY_POLL_INTERVAL_MS = 1500;


/** The last four characters of an account: enough to recognise it in an e-mail, not to use it. */
export function maskAccount(account: unknown): string {
  const s = String(account ?? "").replace(/\s+/g, "");
  return s.length > 4 ? `•••• ${s.slice(-4)}` : s ? "••••" : "N/A";
}

export function formatUsd(amount: number) {
  return `$${Math.round(amount * 100) / 100}`;
}

async function sendWithdrawalRequestEmailToAdmins(input: {
  engineerName: string;
  engineerEmail: string;
  amount: number;
  method: string;
  accountNumber: string;
  requestDate: Date;
}) {
  const recipients = await getAdminEmailRecipients();

  if (recipients.length === 0) return;

  try {
    await transporter.sendMail({
      from: getEmailFrom(),
      to: recipients,
      subject: `New Withdrawal Request - ${formatUsd(input.amount)}`,
      html: withdrawalNotificationEmailHtml({
        engineerName: input.engineerName,
        engineerEmail: input.engineerEmail,
        amount: formatUsd(input.amount),
        method: input.method,
        accountNumber: input.accountNumber,
        requestDate: input.requestDate.toLocaleString("en-EG", {
          dateStyle: "medium",
          timeStyle: "short",
        }),
      }),
    });
  } catch (error) {
    console.warn(
      "Failed to send withdrawal notification email:",
      error instanceof Error ? error.message : "Unknown error",
    );
  }
}

/**
 * The checkout reads the payment, asks for the exchange rate, then writes. An admin may confirm the client's transfer
 * in between, and the late write put a paid project back to "not paid". It now writes only what is still unpaid.
 */
async function updateUnfundedPayment(id: number, data: Prisma.PaymentUncheckedUpdateInput) {
  try {
    return await db.payment.update({
      where: { id, status: { in: ["PENDING", "REFUNDED"] } },
      data,
    });
  } catch (error) {
    if ((error as { code?: string })?.code === "P2025") {
      throw new ApiError(409, "Payment was already confirmed for this project");
    }
    throw error;
  }
}

async function getAcceptedAgreementForProject(projectId: string, projectBudget: number | any) {
  const bid = await db.bid.findFirst({
    where: { projectId, status: "ACCEPTED" },
    include: {
      engineer: { include: { user: { select: { id: true } } } },
    },
  });
  if (bid) {
    return { engineerProfileId: bid.engineerId, amount: bid.price };
  }

  const invitation = await db.projectInvitation.findFirst({
    where: { projectId, status: "ACCEPTED" },
  });
  if (invitation) {
    const profile = await db.engineerProfile.findUnique({
      where: { userId: invitation.engineerId },
    });
    if (!profile) {
      throw new ApiError(400, "Engineer profile not found for the invited user");
    }
    return { engineerProfileId: profile.id, amount: projectBudget };
  }

  throw new ApiError(400, "No accepted bid or invitation found for this project");
}

export async function listPaymentMethods() {
  if (!process.env.PAYMOB_SECRET_KEY?.trim()) {
    throw new ApiError(
      503,
      "Payment gateway is not configured (PAYMOB_SECRET_KEY)",
    );
  }

  return listConfiguredPaymobMethods();
}

export async function getProjectPayment(projectId: string, userId: string) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: { payment: true },
  });
  if (!project) throw new ApiError(404, "Project not found");

  const isClient = project.clientId === userId;
  const acceptedBid = await db.bid.findFirst({
    where: { projectId, status: "ACCEPTED" },
    include: { engineer: { include: { user: { select: { id: true } } } } },
  });
  const isEngineer = acceptedBid?.engineer.user.id === userId;

  if (!isClient && !isEngineer) {
    throw new ApiError(403, "You do not have access to this payment");
  }

  return project.payment;
}

export async function initiateProjectCheckout(
  clientId: string,
  projectId: string,
  input: InitiateCheckoutInput,
) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: { payment: true, client: true },
  });
  if (!project) throw new ApiError(404, "Project not found");
  if (project.clientId !== clientId) {
    throw new ApiError(403, "Only the project owner can fund escrow");
  }
  if (project.status !== "IN_PROGRESS" && project.status !== "AWAITING_PAYMENT") {
    throw new ApiError(
      400,
      "Escrow payment is only available for in-progress projects",
    );
  }

  if (project.payment?.status === "FUNDED") {
    throw new ApiError(400, "Escrow is already funded for this project");
  }
  if (project.payment?.status === "RELEASED") {
    throw new ApiError(400, "Payment has already been released");
  }

  const agreement = await getAcceptedAgreementForProject(projectId, project.budget);
  const engineerProfileId = agreement.engineerProfileId;
  const amountUsd = toNumber(agreement.amount);
  const settings = await db.platformSettings.findFirst();
  const commissionRate = (Number(settings?.platformFeePercent ?? 10)) / 100;
  const commission = Math.round(amountUsd * commissionRate * 100) / 100;
  // Client is charged the exact project amount. Platform fee is deducted from the engineer's payout.
  const totalChargedUsd = amountUsd;

  // Currency Conversion
  const { amountConverted: totalChargedEgp, rateUsed } = await exchangeRateService.convert(
    totalChargedUsd,
    "USD",
    "EGP"
  );
  const amountEgp = Math.round(amountUsd * rateUsed.rate * 100) / 100;

  const payment =
    project.payment ??
    (await db.payment.create({
      data: {
        projectId,
        clientId,
        engineerId: engineerProfileId,
        amountUsd,
        commission,
        status: "PENDING",
        // Snapshot
        exchangeRate: rateUsed.rate,
        amountEgp,
        exchangeProvider: rateUsed.provider,
        rateFetchedAt: new Date(),
        providerTimestamp: rateUsed.timestamp,
      },
    }));

  if (project.payment) {
    // Update existing payment with the latest snapshot
    await updateUnfundedPayment(payment.id, {
        engineerId: engineerProfileId,
        amountUsd,
        commission,
        exchangeRate: rateUsed.rate,
        amountEgp,
        exchangeProvider: rateUsed.provider,
        rateFetchedAt: new Date(),
        providerTimestamp: rateUsed.timestamp,
    });
  }

  // ─── Manual Payment (current active path) ─────────────────────────────────
  const manualPayment = await updateUnfundedPayment(payment.id, {
    provider: "MANUAL",
    status: "PENDING",
  });

  return {
    payment: manualPayment,
    intentionId: null,
    orderId: undefined,
    checkoutUrl: null,
    clientSecret: null,
  };

  /* PAYMOB_CHECKOUT_START — Paymob checkout flow (preserved for future activation)
  const paymobProvider = new PaymobProvider();
  const intentionResult = await paymobProvider.createPaymentIntention(
    totalChargedEgp,
    "EGP",
    project,
    payment.id,
    input.phone ?? "01000000000",
    input.address ?? "N/A",
    input.paymentMethodId ? [input.paymentMethodId] : undefined,
  );

  const updatedPayment = await db.payment.update({
    where: { id: payment.id },
    data: {
      gatewayInvoiceId: intentionResult.intentionId,
      gatewayInvoiceKey: intentionResult.intentionId,
      provider: "PAYMOB",
      status: "PENDING",
    },
  });

  return {
    payment: updatedPayment,
    intentionId: intentionResult.intentionId,
    orderId: undefined,
    checkoutUrl: intentionResult.checkoutUrl,
    clientSecret: intentionResult.clientSecret,
  };
  PAYMOB_CHECKOUT_END */
}

/** Prepare Paymob Unified Checkout — creates pending payment + checkout URL */
export async function prepareProjectCheckoutSession(
  clientId: string,
  projectId: string,
  phone?: string,
  address?: string,
) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    include: { payment: true, client: true },
  });
  if (!project) throw new ApiError(404, "Project not found");
  if (project.clientId !== clientId) {
    throw new ApiError(403, "Only the project owner can fund escrow");
  }
  if (project.status !== "IN_PROGRESS" && project.status !== "AWAITING_PAYMENT") {
    throw new ApiError(
      400,
      "Escrow payment is only available for in-progress projects",
    );
  }
  if (project.payment?.status === "FUNDED") {
    throw new ApiError(400, "Escrow is already funded for this project");
  }
  if (project.payment?.status === "RELEASED") {
    throw new ApiError(400, "Payment has already been released");
  }

  const agreement = await getAcceptedAgreementForProject(projectId, project.budget);
  const engineerProfileId = agreement.engineerProfileId;
  const amountUsd = toNumber(agreement.amount);
  const settings = await db.platformSettings.findFirst();
  const commissionRate = (Number(settings?.platformFeePercent ?? 10)) / 100;
  const commission = Math.round(amountUsd * commissionRate * 100) / 100;
  // Client is charged the exact project amount. Platform fee is deducted from the engineer's payout.
  const totalChargedUsd = amountUsd;

  // Currency Conversion
  const { amountConverted: totalChargedEgp, rateUsed } = await exchangeRateService.convert(
    totalChargedUsd,
    "USD",
    "EGP"
  );
  const amountEgp = Math.round(amountUsd * rateUsed.rate * 100) / 100;

  const payment =
    project.payment ??
    (await db.payment.create({
      data: {
        projectId,
        clientId,
        engineerId: engineerProfileId,
        amountUsd,
        commission,
        status: "PENDING",
        // Snapshot
        exchangeRate: rateUsed.rate,
        amountEgp,
        exchangeProvider: rateUsed.provider,
        rateFetchedAt: new Date(),
        providerTimestamp: rateUsed.timestamp,
      },
    }));

  if (project.payment) {
    // Update existing payment with the latest snapshot
    await updateUnfundedPayment(payment.id, {
        engineerId: engineerProfileId,
        amountUsd,
        commission,
        exchangeRate: rateUsed.rate,
        amountEgp,
        exchangeProvider: rateUsed.provider,
        rateFetchedAt: new Date(),
        providerTimestamp: rateUsed.timestamp,
    });
  }

  // ─── Manual Payment (current active path) ─────────────────────────────────
  await updateUnfundedPayment(payment.id, {
    provider: "MANUAL",
    status: "PENDING",
  });

  return {
    checkoutUrl: null,
    clientSecret: null,
    intentionId: null,
    orderId: undefined,
    currency: "USD", // Manual uses USD or standard config
    projectId,
    projectTitle: project.title,
    paymentId: payment.id,
    amountUsd, // Returning USD to frontend for display
    commission,
    totalCharged: totalChargedUsd, // Returning USD to frontend
    amountEgp,
    exchangeRate: rateUsed.rate,
  };

  /* PAYMOB_CHECKOUT_START — Paymob checkout flow (preserved for future activation)
  if (!process.env.PAYMOB_SECRET_KEY?.trim()) {
    throw new ApiError(503, "Payment gateway is not configured (PAYMOB_SECRET_KEY)");
  }

  const paymobProvider = new PaymobProvider();
  const intentionResult = await paymobProvider.createPaymentIntention(
    totalChargedEgp,
    "EGP",
    project,
    payment.id,
    phone ?? "01000000000",
    address ?? "N/A",
  );

  await db.payment.update({
    where: { id: payment.id },
    data: {
      gatewayInvoiceId: intentionResult.intentionId,
      gatewayInvoiceKey: intentionResult.intentionId,
      provider: "PAYMOB",
      status: "PENDING",
    },
  });

  return {
    checkoutUrl: intentionResult.checkoutUrl,
    clientSecret: intentionResult.clientSecret,
    intentionId: intentionResult.intentionId,
    orderId: undefined,
    currency: "EGP", // Displaying EGP to Paymob
    projectId,
    projectTitle: project.title,
    paymentId: payment.id,
    amountUsd, // Returning USD to frontend for display
    commission,
    totalCharged: totalChargedUsd, // Returning USD to frontend
  };
  PAYMOB_CHECKOUT_END */
}

async function isGatewayTransactionAlreadyFunded(
  transactionId: string,
  excludePaymentId?: number,
) {
  const existing = await db.payment.findFirst({
    where: {
      gatewayInvoiceKey: transactionId,
      status: { in: ["FUNDED", "RELEASED"] },
      ...(excludePaymentId ? { NOT: { id: excludePaymentId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(existing);
}

/** Atomically mark a payment FUNDED only after Paymob transaction is verified. */
async function fundPaymentFromVerifiedTransaction(
  paymentId: number,
  transaction: PaymobTransactionObject,
  source: "webhook" | "inquiry",
) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    include: {
      project: { select: { id: true, title: true, clientId: true, status: true } },
      engineer: { include: { user: { select: { id: true } } } },
    },
  });
  if (!payment) throw new ApiError(404, "Payment not found");

  

  if (payment.status === "FUNDED" || payment.status === "RELEASED") {
    if (payment.project.status !== "IN_PROGRESS") {
      await db.project.update({
        where: { id: payment.projectId },
        data: { status: "IN_PROGRESS" },
      });
      payment.project.status = "IN_PROGRESS";
    }
    return { payment, duplicate: true as const };
  }
  if (payment.status === "REFUNDED") {
    throw new ApiError(400, "Cannot fund a refunded payment");
  }

  const config = getPaymobConfig();
  validatePaymobTransactionForPayment(transaction, payment, config.integrationIds);

  if (await isGatewayTransactionAlreadyFunded(String(transaction.id), paymentId)) {
    throw new ApiError(409, "This Paymob transaction was already applied to a payment");
  }

  const netAmount = netEngineerAmount(payment.amountUsd, payment.commission);
  const ledgerNote =
    source === "webhook"
      ? "Client escrow payment received via Paymob"
      : "Client escrow payment confirmed via Paymob inquiry";

  const result = await db.$transaction(async (tx) => {
    const fundedCount = await tx.payment.updateMany({
      where: { id: paymentId, status: "PENDING" },
      data: {
        status: "FUNDED",
        gatewayInvoiceId: transaction.order?.id
          ? String(transaction.order.id)
          : payment.gatewayInvoiceId,
        gatewayInvoiceKey: String(transaction.id),
      },
    });

    const funded = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: {
        project: { select: { id: true, title: true, clientId: true, status: true } },
        engineer: { include: { user: { select: { id: true } } } },
      },
    });

    if (fundedCount.count === 0) {
      return { funded, wasNewlyFunded: false };
    }

    const existingLedger = await tx.paymentLedgerEntry.findFirst({
      where: { paymentId, type: "FUNDED" },
      select: { id: true },
    });

    if (!existingLedger) {
      await recordPaymentLedger(tx, funded.id, [
        {
          type: "FUNDED",
          amount: toNumber(funded.amountUsd),
          note: ledgerNote,
        },
        {
          type: "ENGINEER_ESCROW",
          amount: netAmount,
          note: "Engineer share held in escrow",
        },
        {
          type: "PLATFORM_COMMISSION",
          amount: funded.commission,
          note: "Platform commission on funded payment",
        },
      ]);
    }

    if (funded.project.status !== "IN_PROGRESS") {
      await tx.project.update({
        where: { id: funded.projectId },
        data: { status: "IN_PROGRESS" },
      });
      funded.project.status = "IN_PROGRESS";
    }

    return { funded, wasNewlyFunded: true };
  });

  if (result.wasNewlyFunded) {
    const { createNotification } = await import("../../utils/notifications");
    await createNotification(
      result.funded.engineer.user.id,
      "ESCROW_FUNDED",
      "Payment received",
      `The client paid for "${result.funded.project.title}". You can start working.`,
      `/messages?project=${result.funded.projectId}`,
    );
    await createNotification(
      result.funded.engineer.user.id,
      "PROJECT_STARTED",
      "Project started",
      `Escrow is funded for "${result.funded.project.title}". Begin work when ready.`,
      `/messages?project=${result.funded.projectId}`,
    );
    await createNotification(
      result.funded.project.clientId,
      "PAYMENT_RECEIVED",
      "Payment successful",
      `Your payment for "${result.funded.project.title}" is secured in escrow.`,
      `/escrow?project=${result.funded.projectId}`,
    );
  }

  return { payment: result.funded, duplicate: !result.wasNewlyFunded };
}

async function resolveVerifiedPaymobTransaction(
  input: VerifyCheckoutReturnInput,
  payment: {
    id: number;
    amountUsd: any;
    commission: any;
    gatewayInvoiceId: string | null;
  },
): Promise<PaymobTransactionObject | null> {
  const config = getPaymobConfig();
  const fromQuery = parseCheckoutReturnQuery(input.returnQuery);
  const transactionId = input.transactionId ?? fromQuery.transactionId;
  const orderId = input.orderId ?? fromQuery.orderId;
  const specialReference = input.specialReference ?? fromQuery.specialReference;
  const merchantOrderId = input.merchantOrderId ?? fromQuery.merchantOrderId;

  const candidates: PaymobTransactionObject[] = [];
  const seen = new Set<number>();

  const pushCandidate = (tx: PaymobTransactionObject | null) => {
    if (!tx || seen.has(tx.id)) return;
    seen.add(tx.id);
    candidates.push(tx);
  };

  const references = [
    specialReference,
    merchantOrderId,
  ].filter((value): value is string => Boolean(value?.trim()));

  const safePush = async (loader: () => Promise<PaymobTransactionObject | null>) => {
    try {
      pushCandidate(await loader());
    } catch {
      // Try other inquiry strategies.
    }
  };

  if (transactionId) {
    await safePush(() => fetchPaymobTransactionById(transactionId));
  }

  const orderIds = new Set<number>();
  if (orderId) orderIds.add(orderId);
  if (payment.gatewayInvoiceId) {
    const storedOrderId = Number(payment.gatewayInvoiceId);
    if (Number.isInteger(storedOrderId) && storedOrderId > 0) {
      orderIds.add(storedOrderId);
    }
  }
  for (const id of orderIds) {
    await safePush(() => inquirePaymobTransactionByOrderId(id));
  }

  for (const reference of references) {
    await safePush(() => inquirePaymobTransactionByMerchantOrderId(reference));
  }

  for (const transaction of candidates) {
    try {
      validatePaymobTransactionForPayment(
        transaction,
        payment,
        config.integrationIds,
      );
      return transaction;
    } catch (err: any) {
      console.error(`Validation failed for transaction ${String(transaction.id)}: ${err.message}`);
      // Try next candidate
    }
  }

  return null;
}

export async function handlePaymobWebhook(
  body: unknown,
  hmac: string | undefined,
) {
  const config = getPaymobConfig();
  const parsed = paymobWebhookSchema.safeParse(body);
  if (!parsed.success) {
    return { handled: false };
  }

  const payload = parsed.data;
  const transaction = payload.obj;

  if (config.hmacSecret) {
    const valid = verifyPaymobTransactionHmac(
      transaction,
      hmac ?? "",
      config.hmacSecret,
    );
    if (!valid) {
      throw new ApiError(401, "Invalid webhook signature");
    }
  } else if (process.env.NODE_ENV === "production") {
    throw new ApiError(500, "Paymob HMAC secret is not configured");
  }

  if (
    transaction.pending ||
    transaction.is_refunded ||
    transaction.is_voided ||
    !transaction.success
  ) {
    return {
      handled: true,
      type: transaction.pending ? "pending" : "failed",
      transactionId: String(transaction.id),
    };
  }

  let payment = await db.payment.findFirst({
    where: {
      OR: [
        ...(transaction.order?.id
          ? [{ gatewayInvoiceId: String(transaction.order.id) }]
          : []),
      ],
    },
  });

  if (!payment) {
    const merchantOrderId =
      payload.merchant_order_id ?? transaction.order?.merchant_order_id;
    const ref = parsePaymobSpecialReference(merchantOrderId);
    if (ref?.paymentId) {
      payment = await db.payment.findUnique({ where: { id: ref.paymentId } });
    }
  }

  if (!payment) {
    throw new ApiError(404, "Payment record not found for this transaction");
  }

  const { payment: funded, duplicate } = await fundPaymentFromVerifiedTransaction(
    payment.id,
    transaction,
    "webhook",
  );

  return {
    handled: true,
    type: "paid",
    paymentId: funded.id,
    duplicate,
  };
}

export async function getPaymentByGatewayId(
  gatewayId: string,
  userId: string,
) {
  const ref = parsePaymobSpecialReference(gatewayId);
  const payment = await db.payment.findFirst({
    where: {
      OR: [
        { gatewayInvoiceId: gatewayId },
        { gatewayInvoiceKey: gatewayId },
        ...(ref?.paymentId ? [{ id: ref.paymentId }] : []),
      ],
    },
    include: {
      project: { select: { id: true, title: true, status: true, clientId: true } },
    },
  });

  if (!payment) return null;

  const isClient = payment.clientId === userId;
  const acceptedBid = await db.bid.findFirst({
    where: { projectId: payment.projectId, status: "ACCEPTED" },
    include: { engineer: { include: { user: { select: { id: true } } } } },
  });
  const isEngineer = acceptedBid?.engineer.user.id === userId;

  if (!isClient && !isEngineer) {
    throw new ApiError(403, "You do not have access to this payment");
  }

  return {
    id: payment.id,
    projectId: payment.projectId,
    projectTitle: payment.project.title,
    amount: payment.amountUsd,
    commission: payment.commission,
    status: payment.status,
    gatewayInvoiceId: payment.gatewayInvoiceId,
    gatewayInvoiceKey: payment.gatewayInvoiceKey,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  };
}

export type EngineerPaymentDisplayStatus =
  | "awaiting_payment"
  | "in_progress"
  | "paid"
  | "refunded";

function mapEngineerPaymentStatus(
  paymentStatus: string,
  projectStatus: string,
): EngineerPaymentDisplayStatus {
  if (paymentStatus === "PENDING") return "awaiting_payment";
  if (paymentStatus === "REFUNDED") return "refunded";
  if (paymentStatus === "RELEASED") return "paid";
  if (paymentStatus === "FUNDED") return "in_progress";
  return "awaiting_payment";
}

export async function getEngineerBalance(engineerUserId: string) {
  const profile = await db.engineerProfile.findUnique({
    where: { userId: engineerUserId },
    select: { id: true },
  });
  if (!profile) {
    return {
      availableBalance: 0,
      pendingBalance: 0,
      securedBalance: 0,
      awaitingClientPayment: 0,
      transactions: [] as Array<{
        id: string;
        projectId: string;
        projectTitle: string;
        amount: number;
        netAmount: number;
        commission: number;
        status: EngineerPaymentDisplayStatus;
        createdAt: Date;
        updatedAt: Date;
      }>,
      walletHistory: [] as Array<{
        id: string;
        amount: number;
        type: "PROJECT_PAYMENT" | "RELEASED" | "WITHDRAWAL";
        status: "PENDING" | "AVAILABLE" | "COMPLETED" | "REJECTED";
        description: string | null;
        availableAt: Date | null;
        relatedPaymentId: number | null;
        relatedWithdrawalId: number | null;
        createdAt: Date;
      }>,
      withdrawalRequests: [] as Array<{
        id: string;
        amount: number;
        method: string;
        accountNumber: string;
        status: "PENDING" | "PROCESSING" | "COMPLETED" | "REJECTED";
        adminNotes: string | null;
        processedAt: Date | null;
        createdAt: Date;
      }>,
    };
  }

  const { wallet } = await db.$transaction(async (tx) =>
    settleMaturedWalletTransactions(tx, engineerUserId),
  );

  const payments = await db.payment.findMany({
    where: { engineerId: profile.id },
    include: {
      project: { select: { id: true, title: true, status: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  let availableBalance = 0;
  let securedBalance = 0;
  let awaitingClientPayment = 0;

  const transactions = payments.map((payment) => {
    const netAmount = netEngineerAmount(payment.amountUsd, payment.commission);
    const status = mapEngineerPaymentStatus(
      payment.status,
      payment.project.status,
    );

    if (status === "paid") availableBalance += netAmount;
    else if (status === "in_progress") securedBalance += netAmount;
    else if (status === "awaiting_payment") {
      awaitingClientPayment += netAmount;
    }

    return {
      id: payment.id,
      projectId: payment.projectId,
      projectTitle: payment.project.title,
      amount: payment.amountUsd,
      netAmount,
      commission: payment.commission,
      status,
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt,
    };
  });

  const [walletHistory, withdrawalRequests] = await Promise.all([
    db.walletTransaction.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.withdrawalRequest.findMany({
      where: { userId: engineerUserId },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
  ]);

  const legacyReserved = await getLegacyReservedWithdrawalAmount(
    db,
    engineerUserId,
  );
  const heldInWithdrawals = await db.withdrawalRequest.aggregate({
    where: {
      userId: engineerUserId,
      status: { in: [...BALANCE_HELD_STATUSES] },
      balanceHeldAt: { not: null },
    },
    _sum: { amount: true },
  });
  const heldAmount = heldInWithdrawals._sum.amount ?? 0;
  const spendableBalance = Math.max(
    0,
    Math.round((wallet.availableBalance - legacyReserved) * 100) / 100,
  );

  return {
    availableBalance: wallet.availableBalance,
    spendableBalance,
    heldInWithdrawals: heldAmount,
    pendingBalance: wallet.pendingBalance,
    heldByDispute: wallet.heldByDispute || 0,
    securedBalance,
    awaitingClientPayment,
    transactions,
    walletHistory,
    withdrawalRequests: withdrawalRequests.map(sanitizeWithdrawalForEngineer),
  };
}

/* OLD_WITHDRAWAL_START — Manual withdrawal list (commented out for auto-withdrawal via Paymob)
export async function listEngineerWithdrawalRequests(engineerUserId: number) {
  await db.$transaction(async (tx) =>
    settleMaturedWalletTransactions(tx, engineerUserId),
  );

  return db.withdrawalRequest.findMany({
    where: { userId: engineerUserId },
    orderBy: { createdAt: "desc" },
  });
}
OLD_WITHDRAWAL_END */

/* OLD_WITHDRAWAL_START — Manual withdrawal creation (commented out for auto-withdrawal via Paymob)
export async function createEngineerWithdrawalRequest(
  engineerUserId: number,
  input: CreateWithdrawalRequestInput,
) {
  const engineer = await db.user.findUnique({
    where: { id: engineerUserId },
    select: { id: true, name: true, email: true, role: true },
  });
  if (!engineer || engineer.role !== "ENGINEER") {
    throw new ApiError(403, "Only engineers can request withdrawals");
  }

  const amount = Math.round(input.amount * 100) / 100;
  if (amount <= 0) {
    throw new ApiError(400, "Withdrawal amount must be greater than zero");
  }

  const request = await db.$transaction(async (tx) => {
    const { wallet } = await settleMaturedWalletTransactions(tx, engineerUserId);

    const pendingRequests = await tx.withdrawalRequest.aggregate({
      where: {
        userId: engineerUserId,
        status: { in: ["PENDING", "PROCESSING"] },
      },
      _sum: { amount: true },
    });

    const reserved = pendingRequests._sum.amount ?? 0;
    const spendable = wallet.availableBalance - reserved;
    if (amount > spendable) {
      throw new ApiError(
        400,
        `Withdrawal exceeds available spendable balance (${formatUsd(spendable)})`,
      );
    }

    const created = await tx.withdrawalRequest.create({
      data: {
        userId: engineerUserId,
        amount,
        method: input.method,
        accountNumber: input.accountNumber,
        status: "PENDING",
      },
    });

    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        amount,
        type: "WITHDRAWAL",
        status: "PENDING",
        description: `Withdrawal requested via ${input.method}`,
        relatedWithdrawalId: created.id,
      },
    });

    return created;
  });

  await sendWithdrawalRequestEmailToAdmins({
    engineerName: engineer.name,
    engineerEmail: engineer.email,
    amount,
    method: input.method,
    accountNumber: input.accountNumber,
    requestDate: request.createdAt,
  });

  return request;
}
OLD_WITHDRAWAL_END */

export async function listEngineerWithdrawalRequests(engineerUserId: string) {
  await db.$transaction(async (tx) =>
    settleMaturedWalletTransactions(tx, engineerUserId),
  );

  const rows = await db.withdrawalRequest.findMany({
    where: { userId: engineerUserId },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(sanitizeWithdrawalForEngineer);
}

export async function createWithdrawalRequest(
  engineerUserId: string,
  payoutMethod: "PAYMOB" | "IBAN" | "INSTAPAY" | "E_WALLET",
  input: any,
  idempotencyKey: string,
) {
  const db = (await import("../../config/db")).default;
  const openDisputesCount = await db.dispute.count({
    where: {
      project: {
        bids: {
          some: {
            status: "ACCEPTED",
            engineer: { userId: engineerUserId }
          }
        }
      },
      status: { in: ["OPEN", "AWAITING_ENGINEER_FIX", "ESCALATED_TO_ADMIN"] }
    }
  });

  if (openDisputesCount > 0) {
    const ApiError = (await import("../../utils/ApiError")).default;
    throw new ApiError(403, "Cannot withdraw funds while you have an active dispute on any project.");
  }

  const { logSystemEvent } = await import("../../utils/auditLogger");
  await logSystemEvent({
    actorId: engineerUserId,
    actorRole: "ENGINEER",
    action: "withdrawal.created",
    targetType: "WithdrawalRequest",
    targetId: "new",
    // the account's details stay out of the log: they are kept encrypted with the request
    afterState: { payoutMethod, amount: input?.amount },
  });

  const { createPaymobPayout, createIbanPayout, createInstapayPayout, createEWalletPayout } = await import("../payouts/payout.service");
  let result;
  switch (payoutMethod) {
    case "PAYMOB":
      result = await createPaymobPayout(engineerUserId, input as import("./payments.validation").AutoWithdrawalInput, { idempotencyKey });
      break;
    case "IBAN":
      result = await createIbanPayout(engineerUserId, input as import("./payments.validation").InternationalWithdrawalInput, { idempotencyKey });
      break;
    case "INSTAPAY":
      result = await createInstapayPayout(engineerUserId, input as import("./payments.validation").InstapayWithdrawalInput, { idempotencyKey });
      break;
    case "E_WALLET":
      result = await createEWalletPayout(engineerUserId, input as import("./payments.validation").EWalletWithdrawalInput, { idempotencyKey });
      break;
    default:
      const ApiError = (await import("../../utils/ApiError")).default;
      throw new ApiError(400, `Unsupported payout method: ${payoutMethod}`);
  }

  const user = await db.user.findUnique({ where: { id: engineerUserId }, select: { name: true, email: true } });
  if (user) {
    const accountNumber = input.iban || input.instapayNumber || input.account || input.walletNumber;
    await sendWithdrawalRequestEmailToAdmins({
      engineerName: user.name,
      engineerEmail: user.email,
      amount: Number(input.amount),
      method: payoutMethod,
      // kept encrypted in the database: the full number is on the admin page only
      accountNumber: maskAccount(accountNumber),
      requestDate: new Date(),
    });
  }

  return result;
}

export async function listEngineerEscrow(engineerUserId: string) {
  const balance = await getEngineerBalance(engineerUserId);
  return balance.transactions.map((tx) => ({
    id: tx.id,
    projectId: tx.projectId,
    projectTitle: tx.projectTitle,
    amount: tx.netAmount,
    commission: tx.commission,
    status: mapEngineerEscrowLegacyStatus(tx.status),
    createdAt: tx.createdAt,
    updatedAt: tx.updatedAt,
  }));
}

function mapEngineerEscrowLegacyStatus(
  status: EngineerPaymentDisplayStatus,
): "Pending" | "In escrow" | "Released" | "Refunded" {
  switch (status) {
    case "awaiting_payment":
      return "Pending";
    case "in_progress":
      return "In escrow";
    case "paid":
      return "Released";
    case "refunded":
      return "Refunded";
    default:
      return "Pending";
  }
}

export async function listClientEscrow(clientId: string) {
  const payments = await db.payment.findMany({
    where: { clientId },
    include: {
      project: { select: { id: true, title: true, status: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  return payments.map((payment) => ({
    id: payment.id,
    projectId: payment.projectId,
    projectTitle: payment.project.title,
    projectStatus: payment.project.status,
    amount: payment.amountUsd,
    commission: payment.commission,
    status: mapPaymentStatusToEscrow(payment.status),
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  }));
}

function mapPaymentStatusToEscrow(
  status: string,
): "Pending" | "In escrow" | "Released" | "Refunded" {
  switch (status) {
    case "PENDING":
      return "Pending";
    case "FUNDED":
      return "In escrow";
    case "RELEASED":
      return "Released";
    case "REFUNDED":
      return "Refunded";
    default:
      return "Pending";
  }
}

export async function releaseEscrowPayment(
  clientId: string,
  paymentId: number,
  isAdmin: boolean = false
) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    include: { project: { select: { title: true, status: true, deliveredAt: true } } },
  });
  if (!payment) throw new ApiError(404, "Payment not found");
  if (!isAdmin && payment.clientId !== clientId) {
    throw new ApiError(403, "Only the client or admin can release escrow funds");
  }
  if (payment.status !== "FUNDED") {
    throw new ApiError(400, "Escrow must be funded before release");
  }
  if (!isReviewableStatus(payment.project.status)) {
    throw new ApiError(
      400,
      "The engineer must submit work before you can release payment",
    );
  }

  const netAmount = netEngineerAmount(payment.amountUsd, payment.commission);
  const projectTitle = payment.project?.title ?? "Project";
  const engineerProfile = await db.engineerProfile.findUnique({
    where: { id: payment.engineerId },
    select: { userId: true },
  });
  if (!engineerProfile) {
    throw new ApiError(404, "Engineer profile not found for this payment");
  }

  const holdReleaseDate = walletHoldReleaseDate(payment.project?.deliveredAt ?? new Date());
  const isMatured = new Date() >= holdReleaseDate;

  const updated = await db.$transaction(async (tx) => {
    const released = await tx.payment.updateMany({
      where: { id: paymentId, status: "FUNDED" },
      data: { status: "RELEASED", isAdminOverride: isAdmin },
    });
    if (released.count === 0) {
      throw new ApiError(409, "Payment was already released or refunded concurrently");
    }
    
    await tx.project.update({
      where: { id: payment.projectId },
      data: { status: "COMPLETED" },
    });
    await recordPaymentLedger(tx, paymentId, [
      {
        type: "RELEASED",
        amount: netAmount,
        note: "Escrow released to engineer after client approval",
      },
      {
        type: "PLATFORM_COMMISSION",
        amount: payment.commission,
        note: "Platform commission retained on release",
      },
    ]);

    const wallet = await ensureWallet(tx, engineerProfile.userId);
    await tx.wallet.update({
      where: { id: wallet.id },
      data: isMatured
        ? { availableBalance: { increment: netAmount } }
        : { pendingBalance: { increment: netAmount } },
    });
    await tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        amount: netAmount,
        type: "RELEASED",
        status: isMatured ? "AVAILABLE" : "PENDING",
        description: `Payment released for "${projectTitle}". Available 7 days after delivery.`,
        availableAt: holdReleaseDate,
        relatedPaymentId: paymentId,
      },
    });

    return await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
  });

  const { createNotification } = await import("../../utils/notifications");
  await createNotification(
    engineerProfile.userId,
    "WORK_APPROVED",
    "Work approved",
    `The client approved your work on "${projectTitle}". Earnings are now ${
      isMatured ? "available" : "pending"
    } in your wallet.`,
    `/balance`,
  );
  await createNotification(
    engineerProfile.userId,
    "FUNDS_RELEASED",
    isMatured ? "Funds released" : "Payment queued to wallet",
    isMatured
      ? `The client released payment for "${projectTitle}". Funds are now available in your wallet.`
      : `The client released payment for "${projectTitle}". Funds will become available after the 7-day holding period.`,
    `/balance`,
  );
  await createNotification(
    payment.clientId,
    "PROJECT_COMPLETED",
    "Project completed",
    `Payment for "${projectTitle}" has been released. You can leave a review.`,
    `/projects?id=${payment.projectId}`,
  );

  return updated;
}

export async function getEscrowPaymentById(paymentId: number, userId: string) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    include: {
      project: {
        select: { id: true, title: true, status: true, clientId: true },
      },
    },
  });
  if (!payment) throw new ApiError(404, "Payment not found");

  const isClient = payment.clientId === userId;
  const acceptedBid = await db.bid.findFirst({
    where: { projectId: payment.projectId, status: "ACCEPTED" },
    include: { engineer: { include: { user: { select: { id: true } } } } },
  });
  const isEngineer = acceptedBid?.engineer.user.id === userId;

  if (!isClient && !isEngineer) {
    throw new ApiError(403, "You do not have access to this payment");
  }

  return {
    id: payment.id,
    projectId: payment.projectId,
    projectTitle: payment.project.title,
    amount: payment.amountUsd,
    commission: payment.commission,
    status: mapPaymentStatusToEscrow(payment.status),
    gatewayInvoiceId: payment.gatewayInvoiceId,
    gatewayInvoiceKey: payment.gatewayInvoiceKey,
    createdAt: payment.createdAt,
    updatedAt: payment.updatedAt,
  };
}

export async function resolvePaymentForCheckoutReturn(
  clientId: string,
  input: VerifyCheckoutReturnInput,
) {
  const fromQuery = parseCheckoutReturnQuery(input.returnQuery);
  const projectId = input.projectId ?? fromQuery.projectId;
  const paymentId = input.paymentId ?? fromQuery.paymentId;
  const orderId = input.orderId ?? fromQuery.orderId;
  const transactionId = input.transactionId ?? fromQuery.transactionId;
  const specialReference = input.specialReference ?? fromQuery.specialReference;
  const merchantOrderId = input.merchantOrderId ?? fromQuery.merchantOrderId;

  const assertClientPayment = (payment: { clientId: string }) => {
    if (payment.clientId !== clientId) {
      throw new ApiError(403, "Only the client can verify this payment");
    }
  };

  if (paymentId) {
    const payment = await db.payment.findUnique({ where: { id: paymentId } });
    if (payment) {
      assertClientPayment(payment);
      return payment;
    }
  }

  if (transactionId) {
    try {
      const transaction = await fetchPaymobTransactionById(transactionId);
      if (transaction?.order?.merchant_order_id) {
        const parsed = parsePaymobSpecialReference(
          transaction.order.merchant_order_id,
        );
        if (parsed?.paymentId) {
          const payment = await db.payment.findUnique({
            where: { id: parsed.paymentId },
          });
          if (payment) {
            assertClientPayment(payment);
            return payment;
          }
        }
      }
      if (transaction?.order?.id) {
        const payment = await db.payment.findFirst({
          where: {
            clientId,
            gatewayInvoiceId: String(transaction.order.id),
          },
        });
        if (payment) {
          assertClientPayment(payment);
          return payment;
        }
      }
    } catch {
      // Inquiry may be unavailable; fall through to other lookup strategies.
    }
  }

  if (projectId) {
    const payment = await db.payment.findFirst({
      where: { projectId, clientId },
    });
    if (payment) return payment;
  }

  const referenceValues = [specialReference, merchantOrderId].filter(
    (value): value is string => Boolean(value?.trim()),
  );

  for (const reference of referenceValues) {
    const parsed = parsePaymobSpecialReference(reference);
    if (parsed?.paymentId) {
      const payment = await db.payment.findUnique({
        where: { id: parsed.paymentId },
      });
      if (payment) {
        assertClientPayment(payment);
        return payment;
      }
    }
  }

  const gatewayIds = collectGatewayIds({
    projectId,
    paymentId,
    orderId,
    transactionId,
    specialReference,
    merchantOrderId,
  });

  if (gatewayIds.length > 0) {
    const payment = await db.payment.findFirst({
      where: {
        clientId,
        OR: gatewayIds.flatMap((gatewayId) => [
          { gatewayInvoiceId: gatewayId },
          { gatewayInvoiceKey: gatewayId },
        ]),
      },
    });
    if (payment) {
      assertClientPayment(payment);
      return payment;
    }
  }

  throw new ApiError(404, "Could not determine which payment to verify.");
}

async function refreshPaymentRecord(paymentId: number) {
  return db.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: {
      project: { select: { id: true, title: true, status: true } },
    },
  });
}

/** Poll Paymob and the database — never marks paid without gateway confirmation. */
export async function pollPaymentConfirmation(
  clientId: string,
  paymentId: number,
  input: VerifyCheckoutReturnInput = {},
) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
  });
  if (!payment) throw new ApiError(404, "Payment not found");
  if (payment.clientId !== clientId) {
    throw new ApiError(403, "Only the client can verify this payment");
  }

  if (payment.status === "FUNDED" || payment.status === "RELEASED") {
    return refreshPaymentRecord(paymentId);
  }
  if (payment.status === "REFUNDED") {
    throw new ApiError(400, "Cannot verify a refunded payment");
  }
  if (payment.provider === "MANUAL") {
    return refreshPaymentRecord(paymentId);
  }

  for (let attempt = 0; attempt < CHECKOUT_VERIFY_POLL_ATTEMPTS; attempt++) {
    const transaction = await resolveVerifiedPaymobTransaction(input, payment);
    if (transaction) {
      const { payment: funded } = await fundPaymentFromVerifiedTransaction(
        payment.id,
        transaction,
        "inquiry",
      );
      return funded;
    }

    const refreshed = await db.payment.findUnique({ where: { id: paymentId } });
    if (
      refreshed?.status === "FUNDED" ||
      refreshed?.status === "RELEASED"
    ) {
      return refreshPaymentRecord(paymentId);
    }

    if (attempt < CHECKOUT_VERIFY_POLL_ATTEMPTS - 1) {
      await sleep(CHECKOUT_VERIFY_POLL_INTERVAL_MS);
    }
  }

  return refreshPaymentRecord(paymentId);
}

export async function verifyCheckoutReturn(
  clientId: string,
  input: VerifyCheckoutReturnInput,
) {
  const payment = await resolvePaymentForCheckoutReturn(clientId, input);

  if (payment.status === "FUNDED" || payment.status === "RELEASED") {
    return payment;
  }

  return pollPaymentConfirmation(clientId, payment.id, input);
}

/** @deprecated Use pollPaymentConfirmation — never funds without Paymob proof. */
export async function verifyOrSimulatePaymentSuccess(
  clientId: string,
  paymentId: number,
) {
  return pollPaymentConfirmation(clientId, paymentId);
}

export async function refundEscrowPayment(clientId: string, paymentId: number, isAdmin: boolean = false) {
  const payment = await db.payment.findUnique({
    where: { id: paymentId },
    include: { project: { select: { title: true } } },
  });
  if (!payment) throw new ApiError(404, "Payment not found");
  if (!isAdmin && payment.clientId !== clientId) {
    throw new ApiError(403, "Only the client or admin can refund escrow funds");
  }
  if (payment.status !== "FUNDED") {
    throw new ApiError(400, "Only funded escrow can be refunded");
  }

  // Cancel the project and mark payment refunded atomically
  const updated = await db.$transaction(async (tx) => {
    const refunded = await tx.payment.updateMany({
      where: { id: paymentId, status: "FUNDED" },
      data: { status: "REFUNDED", isAdminOverride: isAdmin },
    });
    if (refunded.count === 0) {
      throw new ApiError(409, "Payment was already released or refunded concurrently");
    }
    
    await tx.project.update({
      where: { id: payment.projectId },
      data: { status: "CANCELLED" },
    });
    return await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
  });

  // Notify the engineer so they're not left wondering
  const engineerProfile = await db.engineerProfile.findUnique({
    where: { id: payment.engineerId },
    select: { userId: true },
  });
  const { createNotification } = await import("../../utils/notifications");
  if (engineerProfile) {
    await createNotification(
      engineerProfile.userId,
      "ESCROW_REFUNDED",
      "Payment refunded",
      `The client was refunded for "${payment.project.title}". The project has been cancelled.`,
      `/balance`,
    );
  }

  return updated;
}
