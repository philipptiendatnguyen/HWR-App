// Study blocks placed in free time of the timetable. They live outside the timetable feed, so a sync never moves or removes them.
import type { LectureView } from "./types";
import { berlinTs } from "./util";

export interface TimeBlock {
  id: string;
  planId: string | null;
  topicId: string | null;
  title: string;
  /** Name of the study plan. */
  plan: string;
  startTs: number;
  endTs: number;
  /** Protected like `overrideLock` of edited lectures: only the user changes it. */
  lock: true;
}

export function parseBlocks(raw: string | null | undefined): TimeBlock[] {
  try {
    const v = raw ? (JSON.parse(raw) as TimeBlock[]) : [];
    return Array.isArray(v) ? v.filter((b) => b && b.endTs > b.startTs).sort((a, b) => a.startTs - b.startTs) : [];
  } catch {
    return [];
  }
}

export interface Slot {
  from: number;
  to: number;
}
export const MIN_BLOCK = 30 * 60;
const STEP = 15 * 60;

/** Free time of a day (8–20 h) between lectures and existing blocks. */
export function freeSlots(dayKey: string, lectures: LectureView[], blocks: TimeBlock[], now = 0, skipId?: string): Slot[] {
  const open = berlinTs(dayKey, 8, 0);
  const close = berlinTs(dayKey, 20, 0);
  if (open == null || close == null) return [];
  const busy = [...lectures.filter((l) => !l.effectiveCancelled), ...blocks.filter((b) => b.id !== skipId)].filter((x) => x.endTs > open && x.startTs < close).sort((a, b) => a.startTs - b.startTs);
  const out: Slot[] = [];
  let t = Math.max(open, Math.ceil(now / STEP) * STEP);
  for (const b of busy) {
    if (b.startTs - t >= MIN_BLOCK) out.push({ from: t, to: b.startTs });
    t = Math.max(t, b.endTs);
  }
  if (close - t >= MIN_BLOCK) out.push({ from: t, to: close });
  return out;
}

/** Fits a session near `ts` into the free time: snapped to 15 minutes, shortened to the slot; null = no room there. */
export function fitBlock(slots: Slot[], ts: number, seconds: number): Slot | null {
  const slot = slots.find((s) => ts >= s.from && ts < s.to);
  if (!slot) return null;
  const len = Math.min(Math.max(MIN_BLOCK, seconds), slot.to - slot.from);
  const from = Math.min(Math.max(slot.from, Math.floor(ts / STEP) * STEP), slot.to - len);
  return { from, to: from + len };
}

/** Lecture that now overlaps a block (e.g. moved there later). */
export const conflictOf = (b: TimeBlock, lectures: LectureView[]) => lectures.find((l) => !l.effectiveCancelled && l.startTs < b.endTs && l.endTs > b.startTs) ?? null;

/** First free piece of at least 30 minutes inside [from, to). */
export function firstFit(slots: Slot[], from: number, to: number, seconds: number): Slot | null {
  for (const s of slots) {
    const a = Math.max(s.from, from);
    const b = Math.min(s.to, to);
    if (b - a >= MIN_BLOCK) return { from: a, to: Math.min(b, a + Math.max(MIN_BLOCK, seconds)) };
  }
  return null;
}
