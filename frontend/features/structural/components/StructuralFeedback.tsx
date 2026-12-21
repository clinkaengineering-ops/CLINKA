"use client";

import { useEffect, useState } from "react";
import { Button, Input } from "@/components/UI";
import { useI18n } from "@/i18n";
import { parseApiValidation } from "@/lib/validation";
import useAuthStore from "@/store/authStore";
import { submitSupportTicket } from "@/features/support/api/support.api";

interface Props {
  /** what the engineer was designing: code, system, floors, the checks… (no drawing, no personal data) */
  context: string;
  /** classes of the closed button */
  className?: string;
}

const KINDS = ["wrong", "missing", "idea", "other"] as const;
type Kind = (typeof KINDS)[number];

/**
 * "Send your feedback" on the structural assistant: a short form that lands in
 * the admin's support tickets (the same channel as the help page), with the
 * design context attached so the report can be reproduced.
 */
export function StructuralFeedback({ context, className }: Props) {
  const { t } = useI18n();
  const user = useAuthStore((s) => s.user);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("wrong");
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setName((n) => n || user.name);
      setEmail((e) => e || user.email);
    }
  }, [user]);

  const valid = name.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && message.trim().length >= 10;

  const send = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      await submitSupportTicket({
        name: name.trim(),
        email: email.trim(),
        subject: `[Structural assistant] ${t(`st.fb.kind.${kind}`)}`.slice(0, 200),
        message: `${message.trim()}\n\n---\n${context}`.slice(0, 5000),
      });
      setSent(true);
      setMessage("");
    } catch (e) {
      setError(parseApiValidation(e).message || t("st.fb.error"));
    } finally {
      setBusy(false);
    }
  };

  if (!open)
    return (
      <Button size="sm" variant="secondary" className={className} onClick={() => { setOpen(true); setSent(false); }}>
        💬 {t("st.fb.button")}
      </Button>
    );

  return (
    <div className="w-full rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
      {sent ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-emerald-600">✔ {t("st.fb.sent")}</p>
          <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>
            {t("st.fb.close")}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">{t("st.fb.title")}</h4>
            <button className="text-xs text-slate-500 hover:underline" onClick={() => setOpen(false)}>
              {t("st.fb.close")}
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {KINDS.map((k) => (
              <button
                key={k}
                onClick={() => setKind(k)}
                className={
                  kind === k
                    ? "rounded-md border border-brand-teal bg-brand-teal px-2.5 py-1 text-white dark:border-electric-400 dark:bg-electric-400 dark:text-slate-950"
                    : "rounded-md border border-slate-300 px-2.5 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                }
              >
                {t(`st.fb.kind.${k}`)}
              </button>
            ))}
          </div>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={4}
            maxLength={4000}
            placeholder={t("st.fb.placeholder")}
            className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 dark:border-slate-700"
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("st.fb.name")} />
            <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("st.fb.email")} type="email" dir="ltr" />
          </div>
          <p className="text-xs text-slate-500">{t("st.fb.attached")}</p>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <Button size="sm" onClick={send} disabled={!valid || busy}>
            {busy ? t("st.fb.sending") : t("st.fb.send")}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * After a finished project (a final download), the next drawing asks for a
 * 1–5 star rating and a comment. Lands in the admin's support tickets.
 */
export function StructuralRating({ context, onClose }: { context: string; onClose: () => void }) {
  const { t } = useI18n();
  const user = useAuthStore((s) => s.user);
  const [stars, setStars] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [email, setEmail] = useState(user?.email ?? "");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const send = async () => {
    if (!stars || !emailOk || busy) return;
    setBusy(true);
    setError(null);
    try {
      await submitSupportTicket({
        name: (user?.name ?? "Engineer").slice(0, 100),
        email: email.trim(),
        subject: `[Structural assistant] Rating ${stars}/5`,
        message: `${"★".repeat(stars)}${"☆".repeat(5 - stars)} (${stars}/5)\n\n${comment.trim() || "-"}\n\n---\n${context}`.slice(0, 5000),
      });
      setSent(true);
    } catch (e) {
      setError(parseApiValidation(e).message || t("st.fb.error"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#c97a51]/30 bg-gradient-to-br from-[#c97a51]/10 to-transparent p-5 text-sm">
      {sent ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-semibold text-emerald-700 dark:text-emerald-300">✔ {t("stplan.rate.thanks")}</p>
          <Button size="sm" variant="secondary" onClick={onClose}>{t("st.fb.close")}</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-base font-bold">{t("stplan.rate.title")}</h4>
              <p className="text-slate-500">{t("stplan.rate.hint")}</p>
            </div>
            <button type="button" className="text-xs text-slate-500 hover:underline" onClick={onClose}>{t("stplan.rate.later")}</button>
          </div>
          <div className="flex gap-1" dir="ltr" onMouseLeave={() => setHover(0)}>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`${n}/5`}
                onMouseEnter={() => setHover(n)}
                onClick={() => setStars(n)}
                className={`text-3xl leading-none transition ${(hover || stars) >= n ? "text-[#c97a51]" : "text-slate-300 dark:text-slate-600"}`}
              >
                ★
              </button>
            ))}
          </div>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={3}
            maxLength={3000}
            placeholder={t("stplan.rate.placeholder")}
            className="w-full rounded-lg border border-slate-300 bg-white/70 px-3 py-2 dark:border-slate-700 dark:bg-slate-900/60"
          />
          {!user && <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder={t("st.fb.email")} type="email" dir="ltr" />}
          {error && <p className="text-xs text-red-600">{error}</p>}
          <Button size="sm" onClick={send} disabled={!stars || !emailOk || busy}>
            {busy ? t("st.fb.sending") : t("stplan.rate.send")}
          </Button>
        </div>
      )}
    </div>
  );
}
