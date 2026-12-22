// HWR campus/room heuristics, travel warnings between campuses, free gaps and attendance stats.

import type { Course, LectureView } from "./types";
import { tokens, withAliases } from "./overrides";
import { collapse } from "./util";

export type CampusId = "lichtenberg" | "schoeneberg";

export const CAMPUSES: Record<CampusId, { name: string; address: string; stopId: string }> = {
  lichtenberg: { name: "Campus Lichtenberg", address: "Alt-Friedrichsfelde 60, 10315 Berlin", stopId: "900161512" },
  schoeneberg: { name: "Campus Schöneberg", address: "Badensche Straße 52, 10825 Berlin", stopId: "900055102" },
};

export interface RoomInfo {
  room: string;
  campus: CampusId | null;
  house: string | null;
  floor: string | null;
}

const LICHTENBERG_RE = /lichtenberg|friedrichsfelde|\bcl\b/i;
const SCHOENEBERG_RE = /sch[öo]neberg|badensche|\bcs\b/i;

/** "6B.2.01" → Lichtenberg, Haus 6B, 2. OG; "B 5.01" → Schöneberg, Haus B, 5. OG (heuristic). */
export function roomInfo(raw: string): RoomInfo {
  const room = collapse(raw.replace(/^raum\s*/i, ""));
  let campus: CampusId | null = LICHTENBERG_RE.test(room) ? "lichtenberg" : SCHOENEBERG_RE.test(room) ? "schoeneberg" : null;
  let house: string | null = null;
  let floor: string | null = null;
  let m = /\b(\d{1,2}[A-Z]?)\.(\d)\.(\d{1,3})\b/.exec(room) ?? /\b(\d{1,2}[A-Z]?)\.(\d)(\d{2,3})[a-z]?\b/.exec(room);
  if (m) {
    house = m[1];
    floor = m[2];
    campus ??= "lichtenberg";
  } else if ((m = /\b(?:Haus\s*)?([A-F])\s?(\d)\.(\d{1,3})\b/.exec(room))) {
    house = m[1];
    floor = m[2];
    campus ??= "schoeneberg";
  }
  return { room, campus, house, floor: floor == null ? null : floor === "0" ? "Erdgeschoss" : `${floor}. Etage` };
}

export function mapsLinks(campus: CampusId): { apple: string; google: string } {
  const q = encodeURIComponent(`HWR Berlin ${CAMPUSES[campus].address}`);
  return { apple: `https://maps.apple.com/?q=${q}`, google: `https://www.google.com/maps/search/?api=1&query=${q}` };
}

const active = (l: LectureView) => !l.effectiveCancelled;

/** Consecutive lectures of a day at different campuses (for the travel warning). */
export function campusChanges(day: LectureView[]): Array<{ from: LectureView; to: LectureView; a: CampusId; b: CampusId; gapMin: number }> {
  const list = day.filter((l) => active(l) && !l.effectiveOnline).sort((x, y) => x.startTs - y.startTs);
  const out = [];
  for (let i = 1; i < list.length; i++) {
    const a = roomInfo(list[i - 1].effectiveRoom || list[i - 1].room).campus;
    const b = roomInfo(list[i].effectiveRoom || list[i].room).campus;
    if (a && b && a !== b) out.push({ from: list[i - 1], to: list[i], a, b, gapMin: Math.round((list[i].startTs - list[i - 1].endTs) / 60) });
  }
  return out;
}

/** Gaps of at least `minMin` minutes between lectures of a day. */
export function freeGaps(day: LectureView[], minMin = 90): Array<{ from: number; to: number }> {
  const list = day.filter(active).sort((x, y) => x.startTs - y.startTs);
  const out = [];
  let end = list[0]?.endTs ?? 0;
  for (const l of list.slice(1)) {
    if (l.startTs - end >= minMin * 60) out.push({ from: end, to: l.startTs });
    end = Math.max(end, l.endTs);
  }
  return out;
}

/** Moodle course of a timetable module (token overlap, incl. aliases). */
export function courseFor(title: string, courses: Course[]): Course | null {
  const tk = tokens(title);
  if (!tk.length) return null;
  let best: { s: number; c: Course } | null = null;
  for (const c of courses) {
    const hay = withAliases(`${c.fullname} ${c.shortname}`.toLowerCase());
    const s = tk.filter((t) => hay.includes(t)).length / tk.length;
    if (s >= 0.5 && (!best || s > best.s)) best = { s, c };
  }
  return best?.c ?? null;
}

export type Presence = "p" | "e" | "a";

export interface AttendanceStats {
  total: number;
  present: number;
  excused: number;
  absent: number;
  /** Share of recorded lectures attended (null without records). */
  rate: number | null;
  allowed: number;
  remaining: number;
}

/** Attendance of one module; only "Gefehlt" uses up the absence buffer. */
export function attendanceStats(lectures: LectureView[], title: string, att: Record<string, Presence>, quota: number): AttendanceStats {
  const mine = lectures.filter((l) => l.title === title && active(l));
  const marks = mine.map((l) => att[l.uid]).filter(Boolean);
  const present = marks.filter((m) => m === "p").length;
  const excused = marks.filter((m) => m === "e").length;
  const absent = marks.filter((m) => m === "a").length;
  const allowed = Math.floor((mine.length * (100 - Math.min(100, Math.max(0, quota)))) / 100 + 1e-9);
  return { total: mine.length, present, excused, absent, rate: marks.length ? (present + excused) / marks.length : null, allowed, remaining: allowed - absent };
}
