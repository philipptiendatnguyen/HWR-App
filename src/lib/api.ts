// UI-facing facade over the shared core. Every call works identically in the browser/PWA,
// the Windows app and the iOS app – only the transport underneath differs.

import { parseBlocks } from "../core/timeBlocks";
import { trackJob } from "./jobs";
import { invoke } from "@tauri-apps/api/core";
import { checkLiveLink } from "../core/liveLinks";
import { assignments, bbbJoinUrl, bbbStatus, courseDetail, discussionPosts, forumDiscussions, newDiscussion, pageContent, participants, replyToPost, submissionStatus, submitAssignment, quizQuestions, conversations, conversationMessages, sendMessage, unreadMessages } from "../core/moodleCourse";
import { alarmIcs, applyAlarms, parseRules, planAlarms, shortcutUrl, type AlarmRules, type PlannedAlarm } from "../core/alarm";
import { authStatus, login, logout } from "../core/auth";
import { loadCredentials, loadSecret, saveSecret } from "../core/credentials";
import { allSettings, db, deleteSetting, getSetting, setSetting } from "../core/db";
import {
  describeDevice,
  exchange,
  isRegistered,
  listDevices,
  markChanged,
  register,
  renameThisDevice,
  revokeDevice,
  syncServer,
  syncEndpoint,
  forgetRegistration,
  syncHealth,
  type DeviceInfo,
} from "../core/deviceSync";
import { deleteWebFeed, feedUrl, publishFeed } from "../core/feed";
import { buildZip, ensureCached, openWithSystem, removeCached, saveBlob, saveEach, type SaveResult } from "../core/files";
import { generateIcs } from "../core/ics";
import { analyzeIcs, labelFromUrl, normalizeIcsUrl, type IcsAnalysis } from "../core/icsImport";
import { calendarTasks, normalizeCalendarUrl } from "../core/moodleCalendar";
import { IS_CAPACITOR, IS_TAURI } from "../core/platform";
import { oxCheck, oxFullMessage, oxPrepare, oxSend, oxSent, type OutgoingMail } from "../core/scrapers/oxMail";
import { resetOwnToken } from "../core/scrapers/moodle";
import { fetchIcsText } from "../core/scrapers/timetable";
import { lastReport, lectureViews, runSync, type SyncOptions } from "../core/sync";
import { session } from "../core/session";
import { transport } from "../core/transport";
import { aiPing, isValidAiKey } from "./ai";
import type { Course, Exam, FileItem, LectureView, MailItem, Settings, SyncReport, Task } from "../core/types";

/** Settings the UI may change. */
const EDITABLE = new Set([
  "sync_interval_min",
  "mail_source",
  "timetable_ics_url",
  "timetable_ics_data",
  "timetable_ics_name",
  "timetable_label",
  "timetable_filter",
  "moodle_calendar_url",
  "moodle_only_current",
  "notify_enabled",
  "theme",
  "web_feed_enabled",
  "setup_done",
  "alarm_rules",
  "sync_server",
  "sync_endpoint",
  "ai_mode",
  "ai_provider",
  "ai_model",
  "ai_base_url",
  "ai_auto",
  "mail_triage",
  "docs_mode",
  "doc_org",
  "doc_topics_ai",
  "study_plans",
  "manual_lectures",
  "dual_mode",
  "bvg",
  "sam_total_ects",
  "lecture_edits",
  "attendance",
  "attendance_quota",
  "lecture_notes",
  "focus_shortcut",
  "live_links",
  "quiz_bank",
  "pinned_partners",
  "sam_deadlines",
  "pdf_marks",
  "crunch_mode",
  "grade_target",
  "work_log",
  "work_target",
  "praxis_deadlines",
  "print_email",
  "printer_locations",
  "study_log",
  "mail_contacts",
  "mail_drafts",
  "silent_mode",
  "ai_local",
  "accent",
  "font_scale",
  "mensa_prefs",
  "digest",
  "resume_pdf",
  "resume_course",
  "resume_draft",
  "resume_timer",
  "time_blocks",
  "name_schemes",
  "submission_versions",
]);

/** Large values that the settings snapshot for the UI leaves out. */
const HIDDEN_FROM_UI = new Set(["timetable_ics_data"]);

