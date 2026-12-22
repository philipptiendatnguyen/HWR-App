// "Continue where you left off": small synced states (one setting each, newest device wins).
import { PLATFORM } from "./platform";

const DEVICES: Record<string, string> = { windows: "Windows", macos: "Mac", linux: "Linux", ios: "iPhone/iPad", "ios-web": "iPhone/iPad", android: "Android", web: "Browser" };
export const THIS_DEVICE = DEVICES[PLATFORM] ?? "Gerät";

function read<T>(raw: string | null | undefined): T | null {
  try {
    const v = raw ? JSON.parse(raw) : null;
    return v && typeof v === "object" ? (v as T) : null;
  } catch {
    return null;
  }
}

/** Reading position per PDF: page, zoom (1 = page width), time (ms), device. */
export type PdfPositions = Record<string, [page: number, zoom: number, at: number, device: string]>;
export const parsePositions = (raw: string | null | undefined): PdfPositions => read<PdfPositions>(raw) ?? {};

export function withPosition(raw: string | null | undefined, fileId: string, page: number, zoom: number, now = Date.now()): string {
  const all = { ...parsePositions(raw), [fileId]: [page, Math.round(zoom * 100) / 100, now, THIS_DEVICE] as PdfPositions[string] };
  return JSON.stringify(Object.fromEntries(Object.entries(all).sort((a, b) => b[1][2] - a[1][2]).slice(0, 40)));
}

export interface ResumeCourse {
  id: number;
  at: number;
  device: string;
}
export const parseResumeCourse = (raw: string | null | undefined) => read<ResumeCourse>(raw);

export interface StudyTimer {
  planId: string | null;
  topicId: string | null;
  title: string;
  /** ms since epoch – the clock keeps running on every device. */
  startedAt: number;
  device: string;
}
export const parseTimer = (raw: string | null | undefined): StudyTimer | null => {
  const t = read<StudyTimer>(raw);
  return t && t.startedAt > 0 ? t : null;
};
/** Learned minutes; a timer nobody stopped counts at most 6 hours. */
export const timerMinutes = (t: StudyTimer, now = Date.now()) => Math.min(360, Math.max(0, Math.round((now - t.startedAt) / 60_000)));

export interface ResumeDraft {
  to?: string[];
  cc?: string[];
  subject?: string;
  html?: string;
  text?: string;
  msgref?: string;
  sendtype?: 0 | 1 | 2;
  at?: number;
  device?: string;
}
export const DRAFT_KEY = "hwr-mail-draft";
/** The newer of the local draft and the one from another device. */
export function latestDraft(remoteRaw: string | null | undefined): ResumeDraft | null {
  let localRaw: string | null = null;
  try {
    localRaw = localStorage.getItem(DRAFT_KEY);
  } catch {
    /* storage blocked */
  }
  const local = read<ResumeDraft>(localRaw);
  const remote = read<ResumeDraft>(remoteRaw);
  if (!local || !remote) return local ?? remote;
  return (remote.at ?? 0) > (local.at ?? 0) ? remote : local;
}
