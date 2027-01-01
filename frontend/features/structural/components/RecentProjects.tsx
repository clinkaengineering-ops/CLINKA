"use client";

import { useEffect, useState } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import useAuthStore from "@/store/authStore";
import { accountProjects, bringFromAccount, copyToAccount, copyWanted, deleteAccountProject, onlyOnAccount, wantCopy, type AccountProject } from "./accountProjects";
import { deleteProject, KEEP, listProjects, type ProjectMeta } from "./projectStore";

/** The projects kept in this browser, on the upload step: open one as it was left, or delete it from the device. */
export function RecentProjects({ onOpen, busy: pageBusy }: { onOpen: (id: string, /** just brought from the account: its own edits, not those this browser remembers */ brought?: boolean) => void; busy: boolean }) {
  const { t, lang } = useI18n();
  const user = useAuthStore((s) => s.user?.id ?? null);
  const [there, setThere] = useState<AccountProject[]>([]);
  const [copying, setCopying] = useState(false);
  const [working, setWorking] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const busy = pageBusy || working;
  useEffect(() => {
    if (!user) { setThere([]); setCopying(false); return; }
    let live = true;
    setCopying(copyWanted(user));
    accountProjects().then((l) => { if (live) setThere(l); }, () => undefined);
    return () => { live = false; };
  }, [user]);
  const [list, setList] = useState<ProjectMeta[]>([]);
  /** the one whose deletion waits for a second click */
  const [sure, setSure] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    listProjects().then((l) => { if (live) setList(l); }, () => undefined);
    return () => { live = false; };
  }, []);
  const away = onlyOnAccount(list, there);
  if (!list.length && !there.length) return null;
  /** turned on: what is in this browser goes now, and each project after every change of it */
  const choose = async (on: boolean) => {
    if (!user) return;
    wantCopy(user, on); setCopying(on); setTrouble(null);
    if (!on) return;
    setWorking(true);
    const done = [];
    for (const p of list) done.push(await copyToAccount(p.id));
    if (done.some((r) => r === "full")) setTrouble(t("st.acc.full"));
    else if (done.some((r) => r === "failed")) setTrouble(t("st.acc.failed"));
    await accountProjects().then(setThere, () => undefined);
    setWorking(false);
  };
  const bring = async (p: AccountProject) => {
    setWorking(true); setTrouble(null);
    try { await bringFromAccount(p); onOpen(p.key, true); } catch { setTrouble(t("st.acc.notOpened")); } finally { setWorking(false); }
  };
  const removeThere = async (p: AccountProject) => {
    if (sure !== `@${p.id}`) { setSure(`@${p.id}`); return; }
    setSure(null);
    try { await deleteAccountProject(p.id); setThere((l) => l.filter((x) => x.id !== p.id)); } catch { setTrouble(t("st.acc.failed")); }
  };
  const remove = async (id: string) => {
    if (sure !== id) { setSure(id); return; }
    setSure(null);
    try { await deleteProject(id); setList((l) => l.filter((p) => p.id !== id)); } catch { /* storage blocked: it stays listed */ }
  };
  return (
    <Card className="p-5 lg:col-span-3">
      <h3 className="font-semibold">{t("st.recent.title")}</h3>
      <p className="mt-1 text-xs text-slate-500">{t(copying ? "st.acc.note" : "st.recent.note", { n: KEEP })}</p>
      {user && (
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={copying} disabled={busy} onChange={(e) => void choose(e.target.checked)} />
          <span><span className="font-semibold">{t("st.acc.choice")}</span> <span className="text-xs text-slate-500">{t("st.acc.choice.hint")}</span></span>
        </label>
      )}
      {working && <p role="status" className="mt-2 text-xs text-slate-500">{t("st.acc.working")}</p>}
      {trouble && <p role="alert" className="mt-2 text-sm text-rose-600 dark:text-rose-400">{trouble}</p>}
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
      {there.length > 0 && (
        <div data-testid="account-projects">
          <h4 className="mt-4 text-sm font-semibold">{t("st.acc.title")}</h4>
          <ul className="mt-1 divide-y divide-slate-100 dark:divide-slate-800">
            {there.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold" dir="auto">{p.project || p.name}</p>
                  <p className="truncate text-xs text-slate-500" dir="auto">{[p.project ? p.name : "", p.sheet, new Date(p.savedAt).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB")].filter(Boolean).join(" — ")}</p>
                </div>
                <div className="flex gap-2">
                  {away.includes(p) ? <Button size="sm" onClick={() => void bring(p)} disabled={busy}>{t(list.some((m) => m.id === p.key) ? "st.acc.openNewer" : "st.acc.open")}</Button> : <span className="self-center text-xs text-slate-500">{t("st.acc.same")}</span>}
                  <Button size="sm" variant="ghost" onClick={() => void removeThere(p)} disabled={busy}>{t(sure === `@${p.id}` ? "st.recent.sure" : "st.acc.delete")}</Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
