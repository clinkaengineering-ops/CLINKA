"use client";

// Admin messaging center:
//  • Email + in-app announcement to engineers (optionally one specialty),
//    clients or everyone — e.g. "a new project was posted".
//  • WhatsApp: share a project (or any message) to a WhatsApp group or
//    contact in one tap. Automatic sending to each engineer's WhatsApp needs
//    the official WhatsApp Business API and engineers' phone numbers — see the
//    note shown in this panel.
import { useEffect, useMemo, useState } from "react";
import { Button, Card, Field, Input, Textarea } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import { formatMoney } from "@/features/escrow/utils/formatMoney";
import { fetchProjects, type Project } from "@/features/projects/api/project.api";
import {
  previewBroadcast,
  sendBroadcast,
  type BroadcastInput,
} from "../api/admin.broadcast.api";

type Audience = BroadcastInput["audience"];

function errorText(err: unknown, fallback: string) {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message ?? e?.message ?? fallback;
}

const selectClass =
  "w-full h-10 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm";

export function AdminMessagingCenter() {
  const { t, lang } = useI18n();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState("");
  const [audience, setAudience] = useState<Audience>("ENGINEERS");
  const [specialty, setSpecialty] = useState<"" | "CIVIL" | "ARCHITECTURAL">("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [recipients, setRecipients] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetchProjects()
      .then(setProjects)
      .catch(() => setProjects([]));
  }, []);

  const project = useMemo(() => projects.find((p) => p.id === projectId) ?? null, [projects, projectId]);
  const projectUrl =
    project && typeof window !== "undefined" ? `${window.location.origin}/projects?id=${project.id}` : "";

  // Picking a project fills in a ready-made announcement (still editable).
  function chooseProject(id: string) {
    setProjectId(id);
    setRecipients(null);
    const p = projects.find((x) => x.id === id);
    if (!p) return;
    setAudience("ENGINEERS");
    setSubject(t("adm.bc.tplSubject", { title: p.title }).slice(0, 120));
    setMessage(
      t("adm.bc.tplMessage", {
        title: p.title,
        budget: formatMoney(p.budget),
        description: p.description.slice(0, 400),
      }),
    );
  }

  const input: BroadcastInput = {
    audience,
    ...(audience === "ENGINEERS" && specialty ? { specialty } : {}),
    subject: subject.trim(),
    message: message.trim(),
    ...(projectId ? { projectId } : {}),
  };
  const ready = input.subject.length >= 3 && input.message.length >= 10;

  /** Returns the count, or null when it could not be fetched. */
  async function countRecipients(): Promise<number | null> {
    setBusy(true);
    setNotice(null);
    try {
      const r = await previewBroadcast(input);
      setRecipients(r.recipients);
      return r.recipients;
    } catch (err) {
      setNotice({ ok: false, text: errorText(err, t("ui.requestFailed")) });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function send(testOnly: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const r = await sendBroadcast({ ...input, testOnly });
      setNotice({
        ok: true,
        text: testOnly ? t("adm.bc.testSent") : t("adm.bc.started", { n: r.recipients }),
      });
      setConfirming(false);
    } catch (err) {
      setNotice({ ok: false, text: errorText(err, t("ui.requestFailed")) });
    } finally {
      setBusy(false);
    }
  }

  function shareOnWhatsApp() {
    const text = [subject, message, projectUrl].filter(Boolean).join("\n\n");
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card className="p-6 space-y-5">
        <div>
          <h2 className="text-lg font-bold">{t("adm.bc.title")}</h2>
          <p className="text-sm text-slate-500 mt-1">{t("adm.bc.subtitle")}</p>
        </div>

        <Field label={t("adm.bc.project")}>
          <select value={projectId} onChange={(e) => chooseProject(e.target.value)} className={selectClass}>
            <option value="">{t("adm.bc.noProject")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} — {formatMoney(p.budget)}
              </option>
            ))}
          </select>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("adm.bc.audience")}>
            <select
              value={audience}
              onChange={(e) => {
                setAudience(e.target.value as Audience);
                setRecipients(null);
              }}
              className={selectClass}
            >
              <option value="ENGINEERS">{t("adm.bc.engineers")}</option>
              <option value="CLIENTS">{t("adm.bc.clients")}</option>
              <option value="ALL">{t("adm.bc.everyone")}</option>
            </select>
          </Field>
          {audience === "ENGINEERS" && (
            <Field label={t("adm.bc.specialty")}>
              <select
                value={specialty}
                onChange={(e) => {
                  setSpecialty(e.target.value as typeof specialty);
                  setRecipients(null);
                }}
                className={selectClass}
              >
                <option value="">{t("adm.bc.allSpecialties")}</option>
                <option value="ARCHITECTURAL">{t("spec.ARCHITECTURAL")}</option>
                <option value="CIVIL">{t("spec.CIVIL")}</option>
              </select>
            </Field>
          )}
        </div>

        <Field label={t("adm.bc.subject")}>
          <Input value={subject} maxLength={120} onChange={(e) => setSubject(e.target.value)} dir="auto" />
        </Field>
        <Field label={t("adm.bc.message")}>
          <Textarea rows={8} value={message} maxLength={3000} onChange={(e) => setMessage(e.target.value)} dir="auto" />
        </Field>

        {notice && (
          <p
            className={cn(
              "rounded-lg border p-3 text-sm",
              notice.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300"
                : "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300",
            )}
          >
            {notice.text}
          </p>
        )}

        {confirming ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-900/50 dark:bg-amber-950/30">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              {t("adm.bc.confirm", { n: recipients ?? 0 })}
            </p>
            <div className="mt-3 flex gap-2">
              <Button onClick={() => send(false)} disabled={busy}>
                {t("adm.bc.confirmSend")}
              </Button>
              <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>
                {t("common.cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={countRecipients} disabled={!ready || busy}>
              {recipients == null ? t("adm.bc.count") : t("adm.bc.recipients", { n: recipients })}
            </Button>
            <Button variant="secondary" onClick={() => send(true)} disabled={!ready || busy}>
              {t("adm.bc.test")}
            </Button>
            <Button
              onClick={async () => {
                // Always confirm with a fresh, real count; never on a failed one.
                const n = await countRecipients();
                if (n != null) setConfirming(true);
              }}
              disabled={!ready || busy}
            >
              {t("adm.bc.send")}
            </Button>
          </div>
        )}
      </Card>

      <div className="space-y-4">
        <Card className="p-5 space-y-3">
          <h3 className="font-bold">{t("adm.wa.title")}</h3>
          <p className="text-sm text-slate-500">{t("adm.wa.desc")}</p>
          <Button className="w-full !bg-[#1f9e4f] hover:!bg-[#198342]" onClick={shareOnWhatsApp} disabled={!ready}>
            {t("adm.wa.share")}
          </Button>
        </Card>
        <Card className="p-5 space-y-2 text-sm">
          <h3 className="font-bold">{t("adm.wa.autoTitle")}</h3>
          <p className="text-slate-500 leading-7">{t("adm.wa.autoDesc")}</p>
        </Card>
        {project && (
          <Card className="p-5 text-sm space-y-1">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">{t("adm.bc.selected")}</p>
            <p className="font-semibold">{project.title}</p>
            <p className="text-slate-500">{formatMoney(project.budget)} · {lang === "ar" ? `${project._count?.bids ?? 0} عروض` : `${project._count?.bids ?? 0} bids`}</p>
          </Card>
        )}
      </div>
    </div>
  );
}
