import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { IS_CAPACITOR, IS_TAURI } from "./core/platform";
import { applyTheme } from "./lib/platform";
import { restorePrivacy } from "./lib/privacy";

applyTheme(undefined);
restorePrivacy();

// Vertical scrollers never scroll sideways (focus/scrollIntoView could otherwise shift a view on iOS).
document.addEventListener(
  "scroll",
  (e) => {
    const t = e.target;
    if (t instanceof HTMLElement && t.scrollLeft !== 0 && t.classList.contains("scroll-area")) t.scrollLeft = 0;
  },
  { capture: true, passive: true },
);

// The service worker (offline cache + background sync) is only used by the web/PWA build;
// inside Tauri the app is served from the bundle anyway.
if (!IS_TAURI && !IS_CAPACITOR && import.meta.env.MODE !== "mobile" && "serviceWorker" in navigator && import.meta.env.PROD) {
  // Auto-update: look for a new build hourly and whenever the app comes to the foreground; the new
  // service worker takes over immediately and the page reloads (registerType "autoUpdate").
  import("virtual:pwa-register").then(({ registerSW }) =>
    registerSW({
      immediate: true,
      onRegisteredSW(_url, reg) {
        if (!reg) return;
        window.setInterval(() => void reg.update(), 3600_000);
        document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void reg.update());
      },
    }),
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
