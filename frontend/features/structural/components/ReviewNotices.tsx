"use client";

import { useI18n } from "@/i18n";
import { cn } from "@/lib/utils";
import type { DesignResult, Layout, Pt } from "../engine/types";
import { validationDetail } from "../engine/validationText";
import type { Picked } from "./PlanCanvas";

/**
 * What waits for the engineer's word before the drawings go out: each thing by itself, with the elements it is about
 * (a click opens the plan on them), what to do about it, and its own answer.
 */
export interface Notice {
  key: string;
  title: string;
  why: string;
  fix: string;
  /** the elements it is about, by their names on the plan of the axes */
  ids: string[];
  ackText: string;
  acked: boolean;
  onAck: (v: boolean) => void;
}

/** an element of the plan by its name: what to select, and where it is */
export function placeOf(id: string, layout: Layout): { q: Picked; at: Pt } | null {
  const c = layout.columns.find((x) => x.id === id);
  if (c) return { q: { kind: "column", id }, at: c.at };
  const b = layout.beams.find((x) => x.id === id);
  if (b) {
    const X = (k: number) => layout.grid.x[k]?.pos ?? 0, Y = (k: number) => layout.grid.y[k]?.pos ?? 0;
    return { q: { kind: "beam", id }, at: b.axis === "X" ? { x: (X(b.from) + X(b.to)) / 2, y: Y(b.line) } : { x: X(b.line), y: (Y(b.from) + Y(b.to)) / 2 } };
  }
  const s = layout.slabs.find((x) => x.id === id);
  return s ? { q: { kind: "slab", id }, at: { x: (s.min.x + s.max.x) / 2, y: (s.min.y + s.max.y) / 2 } } : null;
}

/** the names of the plan's elements in a check's line ("[C12]"); a name on another floor ("F1-B3") is not one */
export const idsIn = (text: string, layout: Layout): string[] =>
  [...new Set(text.match(/(?<![\w-])[CBS]\d+\b/g) ?? [])].filter((id) => placeOf(id, layout)).slice(0, 12);

function Places({ ids, onGo }: { ids: string[]; onGo: (id: string) => void }) {
  const { t } = useI18n();
  if (!ids.length) return null;
  return (
    <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-slate-500">{t("st.nt.show")}</span>
      {ids.map((id) => (
        <button key={id} type="button" dir="ltr" title={t("st.nt.show.tip", { id })} onClick={() => onGo(id)} className="rounded-md border border-teal-600 px-2 py-0.5 font-mono font-semibold text-teal-800 hover:bg-teal-50 dark:text-teal-200 dark:hover:bg-teal-500/10">
          {id}
        </button>
      ))}
    </span>
  );
}

export function NoticeList({ notices, onGo }: { notices: Notice[]; onGo: (id: string) => void }) {
  const { t } = useI18n();
  return (
    <ul className="space-y-2">
      {notices.map((n) => (
        <li key={n.key} className={cn("rounded-lg border p-3 text-sm", n.acked ? "border-slate-200 dark:border-slate-700" : "border-amber-400 bg-amber-50 dark:border-amber-500/50 dark:bg-amber-500/10")}>
          <p className="font-semibold">{n.acked ? "✓" : "⚠"} {n.title}</p>
          {!n.acked && <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{n.why} <b>{t("st.nt.do")}</b> {n.fix}</p>}
          <Places ids={n.ids} onGo={onGo} />
          <label className="mt-2 flex cursor-pointer items-start gap-2 text-xs font-semibold">
            <input type="checkbox" className="mt-0.5" checked={n.acked} onChange={(e) => n.onAck(e.target.checked)} />
            <span>{n.ackText}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** The automatic checks: what needs a look first, one by one; the sound ones behind one line. */
export function ChecksList({ design, layout, onGo }: { design: DesignResult; layout: Layout; onGo: (id: string) => void }) {
  const { t, lang } = useI18n();
  const L = lang === "ar" ? "ar" : "en";
  const geo = design.geometry?.items ?? [], val = design.validation?.items ?? [];
  const all = [...geo.map((v) => ({ ...v, key: `g-${v.id}` })), ...val.map((v) => ({ ...v, key: `v-${v.id}`, fix: undefined }))];
  const open = [...all.filter((v) => v.status === "fail"), ...all.filter((v) => v.status === "review")];
  const good = all.filter((v) => v.status === "pass");
  const untested = design.geometry?.notChecked ?? [];
  return (
    <div className="space-y-3 text-sm">
      {design.geometry && !design.geometry.ok && <p className="rounded-md bg-red-50 p-2 font-medium text-red-700 dark:bg-red-950 dark:text-red-300">{t("st.geo.blocked")}</p>}
      {open.length > 0 && (
        <ul className="space-y-2">
          {open.map((v) => (
            <li key={v.key} className={cn("rounded-lg border p-3", v.status === "fail" ? "border-red-400 dark:border-red-800" : "border-amber-300 dark:border-amber-800")}>
              <p className="font-semibold">
                <span className={v.status === "fail" ? "text-red-600" : "text-amber-600"}>{v.status === "fail" ? "✘" : "⚠"}</span> {v.title[L]}
              </p>
              {v.fix && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300"><b>{t("st.nt.do")}</b> {v.fix[L]}</p>}
              <Places ids={idsIn(v.detail, layout)} onGo={onGo} />
              <details className="mt-1.5 text-xs text-slate-500">
                <summary className="cursor-pointer">{t("st.nt.numbers")}</summary>
                <p dir="auto" className="mt-1">{validationDetail(v.detail, lang)}</p>
              </details>
            </li>
          ))}
        </ul>
      )}
      {good.length > 0 && (
        <details>
          <summary className="cursor-pointer text-emerald-700 dark:text-emerald-300">✓ {t("st.nt.good", { n: good.length })}</summary>
          <ul className="mt-2 space-y-1.5 text-xs">
            {good.map((v) => (
              <li key={v.key}>
                <span className="text-emerald-600">✔</span> {v.title[L]}
                <span dir="auto" className="block ps-4 text-slate-500">{validationDetail(v.detail, lang)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {untested.length > 0 && <p dir="auto" className="text-xs text-slate-500">{t("st.geo.notChecked")} {untested.map((x) => validationDetail(x, lang)).join(" · ")}</p>}
    </div>
  );
}

/** long remarks, one line each; a click opens the whole of one */
export function Remarks({ items }: { items: string[] }) {
  return (
    <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
      {items.map((w, i) => (
        <li key={i}>
          <details className="group py-2">
            <summary className="flex cursor-pointer list-none items-start gap-2">
              <span aria-hidden="true" className="text-amber-600">⚠</span>
              <span className="line-clamp-1 flex-1 group-open:line-clamp-none">{w}</span>
              <span aria-hidden="true" className="text-slate-400 transition group-open:rotate-180">▾</span>
            </summary>
          </details>
        </li>
      ))}
    </ul>
  );
}
