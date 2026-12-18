"use client";

import { useState, type ReactNode } from "react";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { DEFAULT_INPUTS, PRESETS } from "../engine/design";
import type { DesignInputs, SlabSystem } from "../engine/types";
import { soilClassFor } from "../engine/lateral";

const TYPES: DesignInputs["buildingType"][] = ["villa", "residential", "office", "hospital", "factory"];
const SYSTEMS: SlabSystem[] = ["solid", "hourdi", "flat"];
type Soil = NonNullable<DesignInputs["soilSource"]>;
/** typical allowable pressures when there is no soil report (kN/m²) */
const SOIL_DEFAULT: Record<Exclude<Soil, "report">, number> = { sand: 200, clay: 100, fill: 50, rock: 400 };

/** The system an engineer would usually pick for each building type. */
export const suggestedSystem = (type: DesignInputs["buildingType"]): SlabSystem =>
  type === "villa" ? "solid" : type === "residential" ? "hourdi" : type === "office" || type === "hospital" ? "flat" : "solid";

/** Small drawings of each system: section through the slab. */
function SystemSketch({ system }: { system: SlabSystem }) {
  const stroke = "currentColor";
  return (
    <svg viewBox="0 0 160 60" className="h-14 w-full text-brand-teal dark:text-electric-300" aria-hidden>
      {system === "solid" && (
        <>
          <rect x="4" y="14" width="152" height="10" fill="currentColor" opacity=".25" stroke={stroke} />
          <rect x="16" y="24" width="14" height="22" fill="currentColor" opacity=".45" stroke={stroke} />
          <rect x="130" y="24" width="14" height="22" fill="currentColor" opacity=".45" stroke={stroke} />
          <rect x="18" y="46" width="10" height="12" fill="currentColor" stroke={stroke} />
          <rect x="132" y="46" width="10" height="12" fill="currentColor" stroke={stroke} />
        </>
      )}
      {system === "hourdi" && (
        <>
          <rect x="4" y="14" width="152" height="5" fill="currentColor" opacity=".35" stroke={stroke} />
          {Array.from({ length: 7 }, (_, i) => (
            <g key={i}>
              <rect x={14 + i * 20} y="19" width="14" height="14" fill="none" stroke={stroke} opacity=".7" />
              <line x1={14 + i * 20} y1="19" x2={28 + i * 20} y2="33" stroke={stroke} opacity=".4" />
            </g>
          ))}
          <rect x="4" y="19" width="10" height="14" fill="currentColor" opacity=".45" />
          <rect x="146" y="19" width="10" height="14" fill="currentColor" opacity=".45" />
          <rect x="6" y="33" width="8" height="25" fill="currentColor" stroke={stroke} />
          <rect x="146" y="33" width="8" height="25" fill="currentColor" stroke={stroke} />
        </>
      )}
      {system === "flat" && (
        <>
          <rect x="4" y="14" width="152" height="12" fill="currentColor" opacity=".25" stroke={stroke} />
          <rect x="62" y="26" width="36" height="5" fill="currentColor" opacity=".45" stroke={stroke} />
          <rect x="74" y="31" width="12" height="27" fill="currentColor" stroke={stroke} />
          <rect x="6" y="26" width="10" height="32" fill="currentColor" stroke={stroke} />
          <rect x="144" y="26" width="10" height="32" fill="currentColor" stroke={stroke} />
        </>
      )}
    </svg>
  );
}

