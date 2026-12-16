"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button, Card, Field, Input, Textarea } from "@/components/UI";
import { IconCheck, IconClose } from "@/components/Icons";
import { cn } from "@/utils/cn";
import {
  clearPendingProjectDraft,
  loadPendingProjectDraft,
  savePendingProjectDraft,
} from "../utils/pendingProjectDraft";
import {
  PROJECT_CATEGORIES,
  answersToText,
  getCategory,
  labelOf,
  missingRequired,
  suggestTitle,
  type CategoryAnswers,
  type CategoryField,
} from "../utils/projectCategories";
import {
  createProjectFormSchema,
  parseApiValidation,
  validateForm,
  type FieldErrors,
} from "@/lib/validation";
import { useCreateProject } from "../hooks/useProjects";
import type { ServiceType } from "../api/project.api";
import { useI18n } from "@/i18n";

interface PostProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: () => void;
  initialTitle?: string;
  initialDescription?: string;
  initialBudget?: string;
  initialServiceType?: ServiceType;
  /** Service category id (e.g. "architectural") picked on the homepage. */
  initialCategory?: string;
  /**
   * Visitor is not signed in. They can still write the whole project; on submit
   * it is kept in this browser and they are asked to sign up / sign in to publish.
   */
  guest?: boolean;
}

const selectClass =
  "w-full h-10 rounded-lg border bg-white dark:bg-slate-900 px-3 text-sm border-slate-200 dark:border-slate-800";