export interface TimetableSource {
  /** Auto-synced URL, or null for an uploaded file. */
  url: string | null;
  /** File content when `url` is null. */
  data: string | null;
  fileName: string | null;
  label: string;
  filter: string[];
}

type Tail<T extends unknown[]> = T extends [unknown, ...infer R] ? R : never;

/** Download (or offline copy) that shows up in the status pill. */
const cachedJob = async (id: string) => trackJob("download", (await db.files.get(id))?.filename ?? "Datei", () => ensureCached(id));

export const api = {
  mode: (): "native" | "capacitor" | "web" => transport().kind,

  authStatus,
  login,
  logout,

  syncNow: (opts?: SyncOptions): Promise<SyncReport> => runSync(opts),
  lastReport,

  lectures: (): Promise<LectureView[]> => lectureViews(),
  mail: async (id: string): Promise<MailItem | null> => (await db.mails.get(id)) ?? null,
  /** Full original message (Webmail); other sources return the stored text. Times out after 20 s. */
  mailFull: async (mail: MailItem): Promise<{ html: string | null; text: string | null }> => {
    if (mail.source !== "ox") return { html: null, text: mail.body };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Webmail antwortet nicht – gespeicherter Text wird angezeigt")), 20_000);
    });
    try {
      return await Promise.race([oxFullMessage(mail.id), timeout]);
    } finally {
      clearTimeout(timer);
    }
  },
  /** Compose: prepared reply/forward, send or save as draft, sent folder. */
  mailPrepare: (id: string, kind: "reply" | "replyall" | "forward") => oxPrepare(id, kind),
  mailSend: (m: OutgoingMail, draft = false) => (m.files?.length ? trackJob("upload", `Mail-Anhang: ${m.files.map((f) => f.name).join(", ")}`, () => oxSend(m, draft)) : oxSend(m, draft)),
  mailSent: () => oxSent(),
  /** All cached mails (Webmail/IMAP and Moodle announcements). */
  mails: async (): Promise<MailItem[]> => db.mails.toArray(),
  tasks: async (): Promise<Task[]> => db.tasks.toArray(),
  courses: async (): Promise<Course[]> => db.courses.orderBy("id").toArray(),
  files: async (): Promise<FileItem[]> => {
    const files = await db.files.toArray();
    return files.sort((a, b) =>
      `${a.courseName}\u0000${a.section}\u0000${a.moduleName}\u0000${a.filename}`.localeCompare(`${b.courseName}\u0000${b.section}\u0000${b.moduleName}\u0000${b.filename}`, "de"),
    );
  },

  /** Caches the file offline and returns the updated record. */
  downloadFile: async (id: string): Promise<FileItem> => (await cachedJob(id)).file,
  removeOffline: removeCached,
  /** Object URL for previews (revoke when done). */
  fileObjectUrl: async (id: string): Promise<{ file: FileItem; url: string; blob: Blob }> => {
    const { file, blob } = await cachedJob(id);
    // Viewers (iOS especially) need the real MIME type; cached blobs may have none.
    const type = blob.type && blob.type !== "application/octet-stream" ? blob.type : file.mimetype || "application/octet-stream";
    const typed = blob.type === type ? blob : new Blob([blob], { type });
    return { file, url: URL.createObjectURL(typed), blob: typed };
  },
  openWithSystem,
  exportFile: async (id: string): Promise<SaveResult | null> => {
    const { file, blob } = await cachedJob(id);
    return saveBlob(blob, file.filename);
  },
  exportEach: saveEach,
  saveBlobFile: (blob: Blob, name: string): Promise<SaveResult | null> => saveBlob(blob, name),
  saveText: (text: string, name: string, type: string): Promise<SaveResult | null> => saveBlob(new Blob([text], { type }), name, "JSON"),
  exportZip: async (ids: string[], name: string, onProgress: (done: number, total: number) => void): Promise<{ result: SaveResult | null; failed: string[] }> => {
    const { blob, failed } = await buildZip(ids, onProgress);
    const result = await saveBlob(blob, name.toLowerCase().endsWith(".zip") ? name : `${name}.zip`, "ZIP-Archiv");
    return { result, failed };
  },

  exportCalendar: async (): Promise<SaveResult | null> => {
    const ics = generateIcs(await lectureViews(), parseBlocks(await getSetting("time_blocks")));
    return saveBlob(new Blob([ics], { type: "text/calendar" }), "HWR-Stundenplan.ics", "Kalender");
  },
  saveIcs: (ics: string, name: string): Promise<SaveResult | null> => saveBlob(new Blob([ics], { type: "text/calendar" }), name, "Kalender"),
  calendarFeedUrl: feedUrl,
  setWebFeed: async (enabled: boolean): Promise<string | null> => {
    if (enabled) {
      await setSetting("web_feed_enabled", "1");
      await publishFeed(generateIcs(await lectureViews(), parseBlocks(await getSetting("time_blocks"))));
    } else {
      await deleteSetting("web_feed_enabled");
      await deleteWebFeed();
    }
    return feedUrl();
  },

  settings: async (): Promise<Settings> => {
    const all = await allSettings();
    return Object.fromEntries(
      Object.entries(all).filter(([k]) => (EDITABLE.has(k) && !HIDDEN_FROM_UI.has(k)) || k === "last_sync" || k === "username" || k === "last_device_sync"),
    );
  },
  setSetting: async (key: string, rawValue: string): Promise<void> => {
    let value = rawValue.trim();
    if (!EDITABLE.has(key)) throw new Error(`Unbekannte Einstellung: ${key}`);
    if (key === "sync_interval_min") {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 5 || n > 720) throw new Error("Intervall muss zwischen 5 und 720 Minuten liegen.");
    }
    if (key === "mail_source" && !["auto", "ox", "imap", "off"].includes(value)) throw new Error("Ungültige Mail-Quelle.");
    if (value !== "" && key === "moodle_calendar_url") value = normalizeCalendarUrl(value);
    if (value !== "" && key === "timetable_ics_url") value = normalizeIcsUrl(value);
    if (value !== "" && key === "alarm_rules") value = JSON.stringify(parseRules(value));
    if (value !== "" && (key === "sync_server" || key === "sync_endpoint") && !/^https?:\/\/[^/\s]+/i.test(value)) throw new Error("Server-Adresse muss mit https:// beginnen.");
    if (key === "ai_mode" && !["off", "server", "key"].includes(value)) throw new Error("Ungültiger KI-Modus.");
    if (value !== "" && key === "ai_provider" && !["anthropic", "gemini", "openai", "custom"].includes(value)) throw new Error("Ungültiger KI-Anbieter.");
    if (value !== "" && key === "ai_base_url" && !/^https?:\/\/[^/\s]+/i.test(value)) throw new Error("API-Basis-URL muss mit http:// oder https:// beginnen.");
    if (key === "timetable_ics_data" && rawValue.length > 0) value = rawValue; // keep the file byte-exact
    if (value === "") await deleteSetting(key);
    else await setSetting(key, value);
    await markChanged(key);
  },

  /** Forces a full sync the next time the data provider loads. */
  markStale: async (): Promise<void> => {
    await setSetting("last_sync", "0");
  },

  // ---------------------------------------------------------------- timetable import

  /** Downloads and analyses an .ics URL (event count, period, course groups). */
  analyzeIcsUrl: async (raw: string): Promise<{ url: string; text: string; analysis: IcsAnalysis; label: string }> => {
    const url = normalizeIcsUrl(raw);
    const text = await fetchIcsText(url);
    const analysis = analyzeIcs(text);
    return { url, text, analysis, label: analysis.calendarName ?? labelFromUrl(url) };
  },
  analyzeIcsText: (text: string): IcsAnalysis => analyzeIcs(text),

  timetableSource: async (): Promise<TimetableSource | null> => {
    const [url, data, fileName, label, filter] = await Promise.all(
      ["timetable_ics_url", "timetable_ics_data", "timetable_ics_name", "timetable_label", "timetable_filter"].map(getSetting),
    );
    if (!url && !data) return null;
    return {
      url,
      data: url ? null : data,
      fileName,
      label: label ?? (url ? labelFromUrl(url) : (fileName ?? "Stundenplan")),
      filter: filter ? (JSON.parse(filter) as string[]) : [],
    };
  },

  /** Stores the timetable source (URL or file); the next sync imports it. */
  saveTimetableSource: async (src: TimetableSource): Promise<void> => {
    await api.setSetting("timetable_ics_url", src.url ?? "");
    await api.setSetting("timetable_ics_data", src.url ? "" : (src.data ?? ""));
    await api.setSetting("timetable_ics_name", src.url ? "" : (src.fileName ?? ""));
    await api.setSetting("timetable_label", src.label);
    await api.setSetting("timetable_filter", src.filter.length ? JSON.stringify(src.filter) : "");
    await setSetting("last_sync", "0");
  },

  // ---------------------------------------------------------------- mail diagnostics

  /** Tests Webmail (OX) and, if that fails, IMAP with the stored login. */
  checkMail: async (): Promise<string[]> => {
    const lines: string[] = [];
    try {
      lines.push(`✔ ${await oxCheck()}`);
      return lines;
    } catch (e) {
      lines.push(`✖ Webmail (Open-Xchange): ${errorMessage(e)}`);
    }
    try {
      const creds = await loadCredentials();
      if (!creds) throw new Error("nicht angemeldet");
      const mails = await transport().imapRecent(creds.username, creds.password, Math.floor(Date.now() / 1000) - 7 * 86_400, 5);
      lines.push(`✔ IMAP (mail.stud.hwr-berlin.de): verbunden, ${mails.length} Nachricht(en) der letzten 7 Tage gelesen`);
    } catch (e) {
      lines.push(`✖ IMAP: ${errorMessage(e)}`);
    }
    return lines;
  },

  // ---------------------------------------------------------------- devices

  devices: {
    server: syncEndpoint,
    health: syncHealth,
    isRegistered,
    describe: describeDevice,
    list: (): Promise<DeviceInfo[]> => listDevices(),
    rename: renameThisDevice,
    revoke: revokeDevice,
    syncNow: exchange,
    /** Disconnects only locally (e.g. old server gone) so another endpoint can be entered. */
    forgetLocal: forgetRegistration,
    /** Links this device with the account (uses the stored HWR login). */
    enable: async (server: string): Promise<void> => {
      const creds = await loadCredentials();
      if (!creds) throw new Error("Nicht angemeldet");
      await register(creds, server);
      await exchange();
    },
  },

  // ---------------------------------------------------------------- AI

  ai: {
    /** Whether the HWR App server offers Claude access. */
    serverStatus: async (): Promise<{ available: boolean; reason?: string }> => {
      const server = await syncServer();
      if (!server) return { available: false, reason: "Kein HWR-App-Server eingerichtet" };
      try {
        const res = await fetch(`${server}/api/ai/status`);
        return (await res.json()) as { available: boolean; reason?: string };
      } catch (e) {
        return { available: false, reason: `Server nicht erreichbar: ${errorMessage(e)}` };
      }
    },
    hasKey: async (): Promise<boolean> => (await loadSecret("aiKey")) != null || (await loadSecret("anthropicKey")) != null,
    /** Stores the user's own API key encrypted on this device (never synced). Empty = remove. */
    saveKey: async (key: string): Promise<void> => {
      const trimmed = key.trim();
      if (trimmed && !isValidAiKey(trimmed)) {
        throw new Error("Bitte einen gültigen API-Schlüssel ohne Leerzeichen eingeben (mind. 8 Zeichen).");
      }
      await saveSecret("aiKey", trimmed);
      await saveSecret("anthropicKey", "");
    },
    test: aiPing,
  },

  // ---------------------------------------------------------------- own Moodle token (optional)

  moodleToken: {
    has: async (): Promise<boolean> => (await loadSecret("moodleToken")) != null,
    /** Web-service token from Moodle › Profil › Sicherheitsschlüssel; encrypted on this device. Empty = remove. */
    save: async (token: string): Promise<void> => {
      if (token.trim() && !/^[0-9a-f]{32}$/i.test(token.trim())) throw new Error("Ein Moodle-Token besteht aus 32 Zeichen (0–9, a–f).");
      await saveSecret("moodleToken", token);
      session.wsToken = null;
      session.wsUnavailable = false;
      resetOwnToken();
    },
  },

  // ---------------------------------------------------------------- alarm

  alarm: {
    rules: async (): Promise<AlarmRules> => parseRules(await getSetting("alarm_rules")),
    save: async (rules: AlarmRules): Promise<void> => api.setSetting("alarm_rules", JSON.stringify(rules)),
    plan: async (rules?: AlarmRules): Promise<PlannedAlarm[]> =>
      planAlarms(await lectureViews(), rules ?? parseRules(await getSetting("alarm_rules")), Math.floor(Date.now() / 1000)),
    /** Schedules native alarms / in-app timers; returns a status text. */
    apply: async (): Promise<string> => applyAlarms(await lectureViews()),
    exportIcs: async (): Promise<SaveResult | null> => {
      const rules = parseRules(await getSetting("alarm_rules"));
      const ics = alarmIcs(await lectureViews(), rules, Math.floor(Date.now() / 1000));
      return saveBlob(new Blob([ics], { type: "text/calendar" }), "HWR-App-Wecker.ics", "Kalender");
    },
    shortcutUrl,
  },

  /** Checks a Moodle calendar URL and returns how many events it currently contains. */
  testCalendarUrl: async (raw: string): Promise<number> => {
    const url = normalizeCalendarUrl(raw);
    const res = await transport().request({ method: "GET", url });
    if (res.status >= 400 || !res.body.includes("BEGIN:VCALENDAR")) {
      throw new Error(`Moodle lehnt die URL ab: ${res.body.trim().slice(0, 80) || `HTTP ${res.status}`}`);
    }
    return calendarTasks(res.body).length;
  },

  /**
   * Link/text a friend can use to get the same course timetable. Contains only the public
   * course feed – never credentials or the personal Moodle calendar URL.
   */
  shareCourse: async (): Promise<{ text: string; url: string } | null> => {
    const ics = await getSetting("timetable_ics_url");
    if (!ics) return null;
    const label = (await getSetting("timetable_label")) ?? "Stundenplan";
    const origin = (globalThis as unknown as { location?: Location }).location?.origin ?? "";
    const url = !IS_TAURI && !IS_CAPACITOR && /^https?:/.test(origin) ? `${origin}/?kurs=${encodeURIComponent(ics)}&name=${encodeURIComponent(label)}` : ics;
    return { url, text: `Mein HWR-Stundenplan (${label}) in der HWR App: ${url}` };
  },
  exams: async (): Promise<Exam[]> => {
    const all = await db.exams.toArray();
    return all.sort((a, b) => (a.exam_date ?? "9999").localeCompare(b.exam_date ?? "9999") || a.module.localeCompare(b.module, "de"));
  },
  saveExam: async (exam: Exam): Promise<void> => {
    await db.exams.put(exam);
  },
  deleteExam: async (id: number): Promise<void> => {
    await db.exams.delete(id);
  },

  isNative: IS_TAURI || IS_CAPACITOR,
  autostart: {
    get: async (): Promise<boolean> => (IS_TAURI ? invoke<boolean>("autostart_get") : false),
    set: async (enabled: boolean): Promise<void> => {
      if (IS_TAURI) await invoke("autostart_set", { enabled });
    },
  },
  /** B1: manual "Link prüfen" on a card. */
  checkLiveLink: (l: LectureView) => checkLiveLink(l),
  moodle: {
    course: courseDetail,
    bbbStatus,
    bbbJoinUrl,
    pageContent,
    discussions: forumDiscussions,
    posts: discussionPosts,
    reply: replyToPost,
    newDiscussion,
    participants,
    assignments,
    submissionStatus,
    submit: (a: Parameters<typeof submitAssignment>[0] & { name?: string }, ...rest: Tail<Parameters<typeof submitAssignment>>) => trackJob("upload", `Abgabe: ${a.name ?? "Aufgabe"}`, () => submitAssignment(a, ...rest)),
    quizQuestions,
    conversations,
    messages: conversationMessages,
    send: sendMessage,
    unread: unreadMessages,
  },
};

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return JSON.stringify(e);
}
