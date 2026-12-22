// RFC 5545 reader/writer for timetable feeds: line unfolding, TZID / UTC / all-day values,
// DURATION, RRULE (DAILY, WEEKLY+BYDAY, MONTHLY), EXDATE, RECURRENCE-ID, STATUS:CANCELLED.

import type { TimeBlock } from "./timeBlocks";
import type { LectureView } from "./types";
import { BERLIN, validTimeZone, zonedParts, zonedToUtc } from "./util";

export interface IcsEvent {
  uid: string;
  summary: string;
  location: string;
  description: string;
  url: string | null;
  start: number;
  end: number;
  cancelled: boolean;
  /** CATEGORIES (comma-separated in the file), used for the course filter. */
  categories: string[];
}

type DtValue = { tzid: string | null; value: string };

interface RawEvent {
  uid: string;
  summary: string;
  location: string;
  description: string;
  url: string | null;
  dtstart: DtValue | null;
  dtend: DtValue | null;
  duration: string | null;
  rrule: string | null;
  exdates: DtValue[];
  categories: string[];
  recurrenceId: DtValue | null;
  status: string;
}

const MAX_INSTANCES = 600;

/** "Naive" seconds: wall-clock time encoded as if it were UTC (for date arithmetic). */
type Naive = number;

const naiveOf = (y: number, m: number, d: number, h = 0, mi = 0, s = 0): Naive => Date.UTC(y, m - 1, d, h, mi, s) / 1000;

function naiveParts(n: Naive) {
  const t = new Date(n * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), s: t.getUTCSeconds() };
}

const naiveToTs = (n: Naive, tz: string) => zonedToUtc(naiveParts(n), tz);

function unfold(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

function unescapeIcsText(v: string): string {
  return v.replace(/\\([nN,;\\])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

function splitProperty(line: string): { name: string; params: Record<string, string>; value: string } | null {
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuotes = !inQuotes;
    else if (c === ":" && !inQuotes) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const [name, ...rawParams] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).trim().toUpperCase()] = p.slice(eq + 1).trim().replace(/^"|"$/g, "");
  }
  return { name: name.trim().toUpperCase(), params, value: line.slice(colon + 1) };
}

interface ParsedDt {
  ts: number;
  naive: Naive;
  tz: string;
  allDay: boolean;
}

function parseDt(dt: DtValue): ParsedDt | null {
  const v = dt.value.trim();
  let m = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (m) {
    const naive = naiveOf(+m[1], +m[2], +m[3]);
    return { ts: naiveToTs(naive, BERLIN), naive, tz: BERLIN, allDay: true };
  }
  m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(v);
  if (!m) return null;
  const parts = { y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: m[6] ? +m[6] : 0 };
  if (m[7]) {
    const ts = Date.UTC(parts.y, parts.m - 1, parts.d, parts.h, parts.mi, parts.s) / 1000;
    const local = zonedParts(ts, BERLIN);
    return { ts, naive: naiveOf(local.y, local.m, local.d, local.h, local.mi, local.s), tz: BERLIN, allDay: false };
  }
  const tz = validTimeZone(dt.tzid);
  const naive = naiveOf(parts.y, parts.m, parts.d, parts.h, parts.mi, parts.s);
  return { ts: zonedToUtc(parts, tz), naive, tz, allDay: false };
}

/** ISO 8601 durations as used in iCalendar: PT1H30M, P1D, -PT15M, P1W. */
export function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const [w, d, h, mi, s] = [m[2], m[3], m[4], m[5], m[6]].map((x) => (x ? Number(x) : 0));
  return sign * (w * 604_800 + d * 86_400 + h * 3_600 + mi * 60 + s);
}

const WEEKDAY_CODES: Record<string, number> = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };

function weekdayOfNaive(n: Naive): number {
  return (new Date(n * 1000).getUTCDay() + 6) % 7;
}

