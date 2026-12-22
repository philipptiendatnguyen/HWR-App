// Background watchers while the app runs: S.A.M. deadlines (72/24/6 h alerts), Moodle direct messages, auto-silent plan.
import { registerPlugin } from "@capacitor/core";
import { useEffect, useRef } from "react";
import { deliverDigest, parseDigest, queueDigest } from "../core/digest";
import { notify } from "../core/notify";
import { CAPACITOR_PLATFORM } from "../core/platform";
import { samFetch } from "../core/scrapers/sam";
import { dueAlert, extractDeadlines, openRegistrations, type SamDeadline } from "../core/samWatch";
import type { LectureView, Settings } from "../core/types";
import { api } from "./api";

export interface DeadlineStore {
  auto: SamDeadline[];
  manual: SamDeadline[];
  open: string[];
  checkedTs: number;
}

export function parseDeadlines(raw: string | null | undefined): DeadlineStore {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return { auto: v.auto ?? [], manual: v.manual ?? [], open: v.open ?? [], checkedTs: v.checkedTs ?? 0 };
  } catch {
    return { auto: [], manual: [], open: [], checkedTs: 0 };
  }
}

export const SAM_WATCH_PAGES = ["/de/mein-studium/pruefungen.php", "/de/mein-studium/kursbelegung.php"];

export async function refreshSamDeadlines(raw: string | null | undefined): Promise<DeadlineStore> {
  const cur = parseDeadlines(raw);
  const pages = await Promise.all(SAM_WATCH_PAGES.map((p) => samFetch(p)));
  const now = Date.now() / 1000;
  return {
    ...cur,
    auto: pages.flatMap((p, i) => extractDeadlines(p, i === 0 ? "Prüfungen" : "Kursbelegung")).filter((d) => d.ts > now - 86_400),
    open: pages.flatMap(openRegistrations),
    checkedTs: now,
  };
}

const SENT_KEY = "hwr-deadline-alerts";
let lastSamTry = 0;
const ID_BASE = 7000;

/** Android/iOS: alerts as scheduled local notifications – they also fire with the app closed. */
async function scheduleNative(list: SamDeadline[]): Promise<void> {
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  if ((await LocalNotifications.checkPermissions()).display !== "granted") return;
  const pending = await LocalNotifications.getPending();
  const old = pending.notifications.filter((n) => n.id >= ID_BASE && n.id < ID_BASE + 900).map((n) => ({ id: n.id }));
  if (old.length) await LocalNotifications.cancel({ notifications: old });
  const now = Date.now() / 1000;
  const notes = list
    .flatMap((d) => [72, 24, 6].map((h) => ({ d, h, at: d.ts - h * 3600 })))
    .filter((x) => x.at > now + 60)
    .slice(0, 300)
    .map((x, i) => ({ id: ID_BASE + i, title: `Frist in ${x.h} h: ${x.d.kind === "ruecktritt" ? "Rücktritt" : x.d.kind === "anmeldung" ? "Anmeldung" : "S.A.M."}`, body: x.d.label, schedule: { at: new Date(x.at * 1000), allowWhileIdle: true }, autoCancel: true }));
  if (notes.length) await LocalNotifications.schedule({ notifications: notes });
}

interface SilentPlugin {
  schedule(o: { windows: Array<{ start: number; end: number }> }): Promise<{ ok: boolean; reason?: string }>;
}
export const SilentMode = registerPlugin<SilentPlugin>("SilentMode");

/** In-person lectures of the next 7 days as silent windows (2 min before start; back-to-back lectures merged). */
export function silentWindows(lectures: LectureView[], now: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (const l of [...lectures].sort((a, b) => a.startTs - b.startTs)) {
    if (l.effectiveCancelled || l.online || l.meetingLink || l.endTs < now || l.startTs > now + 7 * 86_400) continue;
    const w = { start: l.startTs - 120, end: l.endTs };
    const last = out[out.length - 1];
    if (last && w.start - last.end < 20 * 60) last.end = Math.max(last.end, w.end);
    else out.push(w);
  }
  return out;
}