function Question({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 p-5 dark:border-slate-800">
      <div className="mb-3 flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#c97a51]/15 text-sm font-bold text-[#a85f3a] dark:text-[#e3a07c]">{n}</span>
        <div>
          <h3 className="font-semibold">{title}</h3>
          {hint && <p className="text-xs text-slate-500">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function Choice({ on, onClick, children, className }: { on: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "rounded-xl border px-4 py-2 text-sm transition text-start",
        on ? "border-[#c97a51] bg-[#c97a51]/10 ring-1 ring-[#c97a51]" : "border-slate-200 hover:border-[#c97a51]/60 dark:border-slate-700",
        className,
      )}
    >
      {children}
    </button>
  );
}

function Num({ label, value, onChange, step, min, max, suffix }: { label: string; value: number; onChange: (v: number) => void; step: number; min: number; max: number; suffix?: string }) {
  const [text, setText] = useState(String(value));
  const [last, setLast] = useState(value);
  if (value !== last) {
    setLast(value);
    setText(String(value));
  }
  return (
    <label className="block">
      <span className="mb-1 block text-sm text-slate-600 dark:text-slate-300">{label}</span>
      <span className="flex items-center gap-2">
        <input
          type="number"
          inputMode="decimal"
          dir="ltr"
          value={text}
          step={step}
          min={min}
          max={max}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value !== "" && Number.isFinite(v) && v >= min && v <= max) onChange(v);
          }}
          className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-brand-teal dark:border-slate-700 dark:bg-slate-900"
        />
        {suffix && <span className="shrink-0 text-xs text-slate-500">{suffix}</span>}
      </span>
    </label>
  );
}

interface Props {
  inputs: DesignInputs;
  setInputs: (f: (s: DesignInputs) => DesignInputs) => void;
  extra?: ReactNode; // project / engineer names
}

