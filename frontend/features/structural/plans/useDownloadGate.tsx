"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import useAuthStore from "@/store/authStore";
import { fetchEntitlement, recordUsage, type Entitlement } from "./plans.api";

const statusOf = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;

type Run = () => void | Promise<void>;
/**
 * A developer's machine has no plans service: there, and only there, a download
 * goes through uncounted. The published site is built for production, where
 * this is false and cannot be switched from the browser.
 */
const LOCAL_TRIAL = process.env.NODE_ENV !== "production";
export type GateDialogKind = "signin" | "upgrade" | "confirm" | "unreachable";

/**
 * Final downloads (the package, the sheets, the report) need an account and a
 * project left on the plan. Using the tool stays free and open to visitors.
 *
 * `gate(key, run)`: signs in if needed, then — before a project is counted —
 * asks the engineer to confirm (so a project is never used by surprise), counts
 * it once (the same project again is free), then runs the download. On 402
 * shows the upgrade dialog. If the plans service cannot be reached NOTHING is
 * downloaded: a download that goes through when the count fails is a free
 * download for anyone who unplugs the network before pressing the button.
 */
export function useDownloadGate(onFinished?: () => void) {
  const user = useAuthStore((s) => s.user);
  const [ent, setEnt] = useState<Entitlement | null>(null);
  const [dialog, setDialog] = useState<GateDialogKind | null>(null);
  const counted = useRef(new Set<string>());
  /** the projects counted in this visit, for the page (the sheets preview is clean once its project is counted) */
  const [countedKeys, setCountedKeys] = useState<string[]>([]);
  const waiting = useRef<{ key: string; run: Run } | null>(null);

  const refresh = useCallback(async () => {
    try {
      setEnt(await fetchEntitlement());
    } catch {
      setEnt(null);
    }
  }, []);

  useEffect(() => {
    if (user) void refresh();
    else setEnt(null);
  }, [user, refresh]);

  const finish = useCallback(
    async (run: Run) => {
      await run();
      onFinished?.();
    },
    [onFinished],
  );

  /** Counts the project (once) and runs the download. */
  const count = useCallback(
    async (key: string, run: Run) => {
      try {
        const r = await recordUsage(key);
        setEnt(r.entitlement);
        counted.current.add(key);
        setCountedKeys((k) => (k.includes(key) ? k : [...k, key]));
      } catch (e) {
        const s = statusOf(e);
        if (s === 401 || s === 403) return setDialog("signin");
        if (s === 402) {
          void refresh();
          return setDialog("upgrade");
        }
        // 404 / 5xx / offline: the project could not be counted, so nothing is downloaded
        if (!LOCAL_TRIAL) return setDialog("unreachable");
        counted.current.add(key);
        setCountedKeys((k) => (k.includes(key) ? k : [...k, key]));
      }
      await finish(run);
    },
    [refresh, finish],
  );

  const gate = useCallback(
    async (key: string, run: Run) => {
      if (counted.current.has(key)) return finish(run);
      let e: Entitlement;
      try {
        e = await fetchEntitlement();
        setEnt(e);
      } catch (err) {
        const s = statusOf(err);
        if (s === 401 || s === 403) return setDialog("signin");
        if (!LOCAL_TRIAL) return setDialog("unreachable"); // no answer from the plans service: no download
        return count(key, run);
      }
      // Nothing left: the server decides (an already-counted project still downloads).
      if (e.remaining <= 0) return count(key, run);
      waiting.current = { key, run };
      setDialog("confirm");
    },
    [count, finish],
  );
  const isCounted = useCallback((key: string) => countedKeys.includes(key), [countedKeys]);

  const confirm = useCallback(() => {
    const w = waiting.current;
    waiting.current = null;
    setDialog(null);
    if (w) void count(w.key, w.run);
  }, [count]);

  const closeDialog = useCallback(() => {
    waiting.current = null;
    setDialog(null);
  }, []);

  return { gate, ent, dialog, confirm, closeDialog, isCounted };
}

/** The sign-in / confirm / upgrade dialog of the download gate. */
export function GateDialog({ kind, ent, onClose, onConfirm }: { kind: GateDialogKind; ent: Entitlement | null; onClose: () => void; onConfirm: () => void }) {
  const { t } = useI18n();
  const next = typeof window !== "undefined" ? encodeURIComponent(window.location.pathname) : "%2Fstructural";
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" onClick={onClose}>
      <div
        className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-gradient-to-br from-[#0b3b3c] to-[#12595a] px-6 py-5 text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#e3a07c]">CLINKA</p>
          <h3 className="mt-1 text-xl font-bold">{t(`stplan.gate.${kind}Title`)}</h3>
        </div>
        <div className="space-y-4 p-6 text-sm text-slate-600 dark:text-slate-300">
          {kind === "signin" && (
            <>
              <p>{t("stplan.gate.signinBody")}</p>
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500 dark:bg-slate-800/60">{t("stplan.gate.signinTip")}</p>
              <div className="flex flex-wrap gap-2">
                <a href={`/login?next=${next}`} target="_blank" rel="noopener">
                  <Button>{t("stplan.gate.signinNewTab")}</Button>
                </a>
                <a href={`/register?next=${next}`} target="_blank" rel="noopener">
                  <Button variant="secondary">{t("stplan.gate.register")}</Button>
                </a>
              </div>
            </>
          )}
          {kind === "confirm" && (
            <>
              <p>{t("stplan.gate.confirmBody", { n: ent?.remaining ?? 0, q: ent?.quota ?? 0 })}</p>
              <ul className="space-y-1.5 rounded-lg bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
                <li>• {t("stplan.gate.confirmTip1")}</li>
                <li>• {t("stplan.gate.confirmTip2")}</li>
                <li>• {t("stplan.gate.confirmTip3")}</li>
              </ul>
              <div className="flex flex-wrap gap-2">
                <Button onClick={onConfirm}>{t("stplan.gate.confirmGo")}</Button>
                <Button variant="secondary" onClick={onClose}>{t("stplan.gate.confirmBack")}</Button>
              </div>
            </>
          )}
          {kind === "upgrade" && (
            <>
              <p>{t("stplan.gate.upgradeBody", { n: ent?.quota ?? 0 })}</p>
              {(ent?.sharedUsed ?? 0) > 0 && <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">{t("stplan.gate.sharedBody")}</p>}
              {ent?.pending && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">{t("stplan.gate.pending")}</p>}
              <Link href="/structural/pricing" target="_blank">
                <Button>{t("stplan.gate.seePlans")}</Button>
              </Link>
            </>
          )}
          {kind === "unreachable" && <p>{t("stplan.gate.unreachableBody")}</p>}
          {kind !== "confirm" && (
            <button type="button" className="block text-xs text-slate-500 hover:underline" onClick={onClose}>
              {t("stplan.gate.close")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
