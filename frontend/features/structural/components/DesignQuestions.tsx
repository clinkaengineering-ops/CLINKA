"use client";

import { storeyHeights, storeyHeightsGiven } from "../engine/storeys";
import { useState, type ReactNode } from "react";
import { useI18n } from "@/i18n";
import { editionLabel } from "../engine/validationText";
import { cn } from "@/utils/cn";
import { PRESETS } from "../engine/design";
import type { DesignInputs, SlabSystem } from "../engine/types";
import { soilClassFor } from "../engine/lateral";
import { familyOf } from "../engine/codes/active";
import { PROFILES } from "../engine/codes";

/** Loads and spans of a building type — never the essential data the engineer already chose. */
const PRESETS_ONLY_LOADS = (ty: DesignInputs["buildingType"]): Partial<DesignInputs> => {
  const { liveLoad, maxSpan, minSpan, floors, floorHeight } = PRESETS[ty];
  return Object.fromEntries(Object.entries({ liveLoad, maxSpan, minSpan, floors, floorHeight }).filter(([, v]) => v !== undefined));
};

const TYPES: DesignInputs["buildingType"][] = ["villa", "residential", "office", "hospital", "factory", "assembly"];
const SYSTEMS: SlabSystem[] = ["auto", "solid", "hourdi", "hidden", "flat"];
type Soil = NonNullable<DesignInputs["soilSource"]>;
/** typical allowable pressures when there is no soil report (kN/m²) */
const SOIL_DEFAULT: Record<Exclude<Soil, "report">, number> = { sand: 200, clay: 100, fill: 50, rock: 400 };

