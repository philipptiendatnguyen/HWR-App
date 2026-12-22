// Smart digest: background changes are collected and reported once in the morning and once in the evening.
import { db } from "./db";
import { notify } from "./notify";
import { CAPACITOR_PLATFORM } from "./platform";
import type { ChangeEntry } from "./types";
import { addDaysKey, berlinDateKey, berlinTs } from "./util";

export interface DigestConfig {
  on: boolean;
  /** "HH:MM", empty = no digest at that time of day. */
  morning: string;
  evening: string;
  /** Changes of lectures within the next 24 h are still reported at once. */
  urgent: boolean;
}

export function parseDigest(raw: string | null | undefined): DigestConfig {
  const time = (v: unknown, d: string) => (typeof v === "string" && /^(\d\d:\d\d)?$/.test(v) ? v : d);
  try {
    const v = raw ? (JSON.parse(raw) as Partial<DigestConfig>) : {};
    return { on: v.on === true, morning: time(v.morning, "07:00"), evening: time(v.evening, "18:00"), urgent: v.urgent !== false };
  } catch {
    return { on: false, morning: "07:00", evening: "18:00", urgent: true };
  }
}

/** Digest times (UTC seconds) from yesterday to tomorrow. */
function slots(cfg: DigestConfig, now: number): number[] {
  const today = berlinDateKey(now);
  return [-1, 0, 1]
    .flatMap((d) => [cfg.morning, cfg.evening].filter(Boolean).map((t) => berlinTs(addDaysKey(today, d), Number(t.slice(0, 2)), Number(t.slice(3))) ?? 0))
    .filter((t) => t > 0)
    .sort((a, b) => a - b);
}
export const lastSlot = (cfg: DigestConfig, now: number) => slots(cfg, now).filter((t) => t <= now).pop() ?? 0;
export const nextSlot = (cfg: DigestConfig, now: number) => slots(cfg, now).find((t) => t > now) ?? null;

export interface DigestState {
  queue: ChangeEntry[];
  /** Digest shown on the overview until it is marked as read. */
  last: { at: number; entries: ChangeEntry[] } | null;
}

export function parseDigestState(raw: string | null | undefined): DigestState {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<DigestState>) : {};
    return { queue: v.queue ?? [], last: v.last ?? null };
  } catch {
    return { queue: [], last: null };
  }
}

/** Entries that were waiting at the last digest time become the new digest. */
export function rollDigest(s: DigestState, cfg: DigestConfig, now: number): DigestState | null {
  const slot = lastSlot(cfg, now);
  if (!slot || !s.queue.some((e) => e.at <= slot)) return null;
  return { queue: [], last: { at: now, entries: [...s.queue, ...(s.last?.entries ?? [])].slice(0, 80) } };
}

export function digestText(entries: ChangeEntry[]): string {
  const n = new Map<string, number>();
  for (const e of entries) n.set(e.area, (n.get(e.area) ?? 0) + 1);
  return [...n].map(([area, count]) => `${count}× ${area}`).join(" · ");
}

const KEY = "digest_state";
export const DIGEST_EVENT = "hwr-app:digest";
const NATIVE_ID = 7950;

/** Read-modify-write in one transaction (page and service worker may both be running). */
async function change(fn: (s: DigestState) => DigestState | null): Promise<DigestState | null> {
  const next = await db.transaction("rw", db.settings, async () => {
    const s = fn(parseDigestState((await db.settings.get(KEY))?.value));
    if (s) await db.settings.put({ key: KEY, value: JSON.stringify(s) });
    return s;
  });
  if (next) (globalThis as { dispatchEvent?: (e: Event) => boolean }).dispatchEvent?.(new Event(DIGEST_EVENT));
  return next;
}

export const readDigest = async (): Promise<DigestState> => parseDigestState((await db.settings.get(KEY))?.value);
export const markDigestRead = () => change((s) => ({ ...s, last: null }));
/** Shows the collected changes now instead of waiting for the next digest time. */
export const flushDigest = () => change((s) => ({ queue: [], last: { at: Math.floor(Date.now() / 1000), entries: [...s.queue, ...(s.last?.entries ?? [])].slice(0, 80) } }));

/** Android/iOS: the notification for the next digest is planned ahead, so it also fires with the app closed. */
async function planNative(cfg: DigestConfig, queue: ChangeEntry[], now: number): Promise<void> {
  const { LocalNotifications } = await import("@capacitor/local-notifications");
  await LocalNotifications.cancel({ notifications: [{ id: NATIVE_ID }] });
  const at = nextSlot(cfg, now);
  if (!cfg.on || !queue.length || !at || (await LocalNotifications.checkPermissions()).display !== "granted") return;
  await LocalNotifications.schedule({ notifications: [{ id: NATIVE_ID, title: `HWR-Digest: ${queue.length} Neuigkeit(en)`, body: digestText(queue), schedule: { at: new Date(at * 1000), allowWhileIdle: true }, autoCancel: true }] });
}

export async function queueDigest(cfg: DigestConfig, entries: ChangeEntry[], now: number, silent = false): Promise<void> {
  if (!entries.length) return;
  const s = await change((p) => ({ ...p, queue: [...p.queue, ...entries].slice(-200) }));
  if (CAPACITOR_PLATFORM && s && !silent) await planNative(cfg, s.queue, now).catch(() => undefined);
}

/** Called after every sync and once a minute while the app runs. */
export async function deliverDigest(cfg: DigestConfig, now: number, silent = false): Promise<boolean> {
  if (!cfg.on) return false;
  let fresh: ChangeEntry[] = [];
  const s = await change((p) => {
    fresh = p.queue;
    return rollDigest(p, cfg, now);
  });
  if (!s) return false;
  if (!silent && !CAPACITOR_PLATFORM) await notify(`HWR-Digest: ${fresh.length} Neuigkeit(en)`, digestText(fresh));
  return true;
}
