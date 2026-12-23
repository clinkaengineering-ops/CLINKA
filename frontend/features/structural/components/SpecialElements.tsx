"use client";

// Special elements beside the floors: a concrete dome on its ring beam, a
// minaret, a steel roof truss — each designed on its own from a few numbers
// the engineer types, with the platform's code, as a preliminary design.

import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import { Card } from "@/components/UI";
import type { DesignInputs, DesignResult } from "../engine/types";
import { withCode } from "../engine/codes/active";
import { designDome } from "../engine/special/dome";
import { designMinaret } from "../engine/special/minaret";
import { designTruss } from "../engine/special/truss";
import type { SpecialInputs } from "../engine/special/link";

type Kind = "dome" | "minaret" | "truss";

function Field({ label, value, onChange, step = 0.5, suffix }: { label: string; value: number; onChange: (v: number) => void; step?: number; suffix?: string }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-slate-600 dark:text-slate-300">
      {label}
      <span className="flex items-center gap-1">
        <input
          type="number"
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-24 rounded-lg border border-slate-300 bg-transparent px-2 py-1 text-sm dark:border-slate-700"
        />
        {suffix && <span className="text-slate-500">{suffix}</span>}
      </span>
    </label>
  );
}

function Rows({ rows }: { rows: [string, string | number][] }) {
  return (
    <table className="mt-3 w-full text-sm">
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k} className="border-b border-slate-100 dark:border-slate-800">
            <td className="py-1 text-slate-500">{k}</td>
            <td className="py-1 font-medium">{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function SpecialElements({ inputs, design, minaretDiameter, onChange }: { inputs: DesignInputs; design: DesignResult | null; /** a minaret was found on the plan: its outer diameter, m */ minaretDiameter?: number; onChange?: (sp: SpecialInputs | undefined) => void }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<Kind>(minaretDiameter ? "minaret" : "dome");
  const profile = inputs.profile ?? "EG";
  // dome
  const [dSpan, setDSpan] = useState(10);
  const [dRise, setDRise] = useState(4);
  const [dSupports, setDSupports] = useState(8);
  // minaret
  const [mH, setMH] = useState(30);
  const [mD, setMD] = useState(minaretDiameter ?? 3);
  const [mW, setMW] = useState(25);
  const [mTop, setMTop] = useState(100);
  // a cantilever's seismic coefficient: the building's spectral value with a behaviour factor of 2
  const L = design?.lateral;
  const csDefault = Math.round(Math.max(0.1, L ? (L.sbc ? L.sbc.cs * (L.R / 2) : L.sd * (L.R / 2)) : 0.12) * 100) / 100;
  const [mCs, setMCs] = useState<number | null>(null);
  // truss
  const [tSpan, setTSpan] = useState(18);
  const [tDepth, setTDepth] = useState(1.8);
  const [tSpacing, setTSpacing] = useState(5);
  const [tDead, setTDead] = useState(0.5);
  const [tLive, setTLive] = useState(0.6);

  const result = useMemo(() => {
    try {
      return withCode(profile, () => {
        if (kind === "dome") return { kind, r: designDome({ span: dSpan * 1000, rise: dRise * 1000, finishes: 1.5, live: 0.75, fcu: inputs.fcu, fy: inputs.fy, supports: dSupports }) } as const;
        if (kind === "minaret")
          return { kind, r: designMinaret({ height: mH, diameter: mD * 1000, wall: mW * 10, windSpeed: inputs.windSpeed ?? 33, cs: mCs ?? csDefault, topWeight: mTop, fcu: inputs.fcu, fy: inputs.fy, soilBearing: inputs.soilBearing }) } as const;
        return { kind, r: designTruss({ span: tSpan, depth: tDepth, spacing: tSpacing, dead: tDead, live: tLive, fy: 275 }) } as const;
      });
    } catch {
      return null;
    }
  }, [kind, profile, dSpan, dRise, dSupports, mH, mD, mW, mTop, mCs, csDefault, tSpan, tDepth, tSpacing, tDead, tLive, inputs]);

  // the elements added to the project follow their numbers here
  const special = inputs.special;
  const valuesOf = (k: Kind): NonNullable<SpecialInputs[Kind]> =>
    (k === "dome" ? { span: dSpan, rise: dRise } : k === "minaret" ? { height: mH, diameter: mD, wall: mW, top: mTop, cs: mCs ?? csDefault } : { span: tSpan, depth: tDepth, spacing: tSpacing, dead: tDead, live: tLive }) as NonNullable<SpecialInputs[Kind]>;
  const included = !!special?.[kind];
  const toggle = (on: boolean) => {
    const next: SpecialInputs = { ...(special ?? {}) };
    if (on) (next as Record<Kind, unknown>)[kind] = valuesOf(kind);
    else delete next[kind];
    onChange?.(Object.keys(next).length ? next : undefined);
  };
  useEffect(() => {
    if (!onChange || !special) return;
    const next: SpecialInputs = { ...special };
    let changed = false;
    for (const k of ["dome", "minaret", "truss"] as Kind[]) {
      if (!special[k]) continue;
      const v = valuesOf(k);
      if (JSON.stringify(v) !== JSON.stringify(special[k])) {
        (next as Record<Kind, unknown>)[k] = v;
        changed = true;
      }
    }
    if (changed) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dSpan, dRise, mH, mD, mW, mTop, mCs, csDefault, tSpan, tDepth, tSpacing, tDead, tLive]);
  const placed = design?.special?.dome;

  const okBadge = (ok: boolean) => (
    <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", ok ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-red-500/15 text-red-700 dark:text-red-300")}>
      {ok ? t("st.sp.ok") : t("st.sp.review")}
    </span>
  );

  return (
    <Card className="p-5">
      <h3 className="font-semibold">{t("st.sp.title")}</h3>
      <p className="mt-1 text-xs text-slate-500">{t("st.sp.hint")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {(["dome", "minaret", "truss"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            className={cn("rounded-full border px-3 py-1 text-sm", kind === k ? "border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200" : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300")}
          >
            {t(`st.sp.${k}`)}
          </button>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="flex flex-wrap content-start gap-3">
          {kind === "dome" && (
            <>
              <Field label={t("st.sp.dome.span")} value={dSpan} onChange={setDSpan} suffix={t("st.unit.m")} />
              <Field label={t("st.sp.dome.rise")} value={dRise} onChange={setDRise} suffix={t("st.unit.m")} />
              <Field label={t("st.sp.dome.supports")} value={dSupports} onChange={(v) => setDSupports(Math.max(0, Math.round(v)))} step={1} />
            </>
          )}
          {kind === "minaret" && minaretDiameter !== undefined && <p className="mb-2 text-xs text-teal-700 dark:text-teal-300">{t("st.sp.min.fromPlan", { d: minaretDiameter })}</p>}
      {kind === "minaret" && (
            <>
              <Field label={t("st.sp.min.height")} value={mH} onChange={setMH} suffix={t("st.unit.m")} />
              <Field label={t("st.sp.min.diameter")} value={mD} onChange={setMD} step={0.1} suffix={t("st.unit.m")} />
              <Field label={t("st.sp.min.wall")} value={mW} onChange={setMW} step={1} suffix={t("st.unit.cm")} />
              <Field label={t("st.sp.min.top")} value={mTop} onChange={setMTop} step={10} suffix="kN" />
              <Field label={t("st.sp.min.cs")} value={mCs ?? csDefault} onChange={setMCs} step={0.01} suffix="g" />
            </>
          )}
          {kind === "truss" && (
            <>
              <Field label={t("st.sp.tr.span")} value={tSpan} onChange={setTSpan} suffix={t("st.unit.m")} />
              <Field label={t("st.sp.tr.depth")} value={tDepth} onChange={setTDepth} step={0.1} suffix={t("st.unit.m")} />
              <Field label={t("st.sp.tr.spacing")} value={tSpacing} onChange={setTSpacing} suffix={t("st.unit.m")} />
              <Field label={t("st.sp.tr.dead")} value={tDead} onChange={setTDead} step={0.05} suffix="kN/m²" />
              <Field label={t("st.sp.tr.live")} value={tLive} onChange={setTLive} step={0.05} suffix="kN/m²" />
            </>
          )}
        </div>

        <div>
          {!result && <p className="text-sm text-red-600">{t("st.sp.error")}</p>}
          {result?.kind === "dome" && (
            <>
              <div className="flex items-center gap-2">
                <svg viewBox="0 0 120 50" className="h-16 w-40 text-brand-teal dark:text-electric-300" aria-hidden>
                  <path d={`M10 40 Q60 ${40 - Math.min(38, (dRise / dSpan) * 2 * 50)} 110 40`} fill="none" stroke="currentColor" strokeWidth="3" />
                  <rect x="6" y="40" width="108" height="5" fill="currentColor" opacity=".5" />
                </svg>
                {okBadge(result.r.ok)}
              </div>
              <Rows
                rows={[
                  [t("st.sp.dome.R"), `${(result.r.R / 1000).toFixed(2)} m — φ0 ${result.r.phi0}°`],
                  [t("st.sp.dome.t"), `${result.r.t / 10} ${t("st.unit.cm")}`],
                  [t("st.sp.dome.forces"), `Nφ ${result.r.nPhi} / Nθ ${result.r.nTheta} kN/m`],
                  [t("st.sp.dome.buckling"), `${result.r.buckling.load} ≤ ${result.r.buckling.allowed} kN/m²`],
                  [t("st.sp.dome.mesh"), `${result.r.mesh} mm²/m — ${t("st.sp.dome.hoop")} ${result.r.hoopSteel} mm²/m`],
                  [t("st.sp.dome.ring"), `${result.r.ring.b / 10}×${result.r.ring.h / 10} ${t("st.unit.cm")} — T ${result.r.ring.T} kN — ${result.r.ring.bars}`],
                  [t("st.sp.dome.load"), `${result.r.total} kN${result.r.perSupport ? ` — ${result.r.perSupport} kN / ${t("st.sp.dome.column")}` : ""}`],
                ]}
              />
            </>
          )}
          {result?.kind === "minaret" && (
            <>
              <div className="flex items-center gap-2">
                <svg viewBox="0 0 60 80" className="h-20 w-16 text-brand-teal dark:text-electric-300" aria-hidden>
                  <rect x="22" y="10" width="16" height="62" fill="none" stroke="currentColor" strokeWidth="3" />
                  <path d="M20 10 L30 2 L40 10" fill="none" stroke="currentColor" strokeWidth="2" />
                  <rect x="8" y="72" width="44" height="6" fill="currentColor" opacity=".5" />
                </svg>
                {okBadge(result.r.ok)}
              </div>
              <Rows
                rows={[
                  [t("st.sp.min.weight"), `${result.r.weight} kN`],
                  [t("st.sp.min.wind"), `V ${result.r.wind.shear} kN — M ${result.r.wind.moment} kN·m`],
                  [t("st.sp.min.quake"), `V ${result.r.quake.shear} kN — M ${result.r.quake.moment} kN·m`],
                  [t("st.sp.min.mu"), `${result.r.mu} kN·m (${t(`st.sp.min.${result.r.governs}`)})`],
                  [t("st.sp.min.bars"), `${result.r.bars} (${result.r.ratio}%) — ${t("st.sp.min.hoop")} ${result.r.hoop}`],
                  [t("st.sp.min.stress"), `${result.r.stress} N/mm²`],
                  [t("st.sp.min.found"), `${result.r.foundation.B}×${result.r.foundation.B} m × ${result.r.foundation.t / 10} ${t("st.unit.cm")} — q ${result.r.foundation.qmax} / ${result.r.foundation.qmin} kN/m²`],
                ]}
              />
            </>
          )}
          {result?.kind === "truss" && (
            <>
              <div className="flex items-center gap-2">
                <svg viewBox="0 0 140 40" className="h-12 w-44 text-brand-teal dark:text-electric-300" aria-hidden>
                  <path d="M5 8 H135 M5 32 H135" stroke="currentColor" strokeWidth="2.5" />
                  {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => (
                    <line key={k} x1={5 + k * 16.25} y1="8" x2={5 + k * 16.25} y2="32" stroke="currentColor" strokeWidth="1.5" />
                  ))}
                  {[0, 1, 2, 3].map((k) => (
                    <line key={`a${k}`} x1={5 + k * 16.25} y1="8" x2={5 + (k + 1) * 16.25} y2="32" stroke="currentColor" strokeWidth="1.5" />
                  ))}
                  {[4, 5, 6, 7].map((k) => (
                    <line key={`b${k}`} x1={5 + k * 16.25} y1="32" x2={5 + (k + 1) * 16.25} y2="8" stroke="currentColor" strokeWidth="1.5" />
                  ))}
                </svg>
                {okBadge(result.r.ok)}
              </div>
              <Rows
                rows={[
                  [t("st.sp.tr.panels"), `${result.r.panels} × ${result.r.panel} m`],
                  ...result.r.groups.map((g): [string, string] => [t(`st.sp.tr.${g.group}`), `${g.section} — ${g.tension > 0 ? `+${g.tension}` : ""}${g.compression < 0 ? ` ${g.compression}` : ""} kN — ${Math.round(g.ratio * 100)}%`]),
                  [t("st.sp.tr.reaction"), `${result.r.reaction} kN`],
                  [t("st.sp.tr.deflection"), `${result.r.deflection} ≤ ${result.r.deflectionAllowed} mm`],
                  [t("st.sp.tr.weight"), `${result.r.kgPerM2} kg/m²`],
                ]}
              />
            </>
          )}
          {result && result.r.notes.length > 0 && (
            <ul className="mt-3 list-disc space-y-1 ps-5 text-xs text-amber-700 dark:text-amber-300">
              {result.r.notes.map((n) => (
                <li key={n}>{t(`st.sp.note.${n}`)}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <label className="mt-4 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={included} onChange={(e) => toggle(e.target.checked)} />
        <span>
          <span className="font-medium">{t(`st.sp.add.${kind}`)}</span>
          <span className="block text-xs text-slate-500">{t(`st.sp.add.${kind}.hint`)}</span>
          {kind === "dome" && included && placed && (
            <span className="block text-xs font-medium text-teal-700 dark:text-teal-300">
              {placed.columns.length ? t("st.sp.add.dome.on", { n: String(placed.columns.length), kN: String(placed.perColumn) }) : t("st.sp.add.dome.none")}
            </span>
          )}
        </span>
      </label>
      <p className="mt-3 text-xs text-slate-500">{t(`st.sp.${kind}.basis`)}</p>
    </Card>
  );
}
