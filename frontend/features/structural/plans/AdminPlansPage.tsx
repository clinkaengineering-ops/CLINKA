"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Input } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { parseApiValidation } from "@/lib/validation";
import {
  adminActivate,
  adminCreatePromo,
  adminListPromos,
  adminListRequests,
  adminReject,
  adminSetPromoActive,
  type PromoCode,
  type SubscriptionRequest,
} from "./plans.api";

const STATUSES = ["PENDING", "ACTIVE", "REJECTED", "ALL"] as const;
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString() : "—");

/** Admin: activate structural plan requests (after checking the transfer) and manage discount codes. */
export function AdminPlansPage() {
  const { t } = useI18n();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("PENDING");
  const [rows, setRows] = useState<SubscriptionRequest[]>([]);
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [form, setForm] = useState({ code: "", percentOff: "20", expiresAt: "", maxUses: "" });

  const load = useCallback(async () => {
    try {
      const [r, p] = await Promise.all([adminListRequests(status), adminListPromos()]);
      setRows(r);
      setPromos(p);
    } catch (e) {
      setError(parseApiValidation(e).message || "Error");
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (id: number, kind: "activate" | "reject") => {
    if (kind === "activate" && !window.confirm(t("stplan.admin.confirmActivate"))) return;
    const note = kind === "reject" ? window.prompt(t("stplan.admin.rejectReason")) : null;
    if (kind === "reject" && note === null) return;
    setBusyId(id);
    setError(null);
    try {
      if (kind === "activate") await adminActivate(id);
      else await adminReject(id, note ?? "");
      await load();
    } catch (e) {
      setError(parseApiValidation(e).message || "Error");
    } finally {
      setBusyId(null);
    }
  };

  const addPromo = async () => {
    setError(null);
    try {
      await adminCreatePromo({
        code: form.code.trim(),
        percentOff: Number(form.percentOff),
        expiresAt: form.expiresAt || undefined,
        maxUses: form.maxUses ? Number(form.maxUses) : undefined,
      });
      setForm({ code: "", percentOff: "20", expiresAt: "", maxUses: "" });
      await load();
    } catch (e) {
      setError(parseApiValidation(e).message || "Error");
    }
  };

  const togglePromo = async (p: PromoCode) => {
    try {
      await adminSetPromoActive(p.code, !p.active);
      await load();
    } catch (e) {
      setError(parseApiValidation(e).message || "Error");
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">{t("stplan.admin.title")}</h1>
        <p className="mt-1 text-sm text-slate-500">{t("stplan.admin.hint")}</p>
      </div>
      {error && <p className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-200">{error}</p>}

      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">{t("stplan.admin.requests")}</h2>
          <div className="flex gap-1">
            {STATUSES.map((s) => (
              <button
                key={s}
                onClick={() => setStatus(s)}
                className={cn("rounded-lg px-3 py-1.5 text-xs font-semibold", status === s ? "bg-brand-teal text-white" : "bg-slate-100 dark:bg-slate-800")}
              >
                {t(`stplan.admin.st.${s}`)}
              </button>
            ))}
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">{t("stplan.admin.empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-start text-xs text-slate-500">
                <tr>
                  {["user", "plan", "amount", "ref", "date", "status", ""].map((h) => (
                    <th key={h} className="px-2 py-2 text-start font-semibold">{h ? t(`stplan.admin.col.${h}`) : ""}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-2 py-2">
                      <p className="font-semibold">{r.user?.name ?? r.userId}</p>
                      <p className="text-xs text-slate-500" dir="ltr">{r.user?.email}</p>
                    </td>
                    <td className="px-2 py-2">
                      {t(`stplan.plan.${r.plan}`)} · {t(r.billing === "YEARLY" ? "stplan.yearly" : "stplan.monthly")}
                      <p className="text-xs text-slate-500">{r.projects} {t("stplan.projectsMonth")}</p>
                    </td>
                    <td className="px-2 py-2 font-semibold">
                      ${r.amountUsd}
                      {r.promoCode && <p className="text-xs font-normal text-emerald-600">{r.promoCode} −{r.discountPct}%</p>}
                    </td>
                    <td className="px-2 py-2 font-mono text-xs" dir="ltr">{r.transferRef}</td>
                    <td className="px-2 py-2 text-xs">
                      {day(r.createdAt)}
                      {r.periodEnd && <p className="text-slate-500">→ {day(r.periodEnd)}</p>}
                    </td>
                    <td className="px-2 py-2 text-xs">{t(`stplan.admin.st.${r.status}`)}</td>
                    <td className="px-2 py-2">
                      {r.status === "PENDING" && (
                        <div className="flex gap-1">
                          <Button size="sm" onClick={() => act(r.id, "activate")} disabled={busyId === r.id}>{t("stplan.admin.activate")}</Button>
                          <Button size="sm" variant="secondary" onClick={() => act(r.id, "reject")} disabled={busyId === r.id}>{t("stplan.admin.reject")}</Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="text-lg font-bold">{t("stplan.admin.promos")}</h2>
        <div className="mt-4 grid gap-2 sm:grid-cols-5">
          <Input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder={t("stplan.admin.code")} dir="ltr" />
          <Input value={form.percentOff} onChange={(e) => setForm({ ...form, percentOff: e.target.value })} placeholder="%" type="number" min={1} max={90} />
          <Input value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} type="date" title={t("stplan.admin.expires")} />
          <Input value={form.maxUses} onChange={(e) => setForm({ ...form, maxUses: e.target.value })} placeholder={t("stplan.admin.maxUses")} type="number" min={1} />
          <Button onClick={addPromo} disabled={form.code.trim().length < 3}>{t("stplan.admin.addCode")}</Button>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {promos.map((p) => (
            <div key={p.code} className={cn("flex items-center gap-3 rounded-xl border px-3 py-2 text-sm", p.active ? "border-emerald-300 dark:border-emerald-500/40" : "border-slate-200 opacity-60 dark:border-slate-800")}>
              <span className="font-mono font-bold" dir="ltr">{p.code}</span>
              <span>−{p.percentOff}%</span>
              <span className="text-xs text-slate-500">{p.uses}{p.maxUses ? `/${p.maxUses}` : ""} · {day(p.expiresAt)}</span>
              <button className="text-xs text-brand-teal underline" onClick={() => togglePromo(p)}>
                {t(p.active ? "stplan.admin.disable" : "stplan.admin.enable")}
              </button>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
