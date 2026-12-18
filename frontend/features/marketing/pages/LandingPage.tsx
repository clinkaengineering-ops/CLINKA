"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar, Button, Card, VerifiedBadge } from "@/components/UI";
import { BlueprintBackground, HeroLogoMark } from "@/components/BlueprintBackground";
import { IconArrow, IconCheck, IconShield, IconStar } from "@/components/Icons";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { formatMoney } from "@/features/escrow/utils/formatMoney";
import { PROJECT_CATEGORIES, labelOf } from "@/features/projects/utils/projectCategories";
import { JoinAsEngineerButton } from "../components/JoinAsEngineerButton";
import { useLandingData } from "../hooks/useLandingData";
import { Reveal } from "@/components/Reveal";

const SERVICE_KEY: Record<string, string> = {
  DESIGN: "service.design",
  SUPERVISION: "service.supervision",
  REVIEW: "service.review",
};

export function LandingPage() {
  const { t, lang } = useI18n();
  const router = useRouter();
  const { data, loading } = useLandingData();
  const [query, setQuery] = useState("");
  const [audience, setAudience] = useState<"client" | "engineer">("client");

  function startProject(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    router.push(q ? `/projects?create=1&title=${encodeURIComponent(q.slice(0, 100))}` : "/projects?create=1");
  }

  const stats = data?.stats;
  const engineers = data?.featuredEngineers ?? [];
  const openProjects = data?.openProjectsPreview ?? [];
  const testimonials = data?.testimonials ?? [];

  const steps = (audience === "client" ? ["c1", "c2", "c3", "c4"] : ["e1", "e2", "e3", "e4"]).map(
    (k, i) => ({ n: i + 1, title: t(`home.how.${k}.t`), text: t(`home.how.${k}.d`) }),
  );

  return (
    <div className="overflow-x-hidden">
      {/* ── HERO ─────────────────────────────────────────────── */}
      <section className="relative">
        <BlueprintBackground />
        <div className="relative mx-auto grid max-w-7xl gap-12 px-4 pb-16 pt-12 sm:px-6 sm:pt-16 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-center lg:pb-24 lg:pt-20">
          <div className="animate-fade-up">
            <span className="inline-flex items-center gap-2 rounded-full bg-electric-100 px-3.5 py-1.5 text-xs font-bold text-electric-700 dark:bg-electric-500/15 dark:text-electric-300">
              <span className="h-2 w-2 rounded-full bg-brand-teal dark:bg-electric-300" />
              {t("home.hero.badge")}
            </span>
            <h1 className="mt-5 text-4xl font-extrabold leading-[1.3] tracking-tight text-slate-900 dark:text-white sm:text-5xl lg:text-6xl">
              {t("home.hero.title1")}
              <span className="block text-brand-teal dark:text-brand-copper">{t("home.hero.title2")}</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-8 text-slate-600 dark:text-slate-400">
              {t("home.hero.subtitle")}
            </p>

            <form
              onSubmit={startProject}
              className="mt-8 flex flex-col gap-2 rounded-2xl border border-navy-200 bg-white p-2 shadow-lg shadow-brand-teal/5 dark:border-slate-700 dark:bg-slate-900 sm:flex-row"
            >
              <label htmlFor="home-project" className="sr-only">
                {t("home.hero.inputLabel")}
              </label>
              <input
                id="home-project"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("home.hero.inputPh")}
                className="min-h-12 min-w-0 flex-1 bg-transparent px-3 text-base text-slate-900 outline-none placeholder:text-slate-400 dark:text-white"
              />
              <Button type="submit" size="lg" icon={<IconArrow width={18} height={18} className="rtl:rotate-180" />}>
                {t("home.hero.cta")}
              </Button>
            </form>
            <p className="mt-2.5 px-1 text-sm text-slate-500 dark:text-slate-400">{t("home.hero.noAccount")}</p>

            <div className="mt-6 flex flex-wrap gap-2">
              {PROJECT_CATEGORIES.map((c) => (
                <Link
                  key={c.id}
                  href={`/projects?create=1&category=${c.id}`}
                  className="min-h-10 rounded-full border border-navy-200 bg-white/80 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:border-brand-teal hover:text-brand-teal dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-300 dark:hover:border-electric-300 dark:hover:text-electric-300"
                >
                  {labelOf(c.label, lang)}
                </Link>
              ))}
            </div>
          </div>

          {/* Real engineers on the platform */}
          <div className="relative flex flex-col gap-3">
            <HeroLogoMark className="absolute left-1/2 top-1/2 -z-0 w-[125%] max-w-[560px] -translate-x-1/2 -translate-y-1/2 opacity-[0.16] dark:opacity-[0.22]" />
            <p className="relative text-sm font-bold text-slate-500 dark:text-slate-400">{t("home.hero.engineersNow")}</p>
            {loading &&
              [0, 1, 2].map((i) => (
                <div key={i} className="relative h-[76px] animate-pulse rounded-2xl bg-white/70 dark:bg-slate-900/70" />
              ))}
            {engineers.slice(0, 3).map((e) => (
              <Link
                key={e.id}
                href={`/engineers/${e.slug || e.id}`}
                className="hover-lift relative flex items-center gap-4 rounded-2xl border border-electric-100 bg-white/75 p-4 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/70"
              >
                <Avatar name={e.name} src={e.avatarUrl ?? undefined} size={52} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                    <span className="truncate">{e.name}</span>
                    <VerifiedBadge size={15} />
                  </p>
                  <p className="truncate text-sm text-slate-500 dark:text-slate-400">
                    {e.headline || t(`spec.${e.specialty}`)}
                    {e.nationality ? ` · ${e.nationality}` : ""}
                  </p>
                </div>
                <div className="shrink-0 text-end text-sm">
                  {e.projectCount > 0 ? (
                    <p className="flex items-center gap-1 font-extrabold text-brand-copper-strong dark:text-brand-copper">
                      <IconStar width={14} height={14} /> {e.rating.toFixed(1)}
                    </p>
                  ) : e.yearsOfExperience ? (
                    <p className="font-bold text-slate-700 dark:text-slate-300">
                      {t("home.hero.years", { n: e.yearsOfExperience })}
                    </p>
                  ) : null}
                  {e.hourlyRateUSD ? (
                    <p className="text-xs text-slate-500">{t("home.hero.perHour", { n: e.hourlyRateUSD })}</p>
                  ) : null}
                </div>
              </Link>
            ))}
            <Link href="/engineers" className="relative px-1 text-sm font-bold text-brand-teal hover:underline dark:text-electric-300">
              {t("home.hero.allEngineers")}
            </Link>
          </div>
        </div>
      </section>

      {/* ── TRUST STRIP (live numbers) ───────────────────────── */}
      <section className="border-y border-electric-100 bg-white dark:border-slate-900 dark:bg-slate-900/40">
        <div className="mx-auto grid max-w-7xl grid-cols-2 gap-6 px-4 py-8 sm:px-6 lg:grid-cols-4">
          {[
            { big: stats ? `${stats.verifiedEngineers}+` : "—", label: t("home.stats.engineers") },
            stats?.engineerCountries && stats.engineerCountries > 1
              ? { big: String(stats.engineerCountries), label: t("home.stats.countries") }
              : { big: t("home.stats.freeBig"), label: t("home.stats.free") },
            { big: stats ? `${stats.totalBids}+` : "—", label: t("home.stats.bids") },
            { big: "100%", label: t("home.stats.escrow") },
          ].map((s, i) => (
            <Reveal key={s.label} delay={i * 90}>
              <p className="text-3xl font-extrabold text-brand-teal dark:text-electric-300">{s.big}</p>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{s.label}</p>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ── SERVICES ─────────────────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
        <div className="max-w-2xl">
          <h2 className="text-3xl font-extrabold sm:text-4xl">{t("home.services.title")}</h2>
          <p className="mt-3 text-slate-600 dark:text-slate-400">{t("home.services.subtitle")}</p>
        </div>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {PROJECT_CATEGORIES.map((c, i) => (
            <Reveal key={c.id} delay={(i % 3) * 90}>
            <Link
              href={`/projects?create=1&category=${c.id}`}
              className="hover-lift group block h-full rounded-2xl border border-electric-100 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
            >
              <span className="text-sm font-extrabold text-brand-copper">0{i + 1}</span>
              <h3 className="mt-2 text-xl font-bold">{labelOf(c.label, lang)}</h3>
              <p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-400">{labelOf(c.hint, lang)}</p>
              <span className="mt-4 inline-flex items-center gap-1.5 text-sm font-bold text-brand-teal dark:text-electric-300">
                {t("home.services.start")}
                <IconArrow width={14} height={14} className="transition group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5" />
              </span>
            </Link>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ── HOW IT WORKS ─────────────────────────────────────── */}
      <section id="how" className="border-y border-electric-100 bg-white py-16 dark:border-slate-900 dark:bg-slate-900/40 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <h2 className="text-center text-3xl font-extrabold sm:text-4xl">{t("home.how.title")}</h2>
          <div className="mx-auto mt-6 flex w-fit gap-1 rounded-xl bg-electric-50 p-1 dark:bg-slate-800" role="group">
            {(["client", "engineer"] as const).map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={audience === a}
                onClick={() => setAudience(a)}
                className={cn(
                  "min-h-10 rounded-lg px-5 text-sm font-bold transition",
                  audience === a
                    ? "bg-white text-brand-teal shadow-sm dark:bg-slate-950 dark:text-electric-300"
                    : "text-slate-600 dark:text-slate-400",
                )}
              >
                {t(`home.how.${a}`)}
              </button>
            ))}
          </div>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((s, i) => (
              <Reveal key={`${audience}-${s.n}`} delay={i * 90} className="rounded-2xl border border-electric-100 bg-brand-ice p-6 dark:border-slate-800 dark:bg-slate-950">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-teal font-extrabold text-white">
                  {s.n}
                </span>
                <h3 className="mt-4 text-lg font-bold">{s.title}</h3>
                <p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-400">{s.text}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* ── STRUCTURAL ASSISTANT ─────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20">
        <Reveal className="grid items-center gap-10 overflow-hidden rounded-3xl border border-[#c97a51]/30 bg-gradient-to-br from-[#c97a51]/10 via-white to-electric-50 p-8 dark:from-[#c97a51]/15 dark:via-slate-950 dark:to-slate-900 sm:p-12 lg:grid-cols-2">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-[#c97a51]/15 px-3 py-1 text-xs font-bold text-[#a85f3a] dark:text-[#e3a07c]">
              {t("home.st.badge")}
            </p>
            <h2 className="mt-4 text-3xl font-extrabold leading-snug sm:text-4xl">{t("home.st.title")}</h2>
            <p className="mt-4 leading-8 text-slate-600 dark:text-slate-300">{t("home.st.body")}</p>
            <ul className="mt-6 space-y-2 text-sm">
              {[1, 2, 3, 4].map((n) => (
                <li key={n} className="flex items-start gap-2">
                  <IconCheck width={18} height={18} className="mt-0.5 shrink-0 text-emerald-600" />
                  <span>{t(`home.st.p${n}`)}</span>
                </li>
              ))}
            </ul>
            <Link href="/structural" className="mt-8 inline-block">
              <Button size="lg">
                {t("home.st.cta")} <IconArrow width={16} height={16} className="rtl:rotate-180" />
              </Button>
            </Link>
          </div>
          <svg viewBox="0 0 320 240" className="w-full text-brand-teal dark:text-electric-300" aria-hidden>
            {/* a small framing plan: axes, columns, beams, slab bars */}
            {[40, 140, 280].map((x, i) => (
              <g key={`x${i}`}>
                <line x1={x} y1={20} x2={x} y2={220} stroke="currentColor" strokeDasharray="6 4" opacity=".35" />
                <circle cx={x} cy={12} r={9} fill="none" stroke="#c97a51" />
              </g>
            ))}
            {[40, 120, 200].map((y, i) => (
              <line key={`y${i}`} x1={20} y1={y} x2={300} y2={y} stroke="currentColor" strokeDasharray="6 4" opacity=".35" />
            ))}
            {[40, 120, 200].map((y) =>
              [40, 140, 280].map((x) => <rect key={`${x}-${y}`} x={x - 7} y={y - 10} width={14} height={20} fill="currentColor" />),
            )}
            {[40, 120, 200].map((y) => (
              <rect key={`b${y}`} x={40} y={y - 4} width={240} height={8} fill="currentColor" opacity=".25" />
            ))}
            {[40, 140, 280].map((x) => (
              <rect key={`v${x}`} x={x - 4} y={40} width={8} height={160} fill="currentColor" opacity=".25" />
            ))}
            <path d="M60 80 h60 M60 160 h60 M160 80 h100 M160 160 h100" stroke="#c97a51" strokeWidth="2" />
            <path d="M90 55 v50 M210 55 v50 M90 135 v50 M210 135 v50" stroke="#c97a51" strokeWidth="2" opacity=".7" />
          </svg>
        </Reveal>
      </section>

      {/* ── ESCROW ───────────────────────────────────────────── */}
      <section className="bg-navy-950 text-white">
        <div className="mx-auto grid max-w-7xl gap-12 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-2 lg:items-center">
          <div>
            <p className="flex items-center gap-2 text-sm font-bold text-brand-copper">
              <IconShield width={16} height={16} /> {t("home.escrow.badge")}
            </p>
            <h2 className="mt-3 text-3xl font-extrabold leading-snug sm:text-4xl">{t("home.escrow.title")}</h2>
            <p className="mt-4 leading-8 text-slate-300">{t("home.escrow.body")}</p>
          </div>
          <ol className="flex flex-col gap-3">
            {[1, 2, 3, 4].map((n) => (
              <li key={n}>
                <Reveal delay={n * 110} className="flex items-center gap-4 rounded-2xl border border-white/10 bg-white/5 p-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-copper font-extrabold text-navy-950">
                  {n}
                </span>
                <div>
                  <p className="font-bold">{t(`home.escrow.s${n}.t`)}</p>
                  <p className="mt-0.5 text-sm text-slate-300">{t(`home.escrow.s${n}.d`)}</p>
                </div>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── OPEN PROJECTS (live) ─────────────────────────────── */}
      {openProjects.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-3xl font-extrabold sm:text-4xl">{t("home.open.title")}</h2>
              <p className="mt-2 text-slate-600 dark:text-slate-400">{t("home.open.subtitle")}</p>
            </div>
            <Link href="/projects" className="font-bold text-brand-teal hover:underline dark:text-electric-300">
              {t("home.open.all")}
            </Link>
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {openProjects.map((p, i) => (
              <Reveal key={p.id} delay={i * 100}>
              <Link
                href={`/projects?id=${p.id}`}
                className="hover-lift flex h-full flex-col gap-3 rounded-2xl border border-electric-100 bg-white p-6 dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="w-fit rounded-full bg-brand-copper/15 px-3 py-1 text-xs font-bold text-brand-copper-strong dark:text-brand-copper">
                  {t(SERVICE_KEY[p.serviceType] ?? "service.design")}
                </span>
                <h3 className="text-lg font-bold">{p.title}</h3>
                <p className="line-clamp-3 whitespace-pre-line text-sm leading-7 text-slate-600 dark:text-slate-400">
                  {p.description}
                </p>
                <div className="mt-auto flex justify-between border-t border-slate-100 pt-3 text-sm dark:border-slate-800">
                  <span className="font-extrabold">{formatMoney(p.budget)}</span>
                  <span className="font-bold text-brand-teal dark:text-electric-300">
                    {t("home.open.bids", { n: p.bidCount })}
                  </span>
                </div>
              </Link>
              </Reveal>
            ))}
          </div>
        </section>
      )}

      {/* ── TESTIMONIALS (real reviews) ──────────────────────── */}
      {testimonials.length > 0 && (
        <section className="border-t border-electric-100 bg-white py-16 dark:border-slate-900 dark:bg-slate-900/40 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6">
            <h2 className="text-3xl font-extrabold sm:text-4xl">{t("home.reviews.title")}</h2>
            <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {testimonials.map((r, i) => (
                <Reveal key={i} delay={i * 100}>
                <Card className="h-full p-6">
                  <p className="text-brand-copper" aria-label={t("home.reviews.stars", { n: r.rating })}>
                    {"★".repeat(r.rating)}
                  </p>
                  <p className="mt-3 leading-8 text-slate-700 dark:text-slate-300">“{r.quote}”</p>
                  <p className="mt-4 text-sm font-bold">{r.name}</p>
                  <p className="text-xs text-slate-500">{t("home.reviews.about", { name: r.role })}</p>
                </Card>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ── FAQ ──────────────────────────────────────────────── */}
      <section className="mx-auto max-w-3xl px-4 py-16 sm:px-6 sm:py-24">
        <h2 className="text-center text-3xl font-extrabold sm:text-4xl">{t("home.faq.title")}</h2>
        <div className="mt-8 flex flex-col gap-3">
          {[1, 2, 3, 4, 5].map((n) => (
            <Reveal key={n} delay={n * 60}>
            <details
              className="group rounded-2xl border border-electric-100 bg-white p-5 dark:border-slate-800 dark:bg-slate-900"
            >
              <summary className="cursor-pointer list-none font-bold marker:hidden">
                <span className="flex items-center justify-between gap-3">
                  {t(`home.faq.q${n}`)}
                  <span className="text-brand-teal transition group-open:rotate-45 dark:text-electric-300">+</span>
                </span>
              </summary>
              <p className="mt-3 leading-8 text-slate-600 dark:text-slate-400">{t(`home.faq.a${n}`)}</p>
            </details>
            </Reveal>
          ))}
        </div>
      </section>

      {/* ── FINAL CTA ────────────────────────────────────────── */}
      <section className="mx-auto max-w-7xl px-4 pb-20 sm:px-6">
        <Reveal className="relative overflow-hidden rounded-3xl bg-brand-teal px-6 py-12 text-white sm:px-12">
          <div aria-hidden="true" className="pointer-events-none absolute -inset-[120px] bp-grid bp-drift opacity-60 invert" />
          <HeroLogoMark className="absolute -bottom-16 end-4 w-64 opacity-20 sm:w-80" />
          <div className="relative flex flex-wrap items-center justify-between gap-6">
            <div className="max-w-xl">
              <h2 className="text-3xl font-extrabold leading-snug">{t("home.cta.title")}</h2>
              <p className="mt-2 text-electric-100">{t("home.cta.subtitle")}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/projects?create=1">
                <Button size="lg" className="!bg-white !text-electric-700 hover:!bg-electric-50">
                  <IconCheck width={16} height={16} /> {t("home.cta.start")}
                </Button>
              </Link>
              <JoinAsEngineerButton />
            </div>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
