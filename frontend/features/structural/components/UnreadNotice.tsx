"use client";

import { useI18n } from "@/i18n";
import type { UnreadGeometry } from "../engine/unread";

/** true when the plan holds something the platform did not read */
export const hasUnread = (u: UnreadGeometry | null): u is UnreadGeometry => !!u && (u.sloped.length >= 3 || u.curved > 0 || u.roundStairs > 0);

/**
 * What the platform did not read on this plan: sloped walls, curved walls,
 * round stairs. It designs on axes at right angles, and says so rather than
 * design the rest in silence.
 */
export function UnreadNotice({ unread, className = "" }: { unread: UnreadGeometry | null; className?: string }) {
  const { t } = useI18n();
  if (!hasUnread(unread)) return null;
  const share = Math.round((100 * unread.sloped.length) / Math.max(1, unread.sloped.length + unread.straightLength));
  return (
    <div role="alert" className={`rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-700/60 dark:bg-amber-500/10 dark:text-amber-100 ${className}`}>
      <p className="font-bold">⚠️ {t("st.unread.title")}</p>
      <ul className="mt-2 list-disc space-y-1 ps-5">
        {unread.sloped.length >= 3 && (
          <li>
            {t("st.unread.sloped", { n: unread.sloped.count, m: unread.sloped.length.toFixed(0), p: share })}
            {unread.rotatedBy !== null && <b className="ms-1">{t("st.unread.rotated", { a: unread.rotatedBy })}</b>}
          </li>
        )}
        {unread.curved > 0 && <li>{t("st.unread.curved", { n: unread.curved })}</li>}
        {unread.roundStairs > 0 && <li>{t("st.unread.roundStairs", { n: unread.roundStairs })}</li>}
      </ul>
      <p className="mt-2 text-xs opacity-90">{t("st.unread.what")}</p>
    </div>
  );
}
