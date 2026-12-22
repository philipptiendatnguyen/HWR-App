import { updateWidgets } from "../core/widgetBridge";
import { checkLiveLink, inLiveWindow } from "../core/liveLinks";
import { notify } from "../core/notify";
import { parseBvg } from "../core/bvg";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DeviceRevokedError } from "../core/deviceSync";
import { settingEntries } from "../core/sync";
import { useAutoDeviceSync } from "./autoSync";
import { SyncBusyError } from "../core/sync";
import type { ChangeEntry, Course, FileItem, LectureView, Settings, SyncProgress, SyncReport, Task } from "../core/types";
import { api, errorMessage } from "./api";
import { autoTriageEnabled, mailsNeedingAi, pruneMailMeta, runAiTriage } from "./inbox";
import { applyAccent, applyFontScale, applyTheme, IS_WEB } from "./platform";
import { useBackgroundWatchers } from "./watchers";

interface DataContextValue {
  lectures: LectureView[];
  tasks: Task[];
  files: FileItem[];
  courses: Course[];
  settings: Settings;
  report: SyncReport | null;
  syncing: boolean;
  progress: SyncProgress | null;
  toast: ToastState | null;
  /** Pauses (true) or resumes (false) the auto-dismiss of the current toast. */
  holdToast: (hold: boolean) => void;
  dismissToast: () => void;
  showToast: (msg: string, details?: ChangeEntry[] | null) => void;
  reload: () => Promise<void>;
  sync: () => Promise<void>;
  updateSetting: (key: string, value: string) => Promise<void>;
  replaceFile: (file: FileItem) => void;
}

export interface ToastState {
  msg: string;
  details: ChangeEntry[] | null;
  id: number;
}

const DataContext = createContext<DataContextValue | null>(null);

/** Catch-up sync when the app (re)opens and the last sync is older than this. */
const STALE_AFTER_S = 15 * 60;