function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function expandRrule(start: Naive, tz: string, rule: string): number[] {
  const parts: Record<string, string> = {};
  for (const p of rule.split(";")) {
    const eq = p.indexOf("=");
    if (eq > 0) parts[p.slice(0, eq).trim().toUpperCase()] = p.slice(eq + 1).trim();
  }
  const freq = parts.FREQ ?? "";
  const interval = Math.max(1, Number(parts.INTERVAL) || 1);
  const count = parts.COUNT ? Number(parts.COUNT) : null;
  let until: number | null = null;
  if (parts.UNTIL) {
    const u = parseDt({ tzid: BERLIN, value: parts.UNTIL });
    if (u) until = u.allDay ? u.ts + 86_399 : u.ts;
  }
  const limit = Math.min(count ?? MAX_INSTANCES, MAX_INSTANCES);
  const horizon = start + 730 * 86_400;
  const out: number[] = [];

  const emit = (n: Naive): boolean => {
    if (out.length >= limit || n > horizon) return false;
    const ts = naiveToTs(n, tz);
    if (until != null && ts > until) return false;
    out.push(ts);
    return true;
  };

  if (freq === "DAILY") {
    for (let n = start; emit(n); n += interval * 86_400);
  } else if (freq === "WEEKLY") {
    let days = (parts.BYDAY ?? "")
      .split(",")
      .map((c) => WEEKDAY_CODES[c.replace(/^[+-]?\d*/, "").toUpperCase()])
      .filter((d): d is number => d !== undefined);
    if (days.length === 0) days = [weekdayOfNaive(start)];
    days = [...new Set(days)].sort((a, b) => a - b);
    const timeOfDay = start % 86_400;
    const weekStart = start - timeOfDay - weekdayOfNaive(start) * 86_400;
    outer: for (let week = 0; week <= 520; week++) {
      for (const wd of days) {
        const n = weekStart + (week * 7 * interval + wd) * 86_400 + timeOfDay;
        if (n < start) continue;
        if (!emit(n)) break outer;
      }
    }
  } else if (freq === "MONTHLY") {
    const p = naiveParts(start);
    for (let step = 0; step <= 240; step++) {
      const total = p.m - 1 + step * interval;
      const y = p.y + Math.floor(total / 12);
      const m = (total % 12) + 1;
      const n = naiveOf(y, m, Math.min(p.d, daysInMonth(y, m)), p.h, p.mi, p.s);
      if (!emit(n)) break;
    }
  } else {
    emit(start);
  }
  return out;
}