export function useBackgroundWatchers(lectures: LectureView[], settings: Settings, updateSetting: (k: string, v: string) => Promise<void>, showToast: (m: string) => void): void {
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // S.A.M. deadlines: refresh every 6 h, alert check every 5 min.
  useEffect(() => {
    let busy = false;
    const tick = async () => {
      if (busy || !navigator.onLine) return;
      busy = true;
      try {
        let store = parseDeadlines(settingsRef.current.sam_deadlines);
        const nowS = Date.now() / 1000;
        // Failed reads are retried after 1 h without touching the stored "last checked" time.
        if (nowS - store.checkedTs > 6 * 3600 && nowS - lastSamTry > 3600 && (await api.authStatus().catch(() => null))?.loggedIn) {
          lastSamTry = nowS;
          const fresh = await refreshSamDeadlines(settingsRef.current.sam_deadlines).catch(() => null);
          if (fresh) {
            store = fresh;
            await updateSetting("sam_deadlines", JSON.stringify(store));
            if (CAPACITOR_PLATFORM) await scheduleNative([...store.auto, ...store.manual]).catch(() => undefined);
          }
        }
        if (CAPACITOR_PLATFORM) return;
        const sent: Record<string, number[]> = JSON.parse(localStorage.getItem(SENT_KEY) ?? "{}");
        for (const d of [...store.auto, ...store.manual]) {
          const step = dueAlert(d.ts, Date.now() / 1000, sent[d.id] ?? []);
          if (!step) continue;
          sent[d.id] = [...(sent[d.id] ?? []), step];
          void notify(`Frist in ≤ ${step} h`, d.label);
          showToast(`S.A.M.-Frist in ≤ ${step} h: ${d.label}`);
        }
        localStorage.setItem(SENT_KEY, JSON.stringify(sent));
      } finally {
        busy = false;
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 5 * 60_000);
    return () => window.clearInterval(id);
  }, [updateSetting, showToast]);

  // Smart digest: due at its morning/evening time even without a sync.
  useEffect(() => {
    const tick = () => void deliverDigest(parseDigest(settingsRef.current.digest), Date.now() / 1000, settingsRef.current.notify_enabled === "0").catch(() => undefined);
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Moodle direct messages: poll the unread counter every 2 min.
  useEffect(() => {
    let last = -1;
    const tick = async () => {
      if (!navigator.onLine || document.hidden) return;
      const n = await api.moodle.unread().catch(() => -1);
      if (n > last && last >= 0) {
        const text = `${n} ungelesene Unterhaltung${n === 1 ? "" : "en"}`;
        const digest = parseDigest(settingsRef.current.digest);
        const at = Math.floor(Date.now() / 1000);
        if (digest.on) void queueDigest(digest, [{ kind: "neu", area: "Nachrichten", title: "Neue Moodle-Nachricht", after: text, source: "Moodle", at }], at, settingsRef.current.notify_enabled === "0");
        else void notify("Neue Moodle-Nachricht", text);
        showToast("Neue Moodle-Nachricht – Kurse › Nachrichten");
      }
      if (n >= 0) last = n;
    };
    const t = window.setTimeout(() => void tick(), 15_000);
    const id = window.setInterval(() => void tick(), 120_000);
    return () => (window.clearTimeout(t), window.clearInterval(id));
  }, [showToast]);

  // Auto-silent (Android): hand the next 7 days of in-person lectures to the native scheduler.
  useEffect(() => {
    if (CAPACITOR_PLATFORM !== "android") return;
    const on = settings.silent_mode === "1";
    void SilentMode.schedule({ windows: on ? silentWindows(lectures, Date.now() / 1000) : [] }).catch(() => undefined);
  }, [lectures, settings.silent_mode]);
}
