"use client";

import { createContext, useContext, useLayoutEffect } from "react";
import type { Locale } from "@/lib/i18n";
import { applyTheme, darkModeQuery, themePreference } from "@/lib/theme";

const LocaleContext = createContext<Locale>("zh");
export function LocaleProvider({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  useLayoutEffect(() => {
    // A client navigation between locale root params replaces HTML attributes.
    // Restore the saved appearance before painting the new language.
    let saved = null;
    try { saved = localStorage.getItem("blog-theme"); } catch { /* Storage may be disabled. */ }
    applyTheme(themePreference(saved));
    const media = matchMedia(darkModeQuery);
    function followSystem() {
      if (document.documentElement.dataset.preference === "system") applyTheme("system");
    }
    media.addEventListener("change", followSystem);
    return () => media.removeEventListener("change", followSystem);
  }, [locale]);
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}
export function useLocale() { return useContext(LocaleContext); }
