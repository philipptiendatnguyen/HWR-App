import { platform } from "@tauri-apps/plugin-os";
import { useEffect, useState } from "react";
import { CAPACITOR_PLATFORM, IS_CAPACITOR, IS_TAURI, isIosBrowser } from "../core/platform";

function detect(): string {
  if (IS_CAPACITOR) return CAPACITOR_PLATFORM ?? "mobile";
  if (!IS_TAURI) return isIosBrowser() ? "ios-web" : "web";
  try {
    return platform();
  } catch {
    return "unknown";
  }
}

export const PLATFORM = detect();
export const IS_WEB = !IS_TAURI && !IS_CAPACITOR;
/** Native iOS/Android app. */
export const IS_MOBILE = PLATFORM === "ios" || PLATFORM === "android";
/** Any iOS device (app or Safari). */
export const IS_IOS = PLATFORM === "ios" || PLATFORM === "ios-web";

/** True on phones and in narrow windows. */
export function useCompactLayout(): boolean {
  const query = "(max-width: 767px)";
  const [narrow, setNarrow] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const handler = (e: MediaQueryListEvent) => setNarrow(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);
  return IS_MOBILE || narrow;
}

/** Re-renders every `intervalMs` and returns the current unix timestamp. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function applyTheme(theme: string | undefined) {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const oled = theme === "oled";
  const dark = oled || theme === "dark" || ((!theme || theme === "system") && prefersDark);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.classList.toggle("oled", oled);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", oled ? "#000000" : dark ? "#0b0b0d" : "#f2f3f7");
}

/** "red" (HWR #d50c2f) or the default blue; recolours every blue utility through the theme variables. */
export function applyAccent(accent: string | undefined) {
  document.documentElement.classList.toggle("accent-red", accent === "red");
}

/** Text size: a fixed factor, or "system" – iOS Dynamic Type; Android and browsers scale by themselves. */
export function applyFontScale(value: string | undefined) {
  let f = Number(value);
  if (!f) {
    f = 1;
    if (IS_IOS) {
      const probe = document.createElement("span");
      probe.style.cssText = "font:-apple-system-body;position:absolute;visibility:hidden";
      document.body.append(probe);
      f = parseFloat(getComputedStyle(probe).fontSize) / 17 || 1;
      probe.remove();
    }
  }
  const scale = Math.min(1.6, Math.max(0.85, f));
  document.documentElement.style.fontSize = scale === 1 ? "" : `${scale * 100}%`;
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Active appearance, for content that cannot be styled with CSS (WebGL). */
export function useThemeKey(): "light" | "dark" | "oled" {
  const read = () => (document.documentElement.classList.contains("oled") ? "oled" : document.documentElement.classList.contains("dark") ? "dark" : "light");
  const [key, setKey] = useState<"light" | "dark" | "oled">(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setKey(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);
  return key;
}

/** Text for "where did my export go". */
export const EXPORT_TARGET = IS_MOBILE ? "Dateien › HWR App" : IS_WEB ? "Downloads" : "den gewählten Ordner";