async function registerPeriodicSync(minutes: number): Promise<void> {
  if (!IS_WEB || !("serviceWorker" in navigator)) return;
  try {
    const reg = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & {
      periodicSync?: { register(tag: string, opts: { minInterval: number }): Promise<void> };
    };
    if (!reg.periodicSync) return;
    const status = await navigator.permissions.query({ name: "periodic-background-sync" as PermissionName });
    if (status.state === "granted") await reg.periodicSync.register("hwr-app-sync", { minInterval: minutes * 60_000 });
  } catch {
    // Periodic Background Sync is optional (Chromium-based installed PWAs only).
  }
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [lectures, setLectures] = useState<LectureView[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [report, setReport] = useState<SyncReport | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  const syncingRef = useRef(false);

  const showToast = useCallback((msg: string, details?: ChangeEntry[] | null) => {
    setToast({ msg, details: details && details.length ? details : null, id: Date.now() });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), details && details.length ? 7000 : 4500);
  }, []);
  const holdToast = useCallback((hold: boolean) => {
    window.clearTimeout(toastTimer.current);
    if (!hold) toastTimer.current = window.setTimeout(() => setToast(null), 3000);
  }, []);
  const dismissToast = useCallback(() => {
    window.clearTimeout(toastTimer.current);
    setToast(null);
  }, []);

  const reload = useCallback(async () => {
    const [l, t, f, c, s, r] = await Promise.all([api.lectures(), api.tasks(), api.files(), api.courses(), api.settings(), api.lastReport()]);
    setLectures(l);
    setTasks(t);
    setFiles(f);
    setCourses(c);
    setSettings(s);
    setReport(r);
    applyTheme(s.theme);
    applyAccent(s.accent);
    applyFontScale(s.font_scale);
  }, []);

  /** After a sync: let the AI sort and summarise new mails in the background (if switched on). */
  const autoTriage = useCallback(async () => {
    try {
      await pruneMailMeta();
      if (!(await autoTriageEnabled())) return;
      const pending = await mailsNeedingAi(40);
      if (pending.length === 0) return;
      const n = await runAiTriage(pending, await api.lectures());
      window.dispatchEvent(new Event("hwr-app:mailmeta"));
      if (n > 0) showToast(`${n} neue E-Mail(s) von der KI eingeordnet`);
    } catch (e) {
      console.warn("KI-Einordnung fehlgeschlagen", e);
      showToast(`KI-Einordnung: ${errorMessage(e)}`);
    }
  }, [showToast]);

  const sync = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const r = await api.syncNow({ onProgress: setProgress });
      setReport(r);
      if (r.errors.length > 0) showToast(r.errors[0]);
      else if (r.changes.length > 0) showToast(`${r.changes.length} Änderung(en) übernommen`, r.entries ?? null);
      void autoTriage();
    } catch (e) {
      if (e instanceof DeviceRevokedError) {
        // Removed remotely from another device: sign out here as well.
        try {
          sessionStorage.setItem("hwr-app-notice", e.message);
        } catch {
          /* ignore */
        }
        await api.logout().catch(() => undefined);
        window.location.reload();
        return;
      }
      if (!(e instanceof SyncBusyError)) showToast(errorMessage(e));
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      setProgress(null);
      await reload().catch(() => undefined);
    }
  }, [reload, showToast, autoTriage]);

  const pushTimer = useRef<number | undefined>(undefined);
  const updateSetting = useCallback(async (key: string, value: string) => {
    await api.setSetting(key, value);
    // Push the change to the user's other devices shortly after (debounced).
    window.clearTimeout(pushTimer.current);
    pushTimer.current = window.setTimeout(() => {
      api.devices.syncNow().catch(() => undefined);
    }, 1500);
    setSettings((prev) => {
      const next = { ...prev };
      if (value === "") delete next[key];
      else next[key] = value;
      return next;
    });
    if (key === "theme") applyTheme(value);
    if (key === "accent") applyAccent(value);
    if (key === "font_scale") applyFontScale(value);
  }, []);

  const replaceFile = useCallback((file: FileItem) => {
    setFiles((prev) => prev.map((f) => (f.id === file.id ? file : f)));
  }, []);

  // Initial load + catch-up sync, resume handling, cross-context refresh, theme.
  useEffect(() => {
    const syncIfStale = async () => {
      const s = await api.settings().catch(() => null);
      if (Date.now() / 1000 - Number(s?.last_sync ?? 0) > STALE_AFTER_S) await sync();
      else await reload().catch(() => undefined);
    };
    reload()
      .then(syncIfStale)
      .catch((e) => showToast(errorMessage(e)));

    const onVisible = () => {
      if (document.visibilityState === "visible") syncIfStale();
    };
    document.addEventListener("visibilitychange", onVisible);

    // Syncs finished in another tab or in the service worker.
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("hwr-app") : null;
    if (channel) {
      channel.onmessage = (e: MessageEvent<{ type?: string }>) => {
        if (e.data?.type === "synced" && !syncingRef.current) reload().catch(() => undefined);
      };
    }

    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => setSettings((s) => (applyTheme(s.theme), s));
    mq.addEventListener("change", onScheme);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      channel?.close();
      mq.removeEventListener("change", onScheme);
    };
  }, [reload, sync, showToast]);

  // Home screen widgets / Live Activity follow the timetable.
  useEffect(() => {
    void updateWidgets(lectures);
    const id = window.setInterval(() => void updateWidgets(lectures), 10 * 60_000);
    const onVisible = () => document.visibilityState === "visible" && void updateWidgets(lectures);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [lectures]);

  // B1: BBB/Teams live check 15 min before until 15 min after the start of online lectures (every 40 s).
  const lecturesRef = useRef(lectures);
  lecturesRef.current = lectures;
  useEffect(() => {
    let busy = false;
    const tick = async () => {
      const now = Date.now() / 1000;
      const due = lecturesRef.current.filter((l) => inLiveWindow(l, now));
      if (busy || !due.length) return;
      busy = true;
      try {
        for (const l of due) {
          const found = await checkLiveLink(l).catch(() => null);
          if (!found) continue;
          await reload();
          showToast(`Online-Link für ${l.title} ist da – jetzt beitreten`);
          void notify("Vorlesung online verfügbar", `${l.title}: Beitreten-Button ist freigeschaltet`);
        }
      } finally {
        busy = false;
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 40_000);
    return () => window.clearInterval(id);
  }, [reload, showToast]);

  useBackgroundWatchers(lectures, settings, updateSetting, showToast);

  // (Re)plan the lecture alarm whenever the timetable or the alarm rules change.
  useEffect(() => {
    if (lectures.length === 0 && !settings.alarm_rules) return;
    const apply = () => api.alarm.apply().catch((e) => console.warn("Wecker konnte nicht geplant werden", e));
    void apply();
    // Dynamic alarm: re-check delays every 10 minutes while the app runs.
    if (!parseBvg(settings.bvg).dynamic) return;
    const id = window.setInterval(apply, 10 * 60_000);
    return () => window.clearInterval(id);
  }, [lectures, settings.alarm_rules, settings.bvg]);

  // Periodic sync while the app is open (+ background sync registration for installed PWAs).
  const intervalMin = Math.min(720, Math.max(5, Number(settings.sync_interval_min ?? 30) || 30));
  useEffect(() => {
    const id = window.setInterval(() => sync(), intervalMin * 60_000);
    registerPeriodicSync(intervalMin);
    return () => window.clearInterval(id);
  }, [intervalMin, sync]);

  // 24/7 device sync: settings, timetable and study plans follow other devices automatically.
  useAutoDeviceSync(
    useCallback(
      (applied) => {
        void reload();
        // Reading positions, drafts and timers follow silently.
        applied = applied.filter((a) => !a.key.startsWith("resume_"));
        if (!applied.length) return;
        showToast(`${applied.length} Änderung(en) von anderen Geräten übernommen`, settingEntries(applied, Math.floor(Date.now() / 1000)));
      },
      [reload, showToast],
    ),
  );

  const value = useMemo(
    () => ({ lectures, tasks, files, courses, settings, report, syncing, progress, toast, showToast, holdToast, dismissToast, reload, sync, updateSetting, replaceFile }),
    [lectures, tasks, files, courses, settings, report, syncing, progress, toast, showToast, holdToast, dismissToast, reload, sync, updateSetting, replaceFile],
  );

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): DataContextValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error("useData muss innerhalb von DataProvider verwendet werden");
  return ctx;
}
