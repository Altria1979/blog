"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "./icon";
import { getMessages } from "@/lib/messages";
import { applyTheme, defaultTheme, themeChangeEvent, themePreference, type Theme } from "@/lib/theme";
import { useLocale } from "./locale-provider";

function subscribe(callback: () => void) {
  window.addEventListener(themeChangeEvent, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(themeChangeEvent, callback);
    window.removeEventListener("storage", callback);
  };
}
function currentTheme(): Theme {
  return themePreference(document.documentElement.dataset.preference);
}

export function ThemeToggle() {
  const t = getMessages(useLocale());
  const [tooltipDismissed, setTooltipDismissed] = useState(false);
  useEffect(() => {
    function dismissTooltip(event: KeyboardEvent) {
      if (event.key === "Escape") setTooltipDismissed(true);
    }
    document.addEventListener("keydown", dismissTooltip);
    return () => document.removeEventListener("keydown", dismissTooltip);
  }, []);
  const theme = useSyncExternalStore(
    subscribe,
    currentTheme,
    () => defaultTheme,
  );
  function setTheme(value: Theme) {
    applyTheme(value);
    try {
      localStorage.setItem("blog-theme", value);
    } catch {
      /* Private browsing can disable storage. */
    }
  }
  return (
    <div
      className="theme-toggle"
      role="group"
      aria-label={t.appearance}
      data-tooltip-dismissed={tooltipDismissed || undefined}
    >
      {(
        [
          { value: "light", label: t.themeLight, icon: "sun" },
          { value: "system", label: t.themeSystem, icon: "monitor" },
          { value: "dark", label: t.themeDark, icon: "moon" },
        ] as const
      ).map((item) => (
        <button
          key={item.value}
          type="button"
          aria-label={item.label}
          aria-pressed={theme === item.value}
          onPointerEnter={() => setTooltipDismissed(false)}
          onFocus={() => setTooltipDismissed(false)}
          onClick={() => setTheme(item.value)}
        >
          <Icon name={item.icon} width="17" height="17" />
          <span className="theme-tooltip" aria-hidden="true">{item.label}</span>
        </button>
      ))}
    </div>
  );
}
