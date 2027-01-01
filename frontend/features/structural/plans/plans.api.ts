import api from "@/lib/axios";
import type { ManualPaymentSettings } from "@/features/escrow/api/payments.api";
import type { Billing, PlanId } from "./plans";

interface Envelope<T> {
  data: T;
  message?: string;
}

export interface Entitlement {
  plan: PlanId;
  billing: Billing | null;
  quota: number;
  used: number;
  remaining: number;
  renewsAt: string | null;
  periodEnd: string | null;
  pending: { id: number; plan: string; billing: string; createdAt: string } | null;
  /** free plan: projects counted on other accounts of the same person or device (they use the same allowance) */
  sharedUsed?: number;
}

export interface UsageResult {
  counted: boolean;
  alreadyCounted: boolean;
  entitlement: Entitlement;
}

export interface SubscriptionRequest {
  id: number;
  userId: string;
  plan: string;
  billing: string;
  projects: number;
  amountUsd: number;
  promoCode: string | null;
  discountPct: number;
  status: "PENDING" | "ACTIVE" | "REJECTED" | "EXPIRED";
  transferRef: string | null;
  note: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  createdAt: string;
  user?: { id: string; name: string; email: string } | null;
}

export interface PromoCode {
  code: string;
  percentOff: number;
  active: boolean;
  expiresAt: string | null;
  maxUses: number | null;
  uses: number;
  createdAt: string;
}

// `silent`: a 401 here means "not signed in", handled by the page (no redirect).
const quiet = { silent: true, skipAuthRedirect: true } as object;

/** Where to transfer the price of a plan: open to any signed-in user, unlike the escrow one. */
export const fetchPlanPaymentAccounts = () =>
  api.get<Envelope<ManualPaymentSettings>>("/structural/payment-accounts", quiet).then((r) => r.data.data);

export const fetchEntitlement = () =>
  api.get<Envelope<Entitlement>>("/structural/entitlement", quiet).then((r) => r.data.data);

export const recordUsage = (projectKey: string) =>
  api.post<Envelope<UsageResult>>("/structural/usage", { projectKey }, quiet).then((r) => r.data.data);

export const checkPromo = (code: string) =>
  api
    .post<Envelope<{ valid: boolean; code: string; percentOff: number }>>("/structural/promo/check", { code })
    .then((r) => r.data.data);

export const requestPlan = (body: { plan: PlanId; billing: Billing; promoCode?: string; transferRef: string }) =>
  api.post<Envelope<SubscriptionRequest>>("/structural/subscribe", body).then((r) => r.data.data);

export const adminListRequests = (status: string) =>
  api.get<Envelope<SubscriptionRequest[]>>("/structural/admin/requests", { params: { status } }).then((r) => r.data.data);

export const adminActivate = (id: number) =>
  api.post<Envelope<SubscriptionRequest>>(`/structural/admin/requests/${id}/activate`).then((r) => r.data.data);

export const adminReject = (id: number, note: string) =>
  api.post<Envelope<SubscriptionRequest>>(`/structural/admin/requests/${id}/reject`, { note }).then((r) => r.data.data);

export const adminListPromos = () =>
  api.get<Envelope<PromoCode[]>>("/structural/admin/promos").then((r) => r.data.data);

export const adminCreatePromo = (body: { code: string; percentOff: number; expiresAt?: string; maxUses?: number }) =>
  api.post<Envelope<PromoCode>>("/structural/admin/promos", body).then((r) => r.data.data);

export const adminSetPromoActive = (code: string, active: boolean) =>
  api.patch<Envelope<PromoCode>>(`/structural/admin/promos/${encodeURIComponent(code)}`, { active }).then((r) => r.data.data);
