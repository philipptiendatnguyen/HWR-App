// Privacy mode: everything marked with the class "private" is blurred until it is switched off (this device only).
import { useSyncExternalStore } from "react";

const KEY = "hwr-privacy";
const EVENT = "hwr-app:privacy";
const isOn = () => document.documentElement.classList.contains("privacy");

export function setPrivacy(on: boolean): void {
  document.documentElement.classList.toggle("privacy", on);
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: applies until reload */
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Before the first paint, so nothing private flashes up after a restart. */
export function restorePrivacy(): void {
  try {
    if (localStorage.getItem(KEY) === "1") setPrivacy(true);
  } catch {
    /* ignore */
  }
}

export const usePrivacy = () =>
  useSyncExternalStore(
    (l) => (window.addEventListener(EVENT, l), () => window.removeEventListener(EVENT, l)),
    isOn,
  );
