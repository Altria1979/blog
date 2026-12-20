export type Theme = "light" | "system" | "dark";
export const defaultTheme = "dark";
export const themeColors = { light: "hsl(220 20% 98%)", dark: "hsl(220 10% 10%)" };
export const themeChangeEvent = "blog-theme-change";
export const darkModeQuery = "(prefers-color-scheme: dark)";

export function themePreference(value: string | null | undefined): Theme {
  return value === "light" || value === "system" || value === "dark" ? value : defaultTheme;
}

export function applyTheme(preference: Theme) {
  const theme = preference === "system" ? (matchMedia(darkModeQuery).matches ? "dark" : "light") : preference;
  const root = document.documentElement;
  root.dataset.preference = preference;
  root.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColors[theme]);
  window.dispatchEvent(new Event(themeChangeEvent));
}