export function PostProjectModal({
  open,
  onClose,
  onCreated,
  initialTitle,
  initialDescription,
  initialBudget,
  initialServiceType,
  initialCategory,
  guest = false,
}: PostProjectModalProps) {
  const { t, lang } = useI18n();
  const serviceTypes: { value: ServiceType; labelKey: string }[] = [
    { value: "DESIGN", labelKey: "service.design" },
    { value: "SUPERVISION", labelKey: "service.supervision" },
    { value: "REVIEW", labelKey: "service.review" },
  ];
  const { create, loading, error: apiError } = useCreateProject(() => {
    clearPendingProjectDraft();
    onCreated?.();
    onClose();
  });
  const [form, setForm] = useState({
    title: "",
    description: "",
    budget: "",
    serviceType: "DESIGN" as ServiceType,
  });
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [answers, setAnswers] = useState<CategoryAnswers>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  // Guest finished writing: show the "sign up to publish" step.
  const [savedForAuth, setSavedForAuth] = useState(false);
  const [savedPreview, setSavedPreview] = useState({ title: "", description: "" });
  // Signed-in client: the project they wrote as a guest was restored.
  const [draftRestored, setDraftRestored] = useState(false);

  const category = useMemo(() => getCategory(categoryId), [categoryId]);

  useEffect(() => {
    if (!open) return;
    const pending = loadPendingProjectDraft();
    if (pending && !guest) setDraftRestored(true);
    // A restored draft already holds the composed description: show it as text.
    if (!pending && initialCategory && getCategory(initialCategory)) {
      setCategoryId(initialCategory);
    }
    setForm((prev) => ({
      title: initialTitle ?? pending?.title ?? prev.title,
      description: initialDescription ?? pending?.description ?? prev.description,
      budget: initialBudget ?? pending?.budget ?? prev.budget,
      serviceType:
        getCategory(initialCategory)?.serviceType ??
        initialServiceType ??
        pending?.serviceType ??
        prev.serviceType,
    }));
  }, [
    guest,
    open,
    initialTitle,
    initialDescription,
    initialBudget,
    initialServiceType,
    initialCategory,
  ]);

  if (!open) return null;

  function chooseCategory(id: string | null) {
    setCategoryId(id);
    setAnswers({});
    setMissing([]);
    const cat = getCategory(id);
    if (cat) setForm((f) => ({ ...f, serviceType: cat.serviceType }));
  }

  function setAnswer(id: string, value: string | string[]) {
    setAnswers((a) => ({ ...a, [id]: value }));
    setMissing((m) => m.filter((x) => x !== id));
  }

  function handleClose() {
    // A signed-in client who closes without publishing drops the restored
    // draft, so it does not keep reopening on every page.
    if (!guest) clearPendingProjectDraft();
    setSavedForAuth(false);
    setDraftRestored(false);
    onClose();
  }

  async function handleSubmit() {
    let title = form.title;
    let description = form.description;
    if (category) {
      const miss = missingRequired(category, answers);
      setMissing(miss);
      if (miss.length > 0) {
        setFieldErrors({ _form: t("pm.cat.fillRequired") });
        return;
      }
      const brief = answersToText(category, answers, lang);
      description = form.description.trim()
        ? `${brief}\n\n${lang === "ar" ? "ملاحظات" : "Notes"}: ${form.description.trim()}`
        : brief;
      if (!title.trim()) title = suggestTitle(category, answers, lang);
    }
    const result = validateForm(createProjectFormSchema, {
      title,
      description,
      budget: form.budget,
      serviceType: form.serviceType,
    });
    if (!result.success) {
      setFieldErrors(result.errors);
      return;
    }
    setFieldErrors({});
    if (guest) {
      // Save the composed project, but keep the form as the visitor typed it
      // (notes stay notes), so "Edit project details" never duplicates the brief.
      savePendingProjectDraft({ ...form, title, description });
      setSavedPreview({ title, description });
      setSavedForAuth(true);
      return;
    }
    try {
      await create(result.data);
      setForm({ title: "", description: "", budget: "", serviceType: "DESIGN" });
      setCategoryId(null);
      setAnswers({});
    } catch (e) {
      const { errors } = parseApiValidation(e);
      setFieldErrors(errors);
    }
  }

  function renderField(f: CategoryField) {
    const label = labelOf(f.label, lang) + (f.required ? " *" : "");
    const error = missing.includes(f.id) ? t("pm.cat.required") : undefined;
    const value = answers[f.id];
    if (f.type === "select") {
      return (
        <Field key={f.id} label={label} error={error}>
          <select
            value={typeof value === "string" ? value : ""}
            onChange={(e) => setAnswer(f.id, e.target.value)}
            className={cn(selectClass, error && "border-rose-500")}
          >
            <option value="">{t("pm.cat.choose")}</option>
            {f.options.map((o) => {
              const v = labelOf(o, lang);
              return <option key={v} value={v}>{v}</option>;
            })}
          </select>
        </Field>
      );
    }
    if (f.type === "multi") {
      const selected = Array.isArray(value) ? value : [];
      return (
        <Field key={f.id} label={label} error={error}>
          <div className="flex flex-wrap gap-2">
            {f.options.map((o) => {
              const v = labelOf(o, lang);
              const on = selected.includes(v);
              return (
                <button
                  key={v}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setAnswer(f.id, on ? selected.filter((x) => x !== v) : [...selected, v])}
                  className={cn(
                    "min-h-9 rounded-full border px-3 text-xs font-semibold transition",
                    on
                      ? "border-brand-teal bg-brand-teal text-white"
                      : "border-slate-200 text-slate-600 hover:border-brand-teal dark:border-slate-700 dark:text-slate-300",
                  )}
                >
                  {on && "✓ "}
                  {v}
                </button>
              );
            })}
          </div>
        </Field>
      );
    }
    return (
      <Field key={f.id} label={label + (f.type === "number" && f.unit ? ` (${labelOf(f.unit, lang)})` : "")} error={error}>
        <Input
          type={f.type === "number" ? "number" : "text"}
          min={f.type === "number" ? 0 : undefined}
          value={typeof value === "string" ? value : ""}
          error={!!error}
          onChange={(e) => setAnswer(f.id, e.target.value)}
          placeholder={
            f.type === "number" ? f.placeholder : f.placeholder ? labelOf(f.placeholder, lang) : undefined
          }
        />
      </Field>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <Card className="w-full max-w-2xl flex flex-col max-h-[92vh] overflow-hidden">
        <div className="flex items-center justify-between p-6 border-b border-slate-100 dark:border-slate-800 shrink-0">
          <div>
            <h2 className="text-lg font-bold">{t("pm.postModal.title")}</h2>
            {category && !savedForAuth && (
              <p className="text-xs text-slate-500 mt-0.5">{labelOf(category.hint, lang)}</p>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label={t("common.close")}
          >
            <IconClose width={18} height={18} />
          </button>
        </div>

        {savedForAuth ? (
          <div className="p-6 space-y-5 overflow-y-auto text-center">
            <div className="mx-auto h-14 w-14 rounded-full bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
              <IconCheck width={28} height={28} />
            </div>
            <div>
              <h3 className="text-lg font-bold">{t("pm.postModal.readyTitle")}</h3>
              <p className="mt-1 text-sm text-slate-500">{t("pm.postModal.readyDesc")}</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-start">
              <p className="font-semibold truncate">{savedPreview.title}</p>
              <p className="mt-1 text-sm text-slate-500 line-clamp-3 whitespace-pre-line">{savedPreview.description}</p>
            </div>
            <div className="flex flex-col gap-2">
              <Link href="/register?role=client">
                <Button className="w-full">{t("pm.postModal.signUpToPublish")}</Button>
              </Link>
              <Link href={`/login?next=${encodeURIComponent("/projects?create=1")}`}>
                <Button variant="secondary" className="w-full">
                  {t("pm.postModal.signInToPublish")}
                </Button>
              </Link>
              <button
                type="button"
                onClick={() => setSavedForAuth(false)}
                className="text-xs text-slate-500 hover:underline mt-1"
              >
                {t("pm.postModal.editProject")}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="p-6 space-y-5 overflow-y-auto">
              {guest && (
                <p className="text-xs rounded-lg bg-electric-500/5 border border-electric-500/20 p-3 text-slate-600 dark:text-slate-300">
                  {t("pm.postModal.guestHint")}
                </p>
              )}
              {draftRestored && (
                <p className="text-xs rounded-lg bg-emerald-500/5 border border-emerald-500/20 p-3 text-emerald-700 dark:text-emerald-300">
                  {t("pm.postModal.draftRestored")}
                </p>
              )}
              {apiError && <p className="text-sm text-rose-500">{apiError}</p>}
              {fieldErrors._form && <p className="text-sm text-rose-500">{fieldErrors._form}</p>}

              {/* 1. What do you need? */}
              <div>
                <p className="text-sm font-semibold mb-2">{t("pm.cat.question")}</p>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {PROJECT_CATEGORIES.map((c) => {
                    const on = c.id === categoryId;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => chooseCategory(on ? null : c.id)}
                        className={cn(
                          "min-h-11 rounded-xl border px-3 py-2 text-sm font-semibold text-start transition",
                          on
                            ? "border-brand-teal bg-brand-teal/10 text-brand-teal dark:text-electric-300"
                            : "border-slate-200 hover:border-brand-teal/60 dark:border-slate-800",
                        )}
                      >
                        {labelOf(c.label, lang)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Questions for that service */}
              {category && (
                <div className="grid sm:grid-cols-2 gap-4 rounded-xl bg-slate-50 dark:bg-slate-900/50 p-4">
                  {category.fields.map(renderField)}
                </div>
              )}

              {/* 3. Title, notes, budget */}
              <Field
                label={category ? t("pm.cat.titleOptional") : t("pm.postModal.titleLabel")}
                error={fieldErrors.title}
              >
                <Input
                  value={form.title}
                  error={!!fieldErrors.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder={
                    category ? suggestTitle(category, answers, lang) : t("pm.postModal.titlePh")
                  }
                />
              </Field>

              <Field
                label={category ? t("pm.cat.notes") : t("common.description")}
                error={fieldErrors.description}
              >
                <Textarea
                  rows={category ? 3 : 4}
                  value={form.description}
                  error={!!fieldErrors.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder={category ? t("pm.cat.notesPh") : t("pm.postModal.descPh")}
                />
              </Field>

              <div className="grid sm:grid-cols-2 gap-4">
                <Field label={t("pm.postModal.budgetLabel")} error={fieldErrors.budget}>
                  <Input
                    type="number"
                    min={1}
                    value={form.budget}
                    error={!!fieldErrors.budget}
                    onChange={(e) => setForm({ ...form, budget: e.target.value })}
                    placeholder="2500"
                  />
                </Field>
                {!category && (
                  <Field label={t("pm.postModal.serviceType")} error={fieldErrors.serviceType}>
                    <select
                      value={form.serviceType}
                      onChange={(e) => setForm({ ...form, serviceType: e.target.value as ServiceType })}
                      className={cn(selectClass, fieldErrors.serviceType && "border-rose-500")}
                    >
                      {serviceTypes.map((s) => (
                        <option key={s.value} value={s.value}>
                          {t(s.labelKey)}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </div>
              <p className="text-xs text-slate-500">{t("pm.cat.noContact")}</p>
            </div>

            <div className="flex justify-end gap-2 p-6 border-t border-slate-100 dark:border-slate-800 shrink-0">
              <Button variant="ghost" onClick={handleClose} disabled={loading}>
                {t("common.cancel")}
              </Button>
              <Button
                icon={<IconCheck width={14} height={14} />}
                onClick={handleSubmit}
                disabled={loading}
              >
                {loading
                  ? t("pm.postModal.posting")
                  : guest
                    ? t("pm.postModal.continue")
                    : t("pm.postModal.submit")}
              </Button>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
