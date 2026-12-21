"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import enDict from "./en.json";
import arDict from "./ar.json";

export type Lang = "en" | "ar";
type Dict = Record<string, string>;

const dicts: Record<Lang, Dict> = {
  en: enDict as Dict,
  ar: arDict as Dict,
};

type Ctx = {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (k: string, params?: Record<string, string | number>) => string;
  dir: "ltr" | "rtl";
};

// Only used outside <I18nProvider> (e.g. isolated component tests): English text.
const I18nCtx = createContext<Ctx>({
  lang: "en",
  setLang: () => {},
  t: (k, params) => {
    let str = dicts.en[k] ?? k;
    for (const [key, value] of Object.entries(params ?? {})) {
      str = str.replace(new RegExp(`{${key}}`, "g"), String(value));
    }
    return str;
  },
  dir: "ltr",
});

const LANG_KEY = "clinka.lang";

const isValidLang = (l: unknown): l is Lang => l === "en" || l === "ar";

export function I18nProvider({ children, serverLocale }: { children: ReactNode; serverLocale?: Lang }) {
  const [lang, setLangState] = useState<Lang>(
    isValidLang(serverLocale) ? serverLocale : "ar"
  );

  // Switching language also moves the URL to /ar/... or /en/... and remembers
  // the choice in a cookie, so every page (and the next visit) keeps it.
  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      document.cookie = `${LANG_KEY}=${next}; path=/; max-age=31536000; samesite=lax`;
      const { pathname, search, hash } = window.location;
      const swapped = pathname.replace(/^\/(ar|en)(?=\/|$)/, `/${next}`);
      const target = swapped === pathname && !/^\/(ar|en)(\/|$)/.test(pathname)
        ? `/${next}${pathname}`
        : swapped;
      if (target !== pathname) window.history.replaceState(null, "", target + search + hash);
    } catch {
      // cookies or history unavailable: the in-page switch still works
    }
  }, []);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    if (isValidLang(serverLocale)) {
      setLangState(serverLocale);
    } else {
      const stored = localStorage.getItem(LANG_KEY) as Lang | null;
      if (isValidLang(stored)) setLangState(stored);
    }
    setHydrated(true);
  }, [serverLocale]);

  const dir: "ltr" | "rtl" = lang === "ar" ? "rtl" : "ltr";

  useEffect(() => {
    if (!hydrated) return;
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    localStorage.setItem(LANG_KEY, lang);
  }, [lang, dir, hydrated]);

  const value = useMemo<Ctx>(
    () => ({
      lang,
      setLang,
      dir,
      t: (k: string, params?: Record<string, string | number>) => {
        const dict = dicts[lang] ?? dicts.en ?? {};
        const fallback = dicts.en ?? {};
        let str = dict[k] ?? fallback[k] ?? k;
        if (params) {
          for (const [key, value] of Object.entries(params)) {
            str = str.replace(new RegExp(`{${key}}`, "g"), String(value));
          }
        }
        return str;
      },
    }),
    [lang, dir, setLang],
  );

  return <I18nCtx.Provider value={value}>{children}</I18nCtx.Provider>;
}

export const useI18n = () => useContext(I18nCtx);

/**
 * A text in a given language, whatever the site's language is — e.g. the
 * structural sheets and report, whose language the engineer chooses.
 */
export function translate(lang: Lang, k: string, params?: Record<string, string | number>): string {
  let str = dicts[lang]?.[k] ?? dicts.en[k] ?? k;
  for (const [key, value] of Object.entries(params ?? {})) {
    str = str.replace(new RegExp(`{${key}}`, "g"), String(value));
  }
  return str;
}
