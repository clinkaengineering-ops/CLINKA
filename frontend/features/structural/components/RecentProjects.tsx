"use client";

import { useEffect, useState } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { deleteProject, KEEP, listProjects, type ProjectMeta } from "./projectStore";

/** The projects kept in this browser, on the upload step: open one as it was left, or delete it from the device. */
export function RecentProjects({ onOpen, busy }: { onOpen: (id: string) => void; busy: boolean }) {
  const { t, lang } = useI18n();
  const [list, setList] = useState<ProjectMeta[]>([]);
  /** the one whose deletion waits for a second click */
  const [sure, setSure] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listProjects().then((l) => { if (live) setList(l); }, () => undefined);
    return () => { live = false; };
  }, []);
  if (!list.length) return null;
  const remove = async (id: string) => {
    if (sure !== id) { setSure(id); return; }
    setSure(null);
    try { await deleteProject(id); setList((l) => l.filter((p) => p.id !== id)); } catch { /* storage blocked: it stays listed */ }
  };
  return (
    <Card className="p-5 lg:col-span-3">
      <h3 className="font-semibold">{t("st.recent.title")}</h3>
      <p className="mt-1 text-xs text-slate-500">{t("st.recent.note", { n: KEEP })}</p>
      <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
        {list.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold" dir="auto">{p.project || p.name}</p>
              <p className="truncate text-xs text-slate-500" dir="auto">{[p.project ? p.name : "", p.sheet, new Date(p.savedAt).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB")].filter(Boolean).join(" — ")}</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => onOpen(p.id)} disabled={busy}>{t("st.recent.open")}</Button>
              <Button size="sm" variant="ghost" onClick={() => void remove(p.id)} disabled={busy}>{t(sure === p.id ? "st.recent.sure" : "st.recent.delete")}</Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