/** Splits a list value at commas that are not escaped ("\\,"); no regex lookbehind (older iOS Safari). */
function splitUnescapedCommas(value: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "\\" && i + 1 < value.length) {
      cur += ch + value[++i];
      continue;
    }
    if (ch === ",") {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

export function parseIcs(text: string): IcsEvent[] {
  if (!text.includes("BEGIN:VCALENDAR")) throw new Error("Antwort enthält keine iCalendar-Daten");
  const raws: RawEvent[] = [];
  let cur: RawEvent | null = null;
  let nested = 0;

  for (const rawLine of unfold(text).split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (!line) continue;
    const prop = splitProperty(line);
    if (!prop) continue;
    const { name, params, value } = prop;
    if (name === "BEGIN" && value.toUpperCase() === "VEVENT") {
      cur = { uid: "", summary: "", location: "", description: "", url: null, dtstart: null, dtend: null, duration: null, rrule: null, exdates: [], recurrenceId: null, status: "", categories: [] };
      nested = 0;
      continue;
    }
    if (name === "END" && value.toUpperCase() === "VEVENT") {
      if (cur) raws.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;
    if (name === "BEGIN") {
      nested++;
      continue;
    }
    if (name === "END" && nested > 0) {
      nested--;
      continue;
    }
    if (nested > 0) continue;
    const tzid = params.TZID ?? null;
    switch (name) {
      case "UID":
        cur.uid = value.trim();
        break;
      case "SUMMARY":
        cur.summary = unescapeIcsText(value).trim();
        break;
      case "LOCATION":
        cur.location = unescapeIcsText(value).trim();
        break;
      case "DESCRIPTION":
        cur.description = unescapeIcsText(value).trim();
        break;
      case "URL":
        cur.url = value.trim() || null;
        break;
      case "DTSTART":
        cur.dtstart = { tzid, value };
        break;
      case "DTEND":
        cur.dtend = { tzid, value };
        break;
      case "DURATION":
        cur.duration = value;
        break;
      case "RRULE":
        cur.rrule = value;
        break;
      case "EXDATE":
        for (const v of value.split(",")) cur.exdates.push({ tzid, value: v });
        break;
      case "RECURRENCE-ID":
        cur.recurrenceId = { tzid, value };
        break;
      case "STATUS":
        cur.status = value.trim().toUpperCase();
        break;
      case "CATEGORIES":
        for (const c of splitUnescapedCommas(value)) {
          const t = unescapeIcsText(c).trim();
          if (t) cur.categories.push(t);
        }
        break;
    }
  }

  const overridden = new Set<string>();
  for (const r of raws) {
    if (r.recurrenceId) {
      const p = parseDt(r.recurrenceId);
      if (p) overridden.add(`${r.uid}|${p.ts}`);
    }
  }

  const events: IcsEvent[] = [];
  for (const r of raws) {
    if (!r.dtstart) continue;
    const start = parseDt(r.dtstart);
    if (!start) continue;
    let duration: number | null = null;
    if (r.dtend) {
      const e = parseDt(r.dtend);
      duration = e ? e.ts - start.ts : null;
    } else if (r.duration) {
      duration = parseDuration(r.duration);
    }
    if (duration == null || duration < 0) duration = start.allDay ? 86_400 : 5_400;

    const exdates = new Set(r.exdates.map(parseDt).filter((p): p is ParsedDt => !!p).map((p) => p.ts));
    const isSeries = !!r.rrule && !r.recurrenceId;
    const starts = isSeries ? expandRrule(start.naive, start.tz, r.rrule!) : [start.ts];

    for (const s of starts) {
      if (exdates.has(s)) continue;
      if (isSeries && overridden.has(`${r.uid}|${s}`)) continue;
      events.push({
        uid: r.uid || `${r.summary}-${s}`,
        summary: r.summary,
        location: r.location,
        description: r.description,
        url: r.url,
        start: s,
        end: s + duration,
        cancelled: r.status === "CANCELLED",
        categories: r.categories,
      });
    }
  }
  return events.sort((a, b) => a.start - b.start);
}

// ------------------------------------------------------------------ writer

export function escapeIcsText(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

const encoder = new TextEncoder();

/** Folds a content line at 75 octets without splitting UTF-8 characters. */
export function foldLine(line: string): string {
  let out = "";
  let count = 0;
  for (const ch of line) {
    const len = encoder.encode(ch).length;
    if (count + len > 75) {
      out += "\r\n ";
      count = 1;
    }
    out += ch;
    count += len;
  }
  return `${out}\r\n`;
}

function fmtUtc(ts: number): string {
  return new Date(ts * 1000).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

const sourceLabel = (s: string) => (s === "moodle" ? "Moodle" : "E-Mail");

/** Calendar that reflects the email-adjusted status of every lecture. */
export function generateIcs(views: LectureView[], blocks: TimeBlock[] = []): string {
  let out = "";
  for (const l of [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//HWR App//HWR Berlin FB2//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:HWR Stundenplan",
    "X-WR-TIMEZONE:Europe/Berlin",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ]) {
    out += foldLine(l);
  }
  const stamp = fmtUtc(Math.floor(Date.now() / 1000));
  for (const v of views) {
    const prefix = v.effectiveCancelled ? "[ENTFÄLLT] " : v.moved ? "[VERSCHOBEN] " : v.effectiveOnline ? "[Online] " : "";
    const location =
      v.meetingLink && v.effectiveOnline
        ? `Online: ${v.meetingLink}`
        : v.effectiveOnline && !v.effectiveRoom
          ? "Online"
          : v.effectiveRoom;
    const description: string[] = [];
    if (v.lecturer) description.push(`Dozent/in: ${v.lecturer}`);
    if (v.overrideInfo) {
      const o = v.overrideInfo;
      description.push(`${o.label} – laut ${sourceLabel(o.source)}: „${o.subject}“ (${o.sender})`);
      if (o.snippet) description.push(o.snippet);
    }
    if (v.meetingLink) description.push(`Meeting: ${v.meetingLink}`);
    if (v.info) description.push(v.info);

    out += foldLine("BEGIN:VEVENT");
    out += foldLine(`UID:${v.uid}@unimanager`);
    out += foldLine(`DTSTAMP:${stamp}`);
    out += foldLine(`DTSTART:${fmtUtc(v.startTs)}`);
    out += foldLine(`DTEND:${fmtUtc(v.endTs)}`);
    out += foldLine(`SUMMARY:${escapeIcsText(prefix + v.title)}`);
    if (location) out += foldLine(`LOCATION:${escapeIcsText(location)}`);
    if (description.length) out += foldLine(`DESCRIPTION:${escapeIcsText(description.join("\n"))}`);
    if (v.meetingLink) out += foldLine(`URL:${v.meetingLink}`);
    out += foldLine(v.effectiveCancelled ? "STATUS:CANCELLED" : "STATUS:CONFIRMED");
    out += foldLine("END:VEVENT");
  }
  for (const b of blocks) {
    for (const l of ["BEGIN:VEVENT", `UID:lernblock-${b.id}@unimanager`, `DTSTAMP:${stamp}`, `DTSTART:${fmtUtc(b.startTs)}`, `DTEND:${fmtUtc(b.endTs)}`, `SUMMARY:${escapeIcsText(`Lernen: ${b.title}`)}`, `DESCRIPTION:${escapeIcsText(b.plan)}`, "CATEGORIES:Lernplan", "STATUS:CONFIRMED", "END:VEVENT"]) out += foldLine(l);
  }
  out += foldLine("END:VCALENDAR");
  return out;
}
