"use client";

import { useState } from "react";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import type { BuildingModel } from "../engine/buildingModel";

interface Props {
  model: BuildingModel;
  /** the floor whose elements are listed */
  top: number;
  onFloor: (storey: number) => void;
  chosen: { kind: "slab" | "beam" | "column"; id: string } | null;
  onMember: (id: string) => void;
  onSlab: (id: string) => void;
}

/** The model's elements by floor, to find one by its name and show it. */
export function ModelExplorer({ model, top, onFloor, chosen, onMember, onSlab }: Props) {
  const { t } = useI18n();
  const [find, setFind] = useState("");
  const has = (s: string) => s.toLowerCase().includes(find.trim().toLowerCase());
  const members = (kind: "beam" | "column") => model.members.filter((m) => m.storey === top && m.kind === kind && has(m.ref)).map((m) => ({ id: m.id, name: m.id }));
  const groups = [
    { kind: "slab" as const, title: t("st.exp.slabs"), list: model.panels.filter((p) => p.storey === top && has(p.panel.id)).map((p) => ({ id: p.panel.id, name: p.panel.id })) },
    { kind: "beam" as const, title: t("st.exp.beams"), list: members("beam") },
    { kind: "column" as const, title: t("st.exp.columns"), list: members("column") },
  ];
  return (
    <nav aria-label={t("st.exp.title")} className="flex max-h-[26rem] flex-col gap-2 rounded-lg border border-slate-200 p-2 text-xs dark:border-slate-800">
      <b className="text-sm">{t("st.exp.title")}</b>
      <select aria-label={t("st.exp.floor")} value={top} onChange={(e) => onFloor(Number(e.target.value))} className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700">
        {model.storeys.map((s, k) => <option key={k} value={k}>{s.name}</option>)}
      </select>
      <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={t("st.exp.search")} aria-label={t("st.exp.search")} className="rounded-md border border-slate-300 bg-transparent px-2 py-1 dark:border-slate-700" />
      <div className="min-h-0 flex-1 overflow-auto">
        {groups.every((g) => !g.list.length) && <p className="text-slate-500">{t("st.exp.none")}</p>}
        {groups.filter((g) => g.list.length).map((g) => (
          <details key={g.kind} open={find.trim() ? true : undefined}>
            <summary className="cursor-pointer py-1 font-semibold">{g.title} ({g.list.length})</summary>
            <ul>
              {g.list.map((e) => {
                const on = chosen?.kind === g.kind && chosen.id === e.id;
                return (
                  <li key={e.id}>
                    <button type="button" aria-pressed={on} onClick={() => (g.kind === "slab" ? onSlab(e.id) : onMember(e.id))} className={cn("w-full rounded px-2 py-0.5 text-start hover:bg-slate-100 dark:hover:bg-slate-800", on && "bg-amber-100 font-semibold dark:bg-amber-500/20")}>
                      <bdi dir="ltr">{e.name}</bdi>
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        ))}
      </div>
    </nav>
  );
}
