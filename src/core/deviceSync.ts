// Account-bound multi-device sync (timetable source, alarm rules, settings) via the HWR App server
// (proxy/server.js, /api/sync/*). A device registers with the HWR login (checked by the server,
// password not stored there) and then uses its own revocable token.

import { db, deleteSetting, getSetting, setSetting } from "./db";
import { CAPACITOR_PLATFORM, IS_CAPACITOR, IS_TAURI, nativePlatform } from "./platform";
import { PROXY_BASE } from "./transport/web";
import type { Credentials } from "./types";

/** Settings that follow the account to every device. */
export const SYNC_KEYS = [
  "timetable_ics_url",
  "timetable_ics_data",
  "timetable_ics_name",
  "timetable_label",
  "timetable_filter",
  "moodle_calendar_url",
  "alarm_rules",
  "sync_interval_min",
  "mail_source",
  "moodle_only_current",
  "notify_enabled",
  "theme",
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
  "sam_enabled",
  "sam_lang",
  "sam_username",
  "manual_lectures",
  "dual_mode",
  "bvg",
  "sam_total_ects",
  "lecture_edits",
  "attendance",
  "attendance_quota",
  "lecture_notes",
  "focus_shortcut",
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
] as const;
const SYNC_KEY_SET = new Set<string>(SYNC_KEYS);

export interface DeviceInfo {
  id: string;
  name: string;
  os: string;
  createdAt: number;
  lastSeen: number;
  lastSync: number | null;
  current: boolean;
}

export class DeviceRevokedError extends Error {
  constructor(message = "Dieses Gerät wurde aus deinem Konto entfernt.") {
    super(message);
    this.name = "DeviceRevokedError";
  }
}

// ------------------------------------------------------------------ local bookkeeping

type Meta = Record<string, number>;

async function meta(): Promise<Meta> {
  const raw = await getSetting("sync_meta");
  try {
    return raw ? (JSON.parse(raw) as Meta) : {};
  } catch {
    return {};
  }
}

/** Records a local change of a synced setting (called by the settings API). */
export async function markChanged(key: string): Promise<void> {
  if (!SYNC_KEY_SET.has(key)) return;
  const m = await meta();
  m[key] = Date.now();
  await setSetting("sync_meta", JSON.stringify(m));
  (globalThis as { dispatchEvent?: (e: Event) => boolean }).dispatchEvent?.(new Event(SYNC_DIRTY_EVENT));
}

async function secret(id: string): Promise<string | null> {
  const row = await db.secrets.get(id);
  return row && typeof row.value === "string" ? row.value : null;
}

/** Server base URL: explicit setting, else build-time relay URL, else (web) the page's own origin. */
export async function syncServer(): Promise<string | null> {
  const s = (await getSetting("sync_server"))?.trim();
  if (s) return s.replace(/\/$/, "");
  if (PROXY_BASE) return PROXY_BASE;
  if (!IS_TAURI && !IS_CAPACITOR) {
    const origin = (globalThis as unknown as { location?: { origin: string } }).location?.origin;
    if (origin && /^https?:/.test(origin)) return origin;
  }
  return null;
}

/** Permanent sync endpoint (Cloudflare Worker): own setting, else build-time VITE_SYNC_URL, else the HWR App server. */
export const SYNC_URL: string = ((import.meta.env.VITE_SYNC_URL as string | undefined) ?? "").replace(/\/$/, "");
export async function syncEndpoint(): Promise<string | null> {
  const s = (await getSetting("sync_endpoint"))?.trim();
  if (s) return s.replace(/\/$/, "");
  return SYNC_URL || (await syncServer());
}

/** Reachability of the sync endpoint (for the live status). */
export async function syncHealth(): Promise<boolean> {
  const base = await syncEndpoint();
  if (!base) return false;
  try {
    const res = await fetch(`${base}/api/sync/health`, { cache: "no-store" });
    return res.ok || res.status === 404; // older self-hosted servers have no health route
  } catch {
    return false;
  }
}

/** Fired when a synced setting changed locally (the UI debounces an exchange). */
export const SYNC_DIRTY_EVENT = "hwr-app:sync-dirty";

