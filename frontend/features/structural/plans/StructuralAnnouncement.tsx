"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";

const KEY = "clinka.st.announce.dismissed.v1";

/** "New" pill next to the structural assistant link. */
export function NewBadge({ className }: { className?: string }) {
  const { t } = useI18n();
  return (
    <span className={cn("inline-flex items-center rounded-full bg-[#c97a51] px-1.5 py-px text-[10px] font-bold uppercase leading-4 text-white", className)}>
      {t("stplan.new")}
    </span>
  );
}

/**
 * A dismissible announcement of the structural assistant for the platform's
 * visitors. The dismissal is remembered on this device. Hidden on the tool's own pages.
 */
export function StructuralAnnouncement({ variant = "card" }: { variant?: "card" | "bar" }) {
  const { t } = useI18n();
  const path = usePathname()?.replace(/^\/(ar|en)(?=\/|$)/, "") || "/";
  const [show, setShow] = useState(false);

  useEffect(() => {
    try {
      setShow(localStorage.getItem(KEY) !== "1");
    } catch {
      setShow(false);
    }
  }, []);

  if (!show || path.startsWith("/structural") || path.startsWith("/admin")) return null;

  const dismiss = () => {
    setShow(false);
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className={cn(
        "relative overflow-hidden bg-gradient-to-r from-[#062a2b] via-[#0b3b3c] to-[#12595a] text-white",
        variant === "card" ? "mb-6 rounded-2xl px-5 py-4 shadow-lg" : "px-4 py-2.5",
      )}
      role="region"
      aria-label={t("stplan.ann.label")}
    >
      <div aria-hidden className="pointer-events-none absolute -end-10 -top-16 h-40 w-40 rounded-full bg-[#c97a51]/40 blur-3xl" />
      <div className={cn("relative mx-auto flex items-center gap-3", variant === "bar" && "max-w-7xl")}>
        <span className="hidden shrink-0 rounded-full bg-[#c97a51] px-2 py-0.5 text-[11px] font-bold uppercase sm:inline">{t("stplan.new")}</span>
        <p className="min-w-0 flex-1 text-sm">
          <span className="font-bold">{t("stplan.ann.title")}</span> <span className="text-teal-50/80">{t("stplan.ann.body")}</span>
        </p>
        <Link href="/structural" onClick={dismiss} className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#0b3b3c] hover:bg-teal-50">
          {t("stplan.ann.cta")}
        </Link>
        <button type="button" onClick={dismiss} aria-label={t("stplan.ann.close")} className="shrink-0 rounded-md p-1 text-lg leading-none text-white/70 hover:bg-white/10 hover:text-white">
          ×
        </button>
      </div>
    </div>
  );
}