/** The engineer's questions, one friendly card each, every value pre-filled with the usual one. */
export function DesignQuestions({ inputs, setInputs, extra }: Props) {
  const { t } = useI18n();
  const [advanced, setAdvanced] = useState(false);
  const set = <K extends keyof DesignInputs>(k: K, v: DesignInputs[K]) => setInputs((s) => ({ ...s, [k]: v }));
  const system = inputs.system ?? "solid";
  const soil = inputs.soilSource ?? "sand";
  const suggested = suggestedSystem(inputs.buildingType);

  return (
    <div className="mt-5 space-y-4">
      <Question n={1} title={t("st.q.type")}>
        <div className="flex flex-wrap gap-2">
          {TYPES.map((ty) => (
            <Choice
              key={ty}
              on={inputs.buildingType === ty}
              onClick={() =>
                setInputs((s) => ({ ...s, ...DEFAULT_INPUTS, ...PRESETS[ty], buildingType: ty, system: suggestedSystem(ty), soilSource: s.soilSource, soilBearing: s.soilBearing, seismicZone: s.seismicZone, soilClass: s.soilClass, windSpeed: s.windSpeed }))
              }
            >
              {t(`st.type.${ty}`)}
            </Choice>
          ))}
        </div>
      </Question>

      <Question n={2} title={t("st.q.system")} hint={t("st.q.systemHint")}>
        <div className="grid gap-3 md:grid-cols-3">
          {SYSTEMS.map((sy) => (
            <Choice key={sy} on={system === sy} onClick={() => set("system", sy)} className="p-4">
              <SystemSketch system={sy} />
              <span className="mt-2 flex items-center gap-2 font-semibold">
                {t(`st.sys.${sy}`)}
                {sy === suggested && <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">{t("st.q.suggested")}</span>}
              </span>
              <span className="mt-1 block text-xs text-slate-500">{t(`st.sys.${sy}.hint`)}</span>
            </Choice>
          ))}
        </div>
        {system === "hourdi" && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-600 dark:text-slate-300">{t("st.q.block")}</span>
            {[0, 150, 200, 250, 300].map((b) => (
              <Choice key={b} on={(inputs.blockHeight ?? 0) === b} onClick={() => set("blockHeight", b || undefined)}>
                {b ? `${b / 10} ${t("st.unit.cm")}` : t("st.q.auto")}
              </Choice>
            ))}
          </div>
        )}
      </Question>

      <Question n={3} title={t("st.q.floors")}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Num label={t("st.in.floors")} value={inputs.floors} step={1} min={1} max={40} onChange={(v) => set("floors", Math.round(v))} />
          <Num label={t("st.in.floorHeight")} value={inputs.floorHeight / 1000} step={0.1} min={2.5} max={12} onChange={(v) => set("floorHeight", v * 1000)} suffix={t("st.unit.m")} />
          <Num label={t("st.in.group")} value={inputs.floorsPerGroup} step={1} min={1} max={20} onChange={(v) => set("floorsPerGroup", Math.round(v))} />
        </div>
      </Question>

      <Question n={4} title={t("st.q.soil")} hint={t("st.q.soilHint")}>
        <div className="flex flex-wrap gap-2">
          <Choice on={soil === "report"} onClick={() => set("soilSource", "report")}>{t("st.soil.report")}</Choice>
          {(Object.keys(SOIL_DEFAULT) as Exclude<Soil, "report">[]).map((k) => (
            <Choice key={k} on={soil === k} onClick={() => setInputs((s) => ({ ...s, soilSource: k, soilBearing: SOIL_DEFAULT[k] }))}>
              {t(`st.soil.${k}`)}
            </Choice>
          ))}
        </div>
        {soil === "report" ? (
          <div className="mt-3 max-w-xs">
            <Num label={t("st.q.bearing")} value={inputs.soilBearing / 100} step={0.1} min={0.3} max={8} onChange={(v) => set("soilBearing", Math.round(v * 100))} suffix={t("st.unit.kgcm2")} />
          </div>
        ) : (
          <p className="mt-3 text-xs text-slate-500">{t("st.q.soilUsed", { q: (inputs.soilBearing / 100).toFixed(1) })}</p>
        )}
        {soil === "fill" && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{t("st.soil.fillWarn")}</p>}
      </Question>

      <Question n={5} title={t("st.q.seismic")} hint={t("st.q.seismicHint")}>
        <div className="flex flex-wrap gap-2">
          {([1, 2, 3, 4, "5A", "5B"] as const).map((z) => (
            <Choice key={z} on={(inputs.seismicZone ?? 3) === z} onClick={() => set("seismicZone", z)}>
              {t("st.q.zone", { z })}
            </Choice>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600 dark:text-slate-300">{t("st.q.soilClass")}</span>
          {(["A", "B", "C", "D"] as const).map((c) => (
            <Choice key={c} on={(inputs.soilClass ?? soilClassFor(inputs.soilSource)) === c} onClick={() => set("soilClass", c)}>
              {t(`st.soilClass.${c}`)}
            </Choice>
          ))}
        </div>
        <div className="mt-4 max-w-xs">
          <Num label={t("st.q.wind")} value={inputs.windSpeed ?? 33} step={1} min={20} max={50} onChange={(v) => set("windSpeed", v)} suffix={t("st.unit.ms")} />
        </div>
      </Question>

      {extra && <Question n={6} title={t("st.q.names")}>{extra}</Question>}

      <div>
        <button type="button" onClick={() => setAdvanced((a) => !a)} className="text-sm font-medium text-brand-teal hover:underline dark:text-electric-300">
          {advanced ? "▾" : "▸"} {t("st.q.advanced")}
        </button>
        {advanced && (
          <div className="mt-3 grid gap-4 rounded-2xl border border-dashed border-slate-300 p-5 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-700">
            <Num label={t("st.in.live")} value={inputs.liveLoad} step={0.5} min={1} max={20} onChange={(v) => set("liveLoad", v)} />
            <Num label={t("st.in.cover")} value={inputs.floorCover} step={0.25} min={0.5} max={6} onChange={(v) => set("floorCover", v)} />
            <Num label={t("st.in.wall")} value={inputs.wallUnitWeight} step={1} min={8} max={22} onChange={(v) => set("wallUnitWeight", v)} />
            <Num label={t("st.in.fcu")} value={inputs.fcu} step={5} min={20} max={50} onChange={(v) => set("fcu", v)} />
            <Num label={t("st.in.fy")} value={inputs.fy} step={40} min={240} max={420} onChange={(v) => set("fy", v)} />
            <Num label={t("st.in.maxSpan")} value={inputs.maxSpan / 1000} step={0.25} min={3} max={12} onChange={(v) => set("maxSpan", v * 1000)} suffix={t("st.unit.m")} />
          </div>
        )}
      </div>
    </div>
  );
}