export async function isRegistered(): Promise<boolean> {
  return (await secret("syncToken")) != null;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const server = await syncEndpoint();
  const token = await secret("syncToken");
  if (!server || !token) throw new Error("Geräte-Sync ist nicht eingerichtet");
  let res: Response;
  try {
    res = await fetch(`${server}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new Error(`Sync-Server nicht erreichbar: ${e instanceof Error ? e.message : String(e)}`);
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; revoked?: boolean };
  if (res.status === 401 && json.revoked) {
    await forgetRegistration();
    throw new DeviceRevokedError();
  }
  if (!res.ok) throw new Error(json.error ?? `Sync-Server: HTTP ${res.status}`);
  return json as T;
}

// ------------------------------------------------------------------ device identity

/** "Chrome · Windows", "iPhone 15 · iOS 18.2", "Pixel 8 · Android 15", "HWR App · Windows" … */
export async function describeDevice(): Promise<{ name: string; os: string }> {
  if (IS_CAPACITOR) {
    try {
      const { Device } = await import("@capacitor/device");
      const info = await Device.getInfo();
      const os = `${CAPACITOR_PLATFORM === "ios" ? "iOS" : "Android"} ${info.osVersion}`;
      return { name: info.name || info.model || "Smartphone", os };
    } catch {
      return { name: "Smartphone", os: CAPACITOR_PLATFORM ?? "mobil" };
    }
  }
  if (IS_TAURI) {
    const p = await nativePlatform();
    let host = "";
    try {
      const os = await import("@tauri-apps/plugin-os");
      host = (await os.hostname()) ?? "";
    } catch {
      /* optional */
    }
    return { name: host || "HWR App Desktop", os: p === "windows" ? "Windows (App)" : `${p ?? "Desktop"} (App)` };
  }
  const ua = (globalThis.navigator?.userAgent ?? "").toString();
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "Web";
  return { name: `${browser} auf ${os}`, os: `${os} (Web)` };
}

// ------------------------------------------------------------------ registration

export async function register(creds: Credentials, server?: string): Promise<void> {
  if (server !== undefined) {
    if (server.trim()) await setSetting("sync_endpoint", server.trim().replace(/\/$/, ""));
    else await deleteSetting("sync_endpoint");
  }
  const base = await syncEndpoint();
  if (!base) throw new Error("Bitte die Adresse deines HWR-App-Servers angeben.");
  const { name, os } = await describeDevice();
  let res: Response;
  try {
    res = await fetch(`${base}/api/sync/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: creds.username, password: creds.password, name, os }),
    });
  } catch (e) {
    throw new Error(`Sync-Server nicht erreichbar: ${e instanceof Error ? e.message : String(e)}`);
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; token?: string; deviceId?: string };
  if (!res.ok || !json.token || !json.deviceId) throw new Error(json.error ?? `Registrierung fehlgeschlagen (HTTP ${res.status})`);
  await db.secrets.put({ id: "syncToken", value: json.token });
  await db.secrets.put({ id: "syncDeviceId", value: json.deviceId });
  // Everything local counts as "changed" once, so the first exchange uploads it (newer wins on the server).
  await setSetting("sync_rev", "0");
  await setSetting("sync_pushed_ts", "0");
  const m = await meta();
  for (const k of SYNC_KEYS) m[k] ??= 1;
  await setSetting("sync_meta", JSON.stringify(m));
}

export async function forgetRegistration(): Promise<void> {
  await db.secrets.delete("syncToken");
  await db.secrets.delete("syncDeviceId");
  await deleteSetting("sync_rev");
  await deleteSetting("sync_pushed_ts");
  await deleteSetting("last_device_sync");
}

// ------------------------------------------------------------------ exchange

export interface AppliedSetting {
  key: string;
  before: string | null;
  after: string | null;
}

/** Pushes local changes and applies newer remote ones. Returns what changed locally. */
export async function exchange(): Promise<AppliedSetting[]> {
  if (!(await isRegistered())) return [];
  const m = await meta();
  const pushedTs = Number((await getSetting("sync_pushed_ts")) ?? 0);
  const startedAt = Date.now();
  const changes: Record<string, { v: string | null; ts: number }> = {};
  for (const key of SYNC_KEYS) {
    const ts = m[key] ?? 0;
    if (ts > pushedTs) changes[key] = { v: await getSetting(key), ts };
  }
  const since = Number((await getSetting("sync_rev")) ?? 0);
  const res = await call<{ rev: number; changes: Record<string, { v: string | null; ts: number }> }>("POST", "/api/sync/exchange", { since, changes });

  const applied: AppliedSetting[] = [];
  for (const [key, entry] of Object.entries(res.changes)) {
    if (!SYNC_KEY_SET.has(key)) continue;
    if ((m[key] ?? 0) >= entry.ts) continue;
    const before = await getSetting(key);
    if (entry.v == null) await deleteSetting(key);
    else await setSetting(key, entry.v);
    m[key] = entry.ts;
    applied.push({ key, before, after: entry.v });
  }
  await setSetting("sync_meta", JSON.stringify(m));
  await setSetting("sync_rev", String(res.rev));
  await setSetting("sync_pushed_ts", String(startedAt));
  await setSetting("last_device_sync", String(Math.floor(Date.now() / 1000)));
  return applied;
}

export const listDevices = () => call<DeviceInfo[]>("GET", "/api/sync/devices");
export const renameThisDevice = (name: string) => call<DeviceInfo>("PATCH", "/api/sync/devices/self", { name });
export async function revokeDevice(id: string): Promise<void> {
  const self = await secret("syncDeviceId");
  await call("DELETE", `/api/sync/devices/${id}`);
  if (id === self) await forgetRegistration();
}