/** The system an engineer would usually pick for each building type. */
export const suggestedSystem = (type: DesignInputs["buildingType"]): SlabSystem =>
  type === "villa" ? "solid" : type === "residential" ? "hourdi" : type === "office" || type === "hospital" ? "flat" : type === "assembly" ? "auto" : "solid";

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
      {system === "hidden" && (
        <>
          <rect x="4" y="14" width="152" height="16" fill="currentColor" opacity=".25" stroke={stroke} />
          <rect x="66" y="14" width="28" height="16" fill="currentColor" opacity=".5" stroke={stroke} />
          <rect x="74" y="30" width="12" height="28" fill="currentColor" stroke={stroke} />
          <rect x="6" y="30" width="10" height="28" fill="currentColor" stroke={stroke} />
          <rect x="144" y="30" width="10" height="28" fill="currentColor" stroke={stroke} />
        </>
      )}
      {system === "auto" && (
        <>
          <rect x="4" y="14" width="50" height="8" fill="currentColor" opacity=".25" stroke={stroke} />
          <rect x="44" y="22" width="10" height="14" fill="currentColor" opacity=".45" stroke={stroke} />
          <rect x="54" y="14" width="50" height="14" fill="none" stroke={stroke} />
          {[0, 1, 2].map((i) => (
            <rect key={i} x={58 + i * 15} y="17" width="11" height="11" fill="none" stroke={stroke} opacity=".6" />
          ))}
          <rect x="104" y="14" width="52" height="8" fill="currentColor" opacity=".25" stroke={stroke} />
          {[110, 126, 142].map((x) => (
            <rect key={x} x={x} y="22" width="6" height="12" fill="currentColor" opacity=".55" stroke={stroke} />
          ))}
          <rect x="6" y="22" width="8" height="36" fill="currentColor" stroke={stroke} />
          <rect x="146" y="34" width="8" height="24" fill="currentColor" stroke={stroke} />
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

function Question({ id, n, title, hint, need, children }: { id?: string; n: number; title: string; hint?: string; need?: boolean; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <section id={id} className={cn("rounded-2xl border p-5", need ? "border-red-300 dark:border-red-900/70" : "border-slate-200 dark:border-slate-800")}>
      <div className="mb-3 flex items-start gap-3">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#c97a51]/15 text-sm font-bold text-[#a85f3a] dark:text-[#e3a07c]">{n}</span>
        <div>
          <h3 className="font-semibold">
            {title}
            {need && <span className="ms-2 rounded-full bg-red-500/10 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-300">{t("st.q.required")}</span>}
          </h3>
          {hint && <p className="text-xs text-slate-500">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

function Choice({ on, onClick, children, className, disabled }: { on: boolean; onClick: () => void; children: ReactNode; className?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={cn(
        "rounded-xl border px-4 py-2 text-sm transition text-start disabled:cursor-not-allowed disabled:opacity-50",
        on ? "border-[#c97a51] bg-[#c97a51]/10 ring-1 ring-[#c97a51]" : "border-slate-200 hover:border-[#c97a51]/60 dark:border-slate-700",
        className,
      )}
    >
      {children}
    </button>
  );
}

function Chip({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-sm ${
        on ? "border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200" : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300"
      }`}
    >
      {label}
    </button>
  );
}

function Num({ label, value, onChange, step, min, max, suffix, placeholder }: { label: string; value: number | undefined; onChange: (v: number) => void; step: number; min: number; max: number; suffix?: string; placeholder?: string }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const [last, setLast] = useState(value);
  if (value !== last) {
    setLast(value);
    setText(value === undefined ? "" : String(value));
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
          placeholder={placeholder}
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
  /** the file has a basement's plan */
  basementDrawn?: boolean;
  extra?: ReactNode; // project / engineer names
  /** what the drawing says of the storey's height, under its field */
  heightNote?: ReactNode;
}

/** ECP 201: design ground acceleration ag of each seismic zone, as a fraction of g */
const ZONE_AG: Record<string, string> = { "1": "0.10", "2": "0.125", "3": "0.15", "4": "0.20", "5A": "0.25", "5B": "0.30" };

/**
 * The engineer's questions, one card each. Essential data (code, materials,
 * soil, seismic zone) starts empty and is marked "required"; secondary values
 * show the usual one and are listed as assumptions in the review.
 */
export function DesignQuestions({ inputs, setInputs, extra, heightNote, basementDrawn }: Props) {
  const { t, lang } = useI18n();
  const [advanced, setAdvanced] = useState(false);
  const set = <K extends keyof DesignInputs>(k: K, v: DesignInputs[K]) => setInputs((s) => ({ ...s, [k]: v }));
  const setFloor = <K extends "floors" | "floorHeight" | "floorsPerGroup" | "groundHeight">(k: K, v: DesignInputs[K]) =>
    setInputs((s) => ({ ...s, [k]: v, floorsConfirmed: true, ...(k === "floorsPerGroup" ? {} : { storeyHeights: undefined }) }));
  const system = inputs.system ?? "solid";
  const soil = inputs.soilSource;
  // concrete and steel grades are confirmed only when the engineer picked both
  const [picked, setPicked] = useState({ fcu: !!inputs.materialsConfirmed, fy: !!inputs.materialsConfirmed });
  const pick = (k: "fcu" | "fy", v: number) => {
    const next = { ...picked, [k]: true };
    setPicked(next);
    setInputs((s) => ({ ...s, [k]: v, materialsConfirmed: next.fcu && next.fy }));
  };
  const suggested = suggestedSystem(inputs.buildingType);
  // Saudi / American profiles: cylinder strength fc', ASTM / SASO steel grades, SBC 301 seismic data
  const aci = familyOf(inputs.profile) === "ACI";
  // British profile: cylinder fck (C25/30 …), B500 steel, EN 1998 / EN 1991-1-4 site data
  const ec = familyOf(inputs.profile) === "EC";

  return (
    <div className="mt-5 space-y-4">
      <Question id="q-profile" n={1} title={t("st.q.code")} hint={t("st.q.codeHint")} need={!inputs.profile}>
        <div className="grid gap-2 sm:grid-cols-2" id="q-profile-unavailable">
          {PROFILES.map((p) => (
            <Choice
              key={p.id}
              on={inputs.profile === p.id}
              disabled={!p.available}
              onClick={() => {
                // cube fcu and cylinder fc' are different numbers: a change of code family asks for the materials again
                const changes = familyOf(inputs.profile) !== familyOf(p.id);
                if (changes) setPicked({ fcu: false, fy: false });
                setInputs((s) => ({ ...s, profile: p.id, ...(changes ? { materialsConfirmed: false } : {}) }));
              }}
            >
              <span className="block text-start">
                <span className="font-medium">{lang === "ar" ? p.name.ar : p.name.en}</span>
                {!p.available && <span className="ms-2 text-[11px] text-slate-500">{t("st.q.soon")}</span>}
                <span className="mt-1 block text-[11px] font-normal leading-snug text-slate-500">
                  {t("st.q.codeWhere")} {lang === "ar" ? p.countries.ar : p.countries.en}
                </span>
                {p.basedOn && (
                  <span className="block text-[11px] font-normal leading-snug text-slate-500">
                    {t("st.q.codeBasedOn")} {lang === "ar" ? p.basedOn.ar : p.basedOn.en}
                  </span>
                )}
              </span>
            </Choice>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-slate-500">{t("st.q.codeAuthority")}</p>
        {inputs.profile && (
          <p className="mt-3 text-xs text-slate-500">
            {PROFILES.find((p) => p.id === inputs.profile)!.codes.filter((c, i, all) => all.findIndex((x) => x.code === c.code) === i).map((c) => `${c.code} (${editionLabel(c.edition, lang)})`).join(" + ")}
          </p>
        )}
      </Question>

      <Question n={2} title={t("st.q.type")}>
        <div className="flex flex-wrap gap-2">
          {TYPES.map((ty) => (
            <Choice
              key={ty}
              on={inputs.buildingType === ty}
              onClick={() =>
                setInputs((s) => ({
                  ...s,
                  ...PRESETS_ONLY_LOADS(ty),
                  buildingType: ty,
                  system: suggestedSystem(ty),
                }))
              }
            >
              {t(`st.type.${ty}`)}
            </Choice>
          ))}
        </div>
      </Question>

      <Question n={3} title={t("st.q.system")} hint={t("st.q.systemHint")}>
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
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

      <Question id="q-floors" n={4} title={t("st.q.floors")} hint={t("st.q.floorsHint")} need={!inputs.floorsConfirmed}>
        <div className="grid gap-4 sm:grid-cols-3" id="q-floorHeight">
          <Num label={t("st.in.floors")} value={inputs.floors} step={1} min={1} max={40} onChange={(v) => setFloor("floors", Math.round(v))} />
          <Num label={t("st.in.floorHeight")} value={inputs.floorHeight / 1000} step={0.1} min={2.5} max={12} onChange={(v) => setFloor("floorHeight", v * 1000)} suffix={t("st.unit.m")} />
          <Num label={t("st.in.group")} value={inputs.floorsPerGroup} step={1} min={1} max={20} onChange={(v) => setFloor("floorsPerGroup", Math.round(v))} />
          <Num
            label={t("st.in.groundHeight")}
            value={(inputs.groundHeight ?? inputs.floorHeight) / 1000}
            step={0.1}
            min={2.5}
            max={12}
            onChange={(v) => setFloor("groundHeight", v * 1000)}
            suffix={t("st.unit.m")}
          />
        </div>
        {heightNote}
        <StoreyHeightsField inputs={inputs} setInputs={setInputs} />
        {!inputs.floorsConfirmed && (
          <button
            type="button"
            onClick={() => setInputs((s) => ({ ...s, floorsConfirmed: true }))}
            className="mt-3 rounded-full border border-teal-600 px-3 py-1 text-sm text-teal-800 dark:text-teal-200"
          >
            {t("st.q.floorsOk", { n: inputs.floors })}
          </button>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-600 dark:text-slate-300">{t("st.in.roof")}</span>
          {[true, false].map((acc) => (
            <button
              key={String(acc)}
              type="button"
              onClick={() => set("roofAccessible", acc)}
              className={`rounded-full border px-3 py-1 text-sm ${
                (inputs.roofAccessible ?? true) === acc
                  ? "border-teal-600 bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-200"
                  : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300"
              }`}
            >
              {t(acc ? "st.in.roofUsed" : "st.in.roofNotUsed")}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">{t("st.in.roofHint")}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-600 dark:text-slate-300">{t("st.in.stairRoom")}</span>
          {[true, false].map((has) => (
            <Chip
              key={String(has)}
              on={(inputs.roofRoom?.stairRoom ?? false) === has}
              onClick={() => set("roofRoom", { stairRoom: has, tanks: inputs.roofRoom?.tanks ?? 0 })}
              label={t(has ? "st.in.yes" : "st.in.no")}
            />
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-600 dark:text-slate-300">{t("st.in.tanks")}</span>
          {[0, 2, 4, 6, 10].map((v) => (
            <Chip
              key={v}
              on={(inputs.roofRoom?.tanks ?? 0) === v}
              onClick={() => set("roofRoom", { stairRoom: inputs.roofRoom?.stairRoom ?? false, tanks: v })}
              label={v ? `${v} ${t("st.unit.m3")}` : t("st.in.tanksNone")}
            />
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-sm text-slate-600 dark:text-slate-300">{t("st.in.basement")}</span>
          {[false, true].map((has) => (
            <Chip
              key={String(has)}
              // (a basement drawn in the file is asked about above, and "none" is not lit before the engineer says so: P-316)
              on={has ? !!inputs.basement : !inputs.basement && !(basementDrawn && inputs.basementSaid === undefined)}
              onClick={() => setInputs((s) => ({ ...s, basementSaid: true, basement: has ? s.basement ?? { height: 3000, groundLive: 4, water: false } : undefined }))}
              label={t(has ? "st.in.basementYes" : "st.in.basementNo")}
            />
          ))}
        </div>
        {inputs.basement && (
          <div className="mt-3 space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
            <div className="grid gap-4 sm:grid-cols-3">
              <Num
                label={t("st.in.basementHeight")}
                value={inputs.basement.height / 1000}
                step={0.1}
                min={2.4}
                max={8}
                onChange={(v) => set("basement", { ...inputs.basement!, height: v * 1000 })}
                suffix={t("st.unit.m")}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-slate-600 dark:text-slate-300">{t("st.in.groundUse")}</span>
              {[
                { k: "home", v: 2 },
                { k: "shops", v: 5 },
              ].map((o) => (
                <Chip key={o.k} on={inputs.basement!.groundLive === o.v} onClick={() => set("basement", { ...inputs.basement!, groundLive: o.v })} label={t(`st.in.groundUse.${o.k}`)} />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-slate-600 dark:text-slate-300">{t("st.in.water")}</span>
              {[false, true].map((w) => (
                <Chip key={String(w)} on={inputs.basement!.water === w} onClick={() => set("basement", { ...inputs.basement!, water: w })} label={t(w ? "st.in.waterHigh" : "st.in.waterLow")} />
              ))}
            </div>
            <p className="text-xs text-slate-500">{t("st.in.basementHint")}</p>
          </div>
        )}
      </Question>

      <Question id="q-materials" n={5} title={t("st.q.materials")} hint={t("st.q.materialsHint")} need={!inputs.materialsConfirmed}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-28 text-slate-600 dark:text-slate-300">{t(ec ? "st.q.fck" : aci ? "st.q.fc" : "st.q.fcu")}</span>
          {(ec ? [25, 28, 30, 32, 35, 40] : aci ? [21, 25, 28, 30, 35, 40] : [20, 25, 30, 35, 40]).map((v) => (
            <Choice key={v} on={picked.fcu && inputs.fcu === v} onClick={() => pick("fcu", v)}>
              {v} {t("st.unit.mpa")}
            </Choice>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="w-28 text-slate-600 dark:text-slate-300">{t("st.q.fy")}</span>
          {(ec ? [500] : aci ? [280, 420] : [240, 360, 400]).map((v) => (
            <Choice key={v} on={picked.fy && inputs.fy === v} onClick={() => pick("fy", v)}>
              {t(`st.steel.${v}`)}
            </Choice>
          ))}
        </div>
      </Question>

      <Question id="q-soil" n={6} title={t("st.q.soil")} hint={t("st.q.soilHint")} need={!soil || (soil === "report" && !inputs.soilBearingFromReport)}>
        <div className="flex flex-wrap gap-2">
          <Choice on={soil === "report"} onClick={() => setInputs((s) => ({ ...s, soilSource: "report", soilBearingFromReport: false }))}>{t("st.soil.report")}</Choice>
          {(Object.keys(SOIL_DEFAULT) as Exclude<Soil, "report">[]).map((k) => (
            <Choice key={k} on={soil === k} onClick={() => setInputs((s) => ({ ...s, soilSource: k, soilBearing: SOIL_DEFAULT[k], soilBearingFromReport: false }))}>
              {t(`st.soil.${k}`)}
            </Choice>
          ))}
        </div>
        {soil === "report" && (
          <div className="mt-3 max-w-xs" id="q-soilBearing">
            <Num
              label={t("st.q.bearing")}
              value={inputs.soilBearingFromReport ? inputs.soilBearing / 100 : undefined}
              step={0.1}
              min={0.3}
              max={8}
              onChange={(v) => setInputs((s) => ({ ...s, soilBearing: Math.round(v * 100), soilBearingFromReport: true }))}
              suffix={t("st.unit.kgcm2")}
            />
          </div>
        )}
        {soil && soil !== "report" && <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">{t("st.q.soilUsed", { q: (inputs.soilBearing / 100).toFixed(1) })}</p>}
        {soil === "fill" && <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{t("st.soil.fillWarn")}</p>}

        {/* the foundation system: the platform's choice, or the engineer's */}
        <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800" id="q-foundation">
          <p className="text-sm font-semibold">{t("st.q.foundation")}</p>
          <p className="mt-0.5 text-xs text-slate-500">{t("st.q.foundationHint")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {(["auto", "isolated", "raft", "piles"] as const).map((k) => (
              <Choice key={k} on={(inputs.foundation ?? "auto") === k} onClick={() => setInputs((s) => ({ ...s, foundation: k }))}>
                {t(`st.found.${k}`)}
              </Choice>
            ))}
          </div>
          {inputs.foundation === "piles" && (
            <div className="mt-3 grid max-w-xl gap-3 sm:grid-cols-2">
              <Num
                label={t("st.q.pileDia")}
                value={inputs.pile?.diameter ? inputs.pile.diameter / 10 : undefined}
                step={10}
                min={30}
                max={150}
                onChange={(v) => setInputs((s) => ({ ...s, pile: { diameter: Math.round(v * 10), capacity: s.pile?.capacity ?? 0 } }))}
                suffix={t("st.unit.cm")}
              />
              <Num
                label={t("st.q.pileLoad")}
                value={inputs.pile?.capacity ? inputs.pile.capacity / 10 : undefined}
                step={5}
                min={10}
                max={1000}
                onChange={(v) => setInputs((s) => ({ ...s, pile: { diameter: s.pile?.diameter ?? 0, capacity: Math.round(v * 10) } }))}
                suffix={t("st.unit.t")}
              />
              <p className="text-xs text-amber-700 dark:text-amber-400 sm:col-span-2">{t("st.q.pileNote")}</p>
            </div>
          )}
        </div>
      </Question>

      {ec ? (
        <Question
          id="q-seismicAg"
          n={7}
          title={t("st.q.ecSeismic")}
          hint={t("st.q.ecSeismicHint")}
          need={inputs.agR === undefined || inputs.windSpeed === undefined}
        >
          <div className="max-w-xs">
            <Num label={t("st.q.agR")} value={inputs.agR} step={0.01} min={0} max={0.8} onChange={(v) => set("agR", v)} suffix="g" />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-600 dark:text-slate-300">{t("st.q.groundType")}</span>
            {(["A", "B", "C", "D", "E"] as const).map((k) => (
              <Choice key={k} on={inputs.groundType === k} onClick={() => set("groundType", k)}>
                {t(`st.groundType.${k}`)}
              </Choice>
            ))}
          </div>
          {inputs.groundType === undefined && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{t("st.q.groundTypeAssumed")}</p>}
          <div className="mt-4 max-w-xs" id="q-windSpeed">
            <Num label={t("st.q.windEc")} value={inputs.windSpeed} step={0.5} min={15} max={50} onChange={(v) => set("windSpeed", v)} suffix={t("st.unit.ms")} />
          </div>
        </Question>
      ) : aci ? (
        <Question
          id="q-seismicSite"
          n={7}
          title={t(inputs.profile === "US" ? "st.q.asceSeismic" : "st.q.sbcSeismic")}
          hint={t(inputs.profile === "US" ? "st.q.asceSeismicHint" : "st.q.sbcSeismicHint")}
          need={(inputs.profile === "US" ? inputs.sds === undefined || inputs.sd1 === undefined : (inputs.ss === undefined || inputs.s1 === undefined) && (inputs.sds === undefined || inputs.sd1 === undefined)) || inputs.windSpeed === undefined}
        >
          {inputs.profile !== "US" && (
          <>
          <div className="grid max-w-xl gap-3 sm:grid-cols-2">
            <Num label={t("st.q.ss")} value={inputs.ss} step={0.01} min={0} max={3} onChange={(v) => set("ss", v)} suffix="g" />
            <Num label={t("st.q.s1")} value={inputs.s1} step={0.01} min={0} max={1.5} onChange={(v) => set("s1", v)} suffix="g" />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-600 dark:text-slate-300">{t("st.q.siteClass")}</span>
            {(["A", "B", "C", "D", "E"] as const).map((k) => (
              <Choice key={k} on={inputs.siteClass === k} onClick={() => set("siteClass", k)}>
                {t(`st.siteClass.${k}`)}
              </Choice>
            ))}
          </div>
          {inputs.siteClass === undefined && inputs.sds === undefined && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{t("st.q.siteClassAssumed")}</p>}
          <p className="mt-4 text-xs text-slate-500">{t("st.q.sdsOr")}</p>
          </>
          )}
          {inputs.profile === "US" && <p className="text-xs text-slate-500">{t("st.q.asceSds")}</p>}
          <div className="mt-2 grid max-w-xl gap-3 sm:grid-cols-2">
            <Num label="SDS" value={inputs.sds} step={0.01} min={0} max={3} onChange={(v) => set("sds", v)} suffix="g" />
            <Num label="SD1" value={inputs.sd1} step={0.01} min={0} max={2} onChange={(v) => set("sd1", v)} suffix="g" />
          </div>
          <div className="mt-4 max-w-xs" id="q-windSpeed">
            <Num label={t(inputs.profile === "US" ? "st.q.windAsce" : "st.q.windSbc")} value={inputs.windSpeed} step={1} min={25} max={70} onChange={(v) => set("windSpeed", v)} suffix={t("st.unit.ms")} />
          </div>
        </Question>
      ) : (
      <Question id="q-seismicZone" n={7} title={t("st.q.seismic")} hint={t("st.q.seismicHint")} need={inputs.seismicZone === undefined}>
        <div className="flex flex-wrap gap-2">
          {([1, 2, 3, 4, "5A", "5B"] as const).map((z) => (
            <Choice key={z} on={inputs.seismicZone === z} onClick={() => set("seismicZone", z)}>
              {t("st.q.zone", { z })}
              {/* the design ground acceleration of the zone (ECP 201) */}
              <span className="ms-1 text-[11px] font-normal opacity-70" dir="ltr">{ZONE_AG[String(z)]}g</span>
            </Choice>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600 dark:text-slate-300">{t("st.q.soilClass")}</span>
          {(["A", "B", "C", "D"] as const).map((c) => (
            <Choice key={c} on={inputs.soilClass === c} onClick={() => set("soilClass", c)}>
              {t(`st.soilClass.${c}`)}
            </Choice>
          ))}
        </div>
        {inputs.soilClass === undefined && inputs.soilSource && (
          <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{t("st.q.soilClassAssumed", { c: soilClassFor(inputs.soilSource) })}</p>
        )}
        {/* ECP 201 has two spectra: which one is the site's. Not answered: the larger of the two, as before */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm" data-testid="q-spectrum">
          <span className="text-slate-600 dark:text-slate-300">{t("st.q.spectrum")}</span>
          {([undefined, 1, 2] as const).map((k) => (
            <Choice key={k ?? 0} on={inputs.spectrum === k} onClick={() => set("spectrum", k)}>
              {t(`st.q.spectrum.${k ?? "both"}`)}
            </Choice>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">{t("st.q.spectrumHint")}</p>
        <div className="mt-4 max-w-xs">
          <Num label={t("st.q.wind")} value={inputs.windSpeed} placeholder="33" step={1} min={20} max={50} onChange={(v) => set("windSpeed", v)} suffix={t("st.unit.ms")} />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600 dark:text-slate-300">{t("st.q.windTerrain")}</span>
          {(["A", "B", "C"] as const).map((k) => (
            <Choice key={k} on={inputs.windTerrain === k} onClick={() => set("windTerrain", k)}>
              {t(`st.windTerrain.${k}`)}
            </Choice>
          ))}
        </div>
        {inputs.windTerrain === undefined && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">{t("st.q.windTerrainAssumed")}</p>}
      </Question>
      )}

      {extra && <Question n={8} title={t("st.q.names")}>{extra}</Question>}

      <div>
        <button type="button" onClick={() => setAdvanced((a) => !a)} className="text-sm font-medium text-brand-teal hover:underline dark:text-electric-300">
          {advanced ? "▾" : "▸"} {t("st.q.advanced")}
        </button>
        {advanced && (
          <div className="mt-3 grid gap-4 rounded-2xl border border-dashed border-slate-300 p-5 sm:grid-cols-2 lg:grid-cols-3 dark:border-slate-700">
            <Num label={t("st.in.live")} value={inputs.liveLoad} step={0.5} min={1} max={20} onChange={(v) => set("liveLoad", v)} />
            <Num label={t("st.in.cover")} value={inputs.floorCover} step={0.25} min={0.5} max={6} onChange={(v) => set("floorCover", v)} />
            <Num label={t("st.in.wall")} value={inputs.wallUnitWeight} step={1} min={8} max={22} onChange={(v) => set("wallUnitWeight", v)} />
            <Num label={t("st.in.maxSpan")} value={inputs.maxSpan / 1000} step={0.25} min={3} max={12} onChange={(v) => set("maxSpan", v * 1000)} suffix={t("st.unit.m")} />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Every storey's height as a list (bottom to top, metres), for a building whose storeys are not alike: a tall ground
 * floor, a mezzanine, a lower services floor. Used only when it has one height for each floor; else the two
 * heights above stand.
 */
function StoreyHeightsField({ inputs, setInputs }: { inputs: DesignInputs; setInputs: Props["setInputs"] }) {
  const { t } = useI18n();
  const given = storeyHeightsGiven(inputs);
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (given ? inputs.storeyHeights!.map((v) => (v / 1000).toFixed(2)).join("  ") : "");
  const parse = (s: string) => s.split(/[\s,،;]+/).filter(Boolean).map((x) => Number(x.replace(",", ".")));
  const typed = text !== null ? parse(text) : [];
  const fits = typed.length === inputs.floors && typed.every((v) => Number.isFinite(v) && v >= 2 && v <= 15);
  return (
    <div className="mt-3 text-sm">
      <label className="block text-slate-600 dark:text-slate-300">{t("st.in.storeyHeights")}</label>
      <input
        type="text"
        dir="ltr"
        value={shown}
        placeholder={storeyHeights(inputs).map((v) => (v / 1000).toFixed(2)).join("  ")}
        onChange={(e) => {
          const s = e.target.value;
          setText(s);
          const v = parse(s);
          const ok = v.length === inputs.floors && v.every((x) => Number.isFinite(x) && x >= 2 && x <= 15);
          setInputs((q) => ({ ...q, storeyHeights: ok ? v.map((x) => Math.round(x * 1000)) : undefined, ...(ok ? { floorsConfirmed: true } : {}) }));
        }}
        onBlur={() => setText(null)}
        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
      />
      <p className={`mt-1 text-xs ${text !== null && text.trim() && !fits ? "text-amber-700 dark:text-amber-300" : "text-slate-500"}`}>
        {text !== null && text.trim() && !fits ? t("st.in.storeyHeightsBad", { n: inputs.floors }) : given ? t("st.in.storeyHeightsUsed") : t("st.in.storeyHeightsHint", { n: inputs.floors })}
      </p>
    </div>
  );
}
