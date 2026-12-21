"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import useAuthStore from "@/store/authStore";
import { parseApiValidation } from "@/lib/validation";
import { fetchManualPaymentSettings, type ManualPaymentSettings } from "@/features/escrow/api/payments.api";
import { PLANS, YEARLY_DISCOUNT_PCT, amountDue, monthlyShown, type Billing, type PlanDef, type PlanId } from "./plans";
import { checkPromo, fetchEntitlement, requestPlan, type Entitlement } from "./plans.api";

const COPPER = "#c97a51";

/** What every plan includes: the whole tool (plans differ only by projects and support). */
const COMMON = ["stplan.f.read", "stplan.f.design", "stplan.f.sheets", "stplan.f.report", "stplan.f.model"];

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** Structural assistant plans: a dark, bold pricing page with a monthly / yearly toggle. */
export function PricingPage() {
  const { t } = useI18n();
  const user = useAuthStore((s) => s.user);
  const [billing, setBilling] = useState<Billing>("MONTHLY");
  const [chosen, setChosen] = useState<PlanId | null>(null);
  const [code, setCode] = useState("");
  const [promo, setPromo] = useState<{ code: string; pct: number } | null>(null);
  const [promoMsg, setPromoMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ent, setEnt] = useState<Entitlement | null>(null);
  const [pay, setPay] = useState<ManualPaymentSettings | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!user) return;
    fetchEntitlement().then(setEnt).catch(() => undefined);
    fetchManualPaymentSettings().then(setPay).catch(() => undefined);
  }, [user]);

  const pctOff = promo?.pct ?? 0;
  const plan = PLANS.find((p) => p.id === chosen) ?? null;

  const choose = (p: PlanDef) => {
    if (p.id === "FREE") return;
    setChosen(p.id);
    setDone(false);
    setError(null);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };

  const applyCode = async () => {
    const c = code.trim();
    if (!c) return;
    try {
      const r = await checkPromo(c);
      if (r.valid) {
        setPromo({ code: r.code, pct: r.percentOff });
        setPromoMsg({ ok: true, text: t("stplan.promo.ok", { p: r.percentOff }) });
      } else {
        setPromo(null);
        setPromoMsg({ ok: false, text: t("stplan.promo.bad") });
      }
    } catch {
      setPromoMsg({ ok: false, text: t("stplan.promo.bad") });
    }
  };

  const submit = async () => {
    if (!plan || ref.trim().length < 3 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await requestPlan({ plan: plan.id, billing, promoCode: promo?.code, transferRef: ref.trim() });
      setDone(true);
      fetchEntitlement().then(setEnt).catch(() => undefined);
    } catch (e) {
      setError(parseApiValidation(e).message || t("stplan.req.error"));
    } finally {
      setBusy(false);
    }
  };

  const faqs = [1, 2, 3, 4, 5, 6];
  const nextPath = "/structural/pricing";

  return (
    <div className="mx-auto max-w-7xl">
      <div className="relative overflow-hidden rounded-[2rem] bg-[#041718] px-5 py-12 text-white shadow-2xl sm:px-10 sm:py-16">
        <div aria-hidden className="pointer-events-none absolute -top-40 start-1/2 h-[28rem] w-[28rem] -translate-x-1/2 rounded-full bg-[#12595a]/60 blur-[120px]" />
        <div aria-hidden className="pointer-events-none absolute -bottom-40 -end-20 h-96 w-96 rounded-full bg-[#c97a51]/25 blur-[120px]" />
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(rgba(255,255,255,.6)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.6)_1px,transparent_1px)] [background-size:40px_40px]" />

        {/* heading */}
        <div className="relative mx-auto max-w-3xl text-center">
          <p className="text-xs font-bold uppercase tracking-[0.3em] text-[#f0b892]">{t("stplan.kicker")}</p>
          <h1 className="mt-4 text-4xl font-black tracking-tight sm:text-6xl">{t("stplan.title")}</h1>
          <p className="mx-auto mt-4 max-w-2xl text-base text-teal-50/70 sm:text-lg">{t("stplan.subtitle")}</p>

          {/* toggle */}
          <div className="mt-8 inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 p-1 backdrop-blur" role="tablist">
            {(["MONTHLY", "YEARLY"] as Billing[]).map((b) => (
              <button
                key={b}
                role="tab"
                aria-selected={billing === b}
                onClick={() => setBilling(b)}
                className={cn(
                  "flex items-center gap-2 rounded-full px-5 py-2 text-sm font-semibold transition",
                  billing === b ? "bg-white text-[#041718] shadow" : "text-teal-50/70 hover:text-white",
                )}
              >
                {t(b === "MONTHLY" ? "stplan.monthly" : "stplan.yearly")}
                {b === "YEARLY" && (
                  <span className="rounded-full px-2 py-0.5 text-[11px] font-bold text-white" style={{ background: COPPER }}>
                    −{YEARLY_DISCOUNT_PCT}%
                  </span>
                )}
              </button>
            ))}
          </div>
          {ent && (
            <p className="mt-4 text-sm text-teal-50/70">
              {t("stplan.current", { plan: t(`stplan.plan.${ent.plan}`), n: ent.remaining, q: ent.quota })}
            </p>
          )}
        </div>

        {/* plans */}
        <div className="relative mt-12 grid gap-5 md:grid-cols-2 xl:grid-cols-4">
          {PLANS.map((p) => {
            const price = monthlyShown(p, billing, p.id === "FREE" ? 0 : pctOff);
            const isCurrent = ent?.plan === p.id;
            return (
              <div
                key={p.id}
                className={cn(
                  "relative flex flex-col rounded-3xl border p-6 transition",
                  p.popular
                    ? "border-[#c97a51] bg-gradient-to-b from-[#c97a51]/20 via-white/[0.06] to-white/[0.03] shadow-[0_0_60px_-12px_rgba(201,122,81,0.6)] xl:-translate-y-3"
                    : "border-white/10 bg-white/[0.04] hover:border-white/25",
                )}
              >
                {p.popular && (
                  <span className="absolute -top-3 start-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-white rtl:translate-x-1/2" style={{ background: COPPER }}>
                    {t("stplan.popular")}
                  </span>
                )}
                <h2 className="text-lg font-bold">{t(`stplan.plan.${p.id}`)}</h2>
                <p className="mt-1 min-h-10 text-sm text-teal-50/60">{t(`stplan.desc.${p.id}`)}</p>
                <div className="mt-5 flex items-end gap-1">
                  <span className="text-5xl font-black tracking-tight">${fmt(price)}</span>
                  <span className="mb-1.5 text-sm text-teal-50/60">{p.id === "FREE" ? "" : t("stplan.perMonth")}</span>
                </div>
                <p className="mt-1 min-h-5 text-xs text-teal-50/50">
                  {p.id === "FREE"
                    ? t("stplan.freeForever")
                    : billing === "YEARLY"
                      ? t("stplan.billedYearly", { a: fmt(amountDue(p, "YEARLY", pctOff)) })
                      : t("stplan.billedMonthly")}
                </p>

                <div className="mt-5 rounded-2xl border border-white/10 bg-black/20 px-4 py-3">
                  <p className="text-3xl font-black" style={{ color: p.popular ? "#f0b892" : undefined }}>{p.projects}</p>
                  <p className="text-xs text-teal-50/60">{t(p.id === "FREE" ? "stplan.projectsLifetime" : "stplan.projectsMonth")}</p>
                </div>

                <ul className="mt-5 flex-1 space-y-2.5 text-sm">
                  {[...COMMON, `stplan.support.${p.id}`].map((k) => (
                    <li key={k} className="flex items-start gap-2.5">
                      <span className={cn("mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold", p.popular ? "bg-[#c97a51] text-white" : "bg-teal-400/15 text-teal-300")}>✓</span>
                      <span className="text-teal-50/85">{t(k)}</span>
                    </li>
                  ))}
                </ul>

                {p.id === "FREE" ? (
                  <Link href="/structural" className="mt-6 block rounded-xl border border-white/20 px-4 py-3 text-center text-sm font-semibold transition hover:bg-white/10">
                    {t("stplan.startFree")}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => choose(p)}
                    className={cn(
                      "mt-6 rounded-xl px-4 py-3 text-sm font-bold transition",
                      p.popular ? "text-white shadow-lg shadow-[#c97a51]/30 hover:brightness-110" : "bg-white text-[#041718] hover:bg-teal-50",
                      chosen === p.id && "ring-2 ring-[#f0b892] ring-offset-2 ring-offset-[#041718]",
                    )}
                    style={p.popular ? { background: COPPER } : undefined}
                  >
                    {isCurrent ? t("stplan.renew") : t("stplan.choose")}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <p className="relative mt-8 text-center text-xs text-teal-50/50">{t("stplan.allPlansNote")}</p>

        {/* request form */}
        <div ref={formRef} className="relative mx-auto mt-14 max-w-3xl scroll-mt-24">
          <div className="rounded-3xl border border-white/10 bg-white/[0.05] p-6 backdrop-blur sm:p-8">
            <h2 className="text-2xl font-bold">{t("stplan.req.title")}</h2>
            <p className="mt-1 text-sm text-teal-50/60">{t("stplan.req.hint")}</p>

            {/* promo code */}
            <div className="mt-6">
              <label className="text-xs font-semibold uppercase tracking-wider text-teal-50/60" htmlFor="promo">{t("stplan.promo.label")}</label>
              <div className="mt-2 flex gap-2">
                <input
                  id="promo"
                  value={code}
                  onChange={(e) => { setCode(e.target.value.toUpperCase()); setPromoMsg(null); }}
                  placeholder={t("stplan.promo.placeholder")}
                  dir="ltr"
                  className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/30 px-4 py-2.5 text-sm uppercase tracking-wider text-white placeholder:normal-case placeholder:tracking-normal placeholder:text-teal-50/40 focus:border-[#c97a51] focus:outline-none"
                />
                <button type="button" onClick={applyCode} className="rounded-xl border border-white/20 px-4 text-sm font-semibold hover:bg-white/10">
                  {t("stplan.promo.apply")}
                </button>
              </div>
              {promoMsg && <p className={cn("mt-2 text-sm", promoMsg.ok ? "text-emerald-300" : "text-rose-300")}>{promoMsg.text}</p>}
            </div>

            {!plan ? (
              <p className="mt-6 rounded-xl border border-dashed border-white/15 px-4 py-6 text-center text-sm text-teal-50/60">{t("stplan.req.pick")}</p>
            ) : !user ? (
              <div className="mt-6 rounded-xl bg-black/25 p-5 text-sm">
                <p>{t("stplan.req.signin")}</p>
                <Link href={`/login?next=${encodeURIComponent(nextPath)}`} className="mt-3 inline-block rounded-xl px-5 py-2.5 font-bold text-white" style={{ background: COPPER }}>
                  {t("auth.signin")}
                </Link>
              </div>
            ) : done ? (
              <div className="mt-6 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-5 text-sm text-emerald-100">
                <p className="font-bold">✔ {t("stplan.req.doneTitle")}</p>
                <p className="mt-1 text-emerald-100/80">{t("stplan.req.doneBody")}</p>
              </div>
            ) : (
              <div className="mt-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-black/25 px-5 py-4">
                  <div>
                    <p className="text-xs text-teal-50/60">{t("stplan.req.summary")}</p>
                    <p className="font-bold">
                      {t(`stplan.plan.${plan.id}`)} · {t(billing === "MONTHLY" ? "stplan.monthly" : "stplan.yearly")} · {plan.projects} {t("stplan.projectsMonth")}
                    </p>
                  </div>
                  <div className="text-end">
                    <p className="text-xs text-teal-50/60">{t("stplan.req.due")}</p>
                    <p className="text-3xl font-black" style={{ color: "#f0b892" }}>${fmt(amountDue(plan, billing, pctOff))}</p>
                    {pctOff > 0 && <p className="text-xs text-emerald-300">{t("stplan.promo.applied", { c: promo!.code, p: pctOff })}</p>}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 p-5 text-sm">
                  <p className="font-semibold">{t("stplan.req.howTitle")}</p>
                  <ol className="mt-2 list-decimal space-y-1 ps-5 text-teal-50/75">
                    <li>{t("stplan.req.how1")}</li>
                    <li>{t("stplan.req.how2")}</li>
                    <li>{t("stplan.req.how3")}</li>
                  </ol>
                  {pay && (pay.instapayAccounts.some((a) => a.enabled) || pay.bankAccounts.some((a) => a.enabled)) ? (
                    <div className="mt-4 grid gap-2 sm:grid-cols-2">
                      {pay.instapayAccounts.filter((a) => a.enabled).map((a) => (
                        <div key={a.id} className="rounded-xl bg-black/25 px-4 py-3">
                          <p className="text-xs text-teal-50/60">InstaPay</p>
                          <p className="font-mono font-semibold" dir="ltr">{a.account}</p>
                          {a.accountHolder && <p className="text-xs text-teal-50/60">{a.accountHolder}</p>}
                        </div>
                      ))}
                      {pay.bankAccounts.filter((a) => a.enabled).map((a) => (
                        <div key={a.id} className="rounded-xl bg-black/25 px-4 py-3">
                          <p className="text-xs text-teal-50/60">{a.bankName} · {a.currency}</p>
                          <p className="font-mono text-sm font-semibold" dir="ltr">{a.iban || a.accountNumber}</p>
                          <p className="text-xs text-teal-50/60">{a.accountHolder}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-teal-50/60">{t("stplan.req.noAccounts")}</p>
                  )}
                  <p className="mt-3 text-xs text-teal-50/50">{t("stplan.req.egp")}</p>
                </div>

                <div>
                  <label htmlFor="tref" className="text-xs font-semibold uppercase tracking-wider text-teal-50/60">{t("stplan.req.ref")}</label>
                  <input
                    id="tref"
                    value={ref}
                    onChange={(e) => setRef(e.target.value)}
                    maxLength={100}
                    placeholder={t("stplan.req.refPh")}
                    dir="ltr"
                    className="mt-2 w-full rounded-xl border border-white/15 bg-black/30 px-4 py-2.5 text-sm text-white placeholder:text-teal-50/40 focus:border-[#c97a51] focus:outline-none"
                  />
                </div>
                {ent?.pending && <p className="text-sm text-amber-200">{t("stplan.req.hasPending")}</p>}
                {error && <p className="text-sm text-rose-300">{error}</p>}
                <button
                  type="button"
                  onClick={submit}
                  disabled={ref.trim().length < 3 || busy || !!ent?.pending}
                  className="w-full rounded-xl px-5 py-3.5 text-base font-bold text-white shadow-lg shadow-[#c97a51]/30 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                  style={{ background: COPPER }}
                >
                  {busy ? t("stplan.req.sending") : t("stplan.req.send")}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* FAQ */}
        <div className="relative mx-auto mt-16 max-w-3xl">
          <h2 className="text-center text-3xl font-black">{t("stplan.faq.title")}</h2>
          <div className="mt-8 divide-y divide-white/10 overflow-hidden rounded-3xl border border-white/10 bg-white/[0.03]">
            {faqs.map((n) => (
              <details key={n} className="group px-6 py-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                  {t(`stplan.faq.q${n}`)}
                  <span className="text-xl text-[#f0b892] transition group-open:rotate-45">+</span>
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-teal-50/70">{t(`stplan.faq.a${n}`)}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
