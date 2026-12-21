"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/UI";
import { useI18n } from "@/i18n";
import useAuthStore from "@/store/authStore";
import { fetchEntitlement, recordUsage, type Entitlement } from "./plans.api";

const statusOf = (e: unknown) => (e as { response?: { status?: number } })?.response?.status;

/**
 * Final downloads (the package, the sheets, the report) need an account and a
 * project left on the plan. Using the tool stays free and open to visitors.
 *
 * `gate(key, run)`: signs in if needed, counts the project once (the same
 * project again is free), then runs the download. On 402 shows the upgrade
 * dialog. If the plans service cannot be reached the download still goes
 * (never block an engineer's work because of our server).
 */
export function useDownloadGate(onFinished?: () => void) {
  const user = useAuthStore((s) => s.user);
  const [ent, setEnt] = useState<Entitlement | null>(null);
  const [dialog, setDialog] = useState<"signin" | "upgrade" | null>(null);
  const counted = useRef(new Set<string>());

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

  const gate = useCallback(
    async (key: string, run: () => void | Promise<void>) => {
      if (counted.current.has(key)) {
        await run();
        onFinished?.();
        return;
      }
      try {
        const r = await recordUsage(key);
        setEnt(r.entitlement);
        counted.current.add(key);
      } catch (e) {
        const s = statusOf(e);
        if (s === 401 || s === 403) {
          setDialog("signin");
          return;
        }
        if (s === 402) {
          void refresh();
          setDialog("upgrade");
          return;
        }
        // 404 / 5xx / offline: let the engineer have the files
      }
      await run();
      onFinished?.();
    },
    [refresh, onFinished],
  );

  return { gate, ent, signedIn: !!user, dialog, closeDialog: () => setDialog(null) };
}

/** The sign-in / upgrade dialog of the download gate. */
export function GateDialog({ kind, ent, onClose }: { kind: "signin" | "upgrade"; ent: Entitlement | null; onClose: () => void }) {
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
          <h3 className="mt-1 text-xl font-bold">{t(kind === "signin" ? "stplan.gate.signinTitle" : "stplan.gate.upgradeTitle")}</h3>
        </div>
        <div className="space-y-4 p-6 text-sm text-slate-600 dark:text-slate-300">
          {kind === "signin" ? (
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
          ) : (
            <>
              <p>{t("stplan.gate.upgradeBody", { n: ent?.quota ?? 0 })}</p>
              {ent?.pending && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">{t("stplan.gate.pending")}</p>}
              <Link href="/structural/pricing" target="_blank">
                <Button>{t("stplan.gate.seePlans")}</Button>
              </Link>
            </>
          )}
          <button type="button" className="block text-xs text-slate-500 hover:underline" onClick={onClose}>
            {t("stplan.gate.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
