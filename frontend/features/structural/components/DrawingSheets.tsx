"use client";

import { useMemo, useState } from "react";
import { Button, Card } from "@/components/UI";
import { useI18n } from "@/i18n";
import { cn } from "@/utils/cn";
import type { DrawingSet } from "../engine/drawings";
import { drawingSetDxf, printableHtml, sheetSvg } from "../engine/sheetRender";
import { canvasMeasure } from "../engine/cadArabic";

interface Props {
  set: DrawingSet;
  baseName: string;
  onDownload: (name: string, content: string, mime: string) => void;
  /** the one-click package of everything */
  onPackage?: () => void;
  /** its progress, % (null when idle) */
  packing?: number | null;
  /** final downloads go through the plan gate (sign-in, project count) */
  guard?: (run: () => void) => void;
  /** the language of the sheets, chosen by the engineer (defaults to the site's language) */
  outLang?: "ar" | "en";
  onOutLang?: (l: "ar" | "en") => void;
}

/** The final drawing sheets: preview, print to PDF, download for AutoCAD. */
export function DrawingSheets({ set, baseName, onDownload, onPackage, packing = null, guard = (run) => run(), outLang, onOutLang }: Props) {
  const { t, lang: siteLang } = useI18n();
  const lang = outLang ?? siteLang;
  const [active, setActive] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [blocked, setBlocked] = useState(false);
  const sheet = set.sheets[Math.min(active, set.sheets.length - 1)];
  const svg = useMemo(() => sheetSvg(sheet, lang), [sheet, lang]);

  const print = (mono = false) => {
    const w = window.open("", "_blank");
    if (!w) {
      setBlocked(true);
      return;
    }
    setBlocked(false);
    w.document.open();
    w.document.write(printableHtml(set.sheets, lang, `${baseName} — CLINKA`, { mono }));
    w.document.close();
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
        <div>
          <h3 className="text-lg font-bold">{t("st.sheets.title")}</h3>
          <p className="text-sm text-slate-500">{t("st.sheets.subtitle", { n: set.sheets.length })}</p>
        </div>
        {onOutLang && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-semibold text-slate-500">{t("st.sheets.lang")}</span>
            <div className="inline-flex rounded-lg border border-slate-300 p-0.5 text-sm dark:border-slate-700" role="group" aria-label={t("st.sheets.lang")}>
              {(["ar", "en"] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={lang === l}
                  onClick={() => onOutLang(l)}
                  className={cn(
                    "rounded-md px-3 py-1 font-semibold transition",
                    lang === l ? "bg-brand-teal text-white dark:bg-electric-400 dark:text-slate-950" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                  )}
                >
                  {l === "ar" ? "العربية" : "English"}
                </button>
              ))}
            </div>
          </div>
        )}
        {onPackage && (
          <div className="flex flex-col items-end gap-1">
            <Button onClick={onPackage} disabled={packing !== null}>
              {packing !== null ? t("st.pack.busy", { p: packing }) : t("st.pack.button")}
            </Button>
            <span className="max-w-xs text-end text-[11px] leading-snug text-slate-500">{t("st.pack.hint")}</span>
          </div>
        )}
      </div>
      <details className="border-b border-slate-200 px-4 py-3 text-sm dark:border-slate-800">
        <summary className="cursor-pointer text-slate-600 dark:text-slate-300">{t("st.pack.separate")}</summary>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => guard(() => print(false))}>
            {t("st.sheets.pdf")}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => guard(() => print(true))}>
            {t("st.sheets.pdfMono")}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => guard(() => onDownload(`${baseName}-CLINKA-structural.dxf`, drawingSetDxf(set.sheets, { lang, measure: canvasMeasure() }), "application/dxf"))}>
            {t("st.sheets.dxf")}
          </Button>
        </div>
        <p className="mt-3 text-slate-600 dark:text-slate-300">{t("st.sheets.dxfNote")}</p>
      </details>
      {blocked && <p className="px-4 pt-3 text-sm text-rose-600">{t("st.sheets.popup")}</p>}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 px-3 pt-3 dark:border-slate-800">
        {set.sheets.map((s, i) => (
          <button
            key={s.no}
            type="button"
            onClick={() => setActive(i)}
            className={cn(
              "shrink-0 rounded-t-lg border border-b-0 px-3 py-2 text-xs font-medium transition",
              i === active
                ? "border-slate-200 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200",
            )}
          >
            <span className="me-1 text-[#c97a51]">{s.no}</span>
            {lang === "ar" ? s.title.ar : s.title.en}
          </button>
        ))}
      </div>
      <div className="relative bg-slate-200 p-3 dark:bg-slate-950">
        <div className="max-h-[75vh] overflow-auto rounded-lg">
          <div
            className="mx-auto bg-white shadow-md [&>svg]:h-auto [&>svg]:w-full"
            style={{ width: `${zoom * 100}%` }}
            // the SVG is generated by our own code from numbers and escaped text
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
        <div className="absolute bottom-5 end-5 flex gap-1">
          {[
            { k: "−", f: () => setZoom((z) => Math.max(1, z / 1.5)), label: t("st.edit.zoomOut") },
            { k: "+", f: () => setZoom((z) => Math.min(6, z * 1.5)), label: t("st.edit.zoomIn") },
          ].map((b) => (
            <button
              key={b.k}
              type="button"
              aria-label={b.label}
              title={b.label}
              onClick={b.f}
              className="h-9 w-9 rounded-lg border border-slate-300 bg-white/95 text-lg font-semibold text-slate-700 shadow-sm"
            >
              {b.k}
            </button>
          ))}
        </div>
      </div>
    </Card>
  );
}
