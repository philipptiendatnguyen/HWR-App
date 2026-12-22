// Study plans per course: topics (manual, from the course documents or AI-generated from them),
// distributed over the available study days until the exam, with a final review phase.
// Plans are stored in the setting "study_plans" and follow the account to every device.

import type { DocTextRow } from "../core/db";
import type { FileItem } from "../core/types";
import { aiJson } from "./ai";
import { fileDigest, type TopicGroup } from "./docTopics";

export interface VideoLink {
  title: string;
  url: string;
  source: "youtube" | "studyflix" | "suche";
  channel?: string;
  thumbnail?: string;
  duration?: string;
}

export interface StudyTopic {
  id: string;
  title: string;
  /** Planned learning time in hours (before focus weighting). */
  hours: number;
  focus: boolean;
  done: boolean;
  subtopics: string[];
  fileIds: string[];
  /** Search phrase for learning videos. */
  query: string;
  videos: VideoLink[];
  /** Minutes already booked by the learning timer. */
  timedMin?: number;
}

export interface StudyPlan {
  id: string;
  courseId: number | null;
  courseName: string;
  title: string;
  /** YYYY-MM-DD; the exam day itself is not planned. */
  examDate: string;
  startDate: string;
  hoursPerDay: number;
  /** Monday-based weekdays (0 = Mo … 6 = So). */
  studyDays: number[];
  /** Days before the exam reserved for revision. */
  reviewDays: number;
  topics: StudyTopic[];
  createdAt: number;
  mode: "manuell" | "unterlagen" | "ki";
  note?: string;
}

export interface StudySession {
  topicId: string | null;
  title: string;
  hours: number;
  kind: "lernen" | "wiederholung" | "puffer";
}

export interface ScheduleDay {
  date: string;
  sessions: StudySession[];
}

export interface ScheduleResult {
  /** Days with sessions (learning and revision), chronological. */
  days: ScheduleDay[];
  /** Last learning day (null if nothing to learn). */
  finishDate: string | null;
  /** Study days between finishing and the revision phase – free buffer. */
  freeDays: number;
  neededHours: number;
  availableHours: number;
  /** < 1 when the topics had to be shortened to fit. */
  scale: number;
  warning: string | null;
}

export const FOCUS_FACTOR = 1.5;
const MIN_CHUNK = 0.25;

// ------------------------------------------------------------------ dates (YYYY-MM-DD, calendar arithmetic in UTC)

const toUtc = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDaysKey = (key: string, n: number) => fromUtc(toUtc(key) + n * 86_400_000);
/** Monday-based weekday of a date key. */
export const weekdayOfKey = (key: string) => (new Date(toUtc(key)).getUTCDay() + 6) % 7;
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
export function todayKey(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export const roundQuarter = (h: number) => Math.max(0, Math.round(h * 4) / 4);
export function fmtHours(h: number): string {
  const v = roundQuarter(h);
  return `${v.toLocaleString("de-DE", { maximumFractionDigits: 2 })} Std`;
}

// ------------------------------------------------------------------ storage

export function parsePlans(raw: string | undefined | null): StudyPlan[] {
  try {
    const v = raw ? (JSON.parse(raw) as StudyPlan[]) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export function makeTopic(title: string, hours: number, extra: Partial<StudyTopic> = {}): StudyTopic {
  const clean = title.trim();
  return {
    id: newId("t"),
    title: clean,
    hours: Math.min(60, Math.max(0.5, roundQuarter(hours))),
    focus: false,
    done: false,
    subtopics: [],
    fileIds: [],
    query: clean.replace(/^\d+\s*·\s*/, ""),
    videos: [],
    ...extra,
  };
}

// ------------------------------------------------------------------ topic sources

/** One topic per line: "Elastizitäten; 3", "Marktformen (2h)", "Kosten – 1,5 Std" or just a title (2 Std). */
export function topicsFromLines(text: string, defaultHours = 2): StudyTopic[] {
  return text
    .split("\n")
    .map((l) => l.trim().replace(/^[-*•\d.)\s]+(?=\S)/, ""))
    .filter(Boolean)
    .map((line) => {
      const m = /^(.*?)[\s;:,–-]*\(?\s*(\d+(?:[.,]\d+)?)\s*(?:h|std\.?|stunden?)?\s*\)?\s*$/i.exec(line);
      if (m && m[1].trim()) return makeTopic(m[1], Number(m[2].replace(",", ".")));
      return makeTopic(line, defaultHours);
    });
}

const EXERCISE_RE = /(übung|uebung|aufgabe|lösung|loesung|ue[_\s-]|blatt|tutorium|klausur)/i;

/** Learning time for a document: pages/slides if analysed, otherwise a default per file type. */
export function estimateHours(file: FileItem, text?: DocTextRow): number {
  const exercise = EXERCISE_RE.test(file.filename);
  if (text && !text.error && text.pages > 0) {
    const perPage = /\.pptx?$/i.test(file.filename) ? 0.06 : exercise ? 0.15 : 0.1;
    return text.pages * perPage;
  }
  return exercise ? 0.75 : 1.5;
}

/** Topics from the automatic document topics of a course. */
export function topicsFromGroups(groups: TopicGroup[], files: FileItem[], texts: Map<string, DocTextRow>, focus: string[]): StudyTopic[] {
  const byId = new Map(files.map((f) => [f.id, f]));
  const focusLc = focus.map((f) => f.toLowerCase()).filter(Boolean);
  return groups
    .filter((g) => g.fileIds.length > 0)
    .map((g) => {
      const docs = g.fileIds.map((id) => byId.get(id)).filter((f): f is FileItem => !!f);
      const hours = Math.min(12, Math.max(1, Math.round(docs.reduce((s, f) => s + estimateHours(f, texts.get(f.id)), 0) * 2) / 2));
      const subtopics = [...new Set(docs.flatMap((f) => texts.get(f.id)?.headings ?? []))].slice(0, 6);
      return makeTopic(g.title, hours, {
        fileIds: g.fileIds,
        subtopics,
        focus: focusLc.some((f) => `${g.title} ${subtopics.join(" ")}`.toLowerCase().includes(f)),
      });
    });
}

// ------------------------------------------------------------------ AI topics

const AI_SYSTEM = `Du erstellst Lernpläne für Studierende der HWR Berlin.
Leite aus den Kursunterlagen die prüfungsrelevanten Lernthemen in sinnvoller Reihenfolge ab (4 bis 14 Themen).
Schätze je Thema die Lernzeit in Stunden (realistisch für eine gründliche Vorbereitung, 0,5 bis 20).
Markiere focus=true bei Themen, die zu den genannten Schwerpunkten gehören oder erfahrungsgemäß klausurrelevant sind.
subtopics: 2 bis 5 kurze Unterpunkte. fileIds: die zugehörigen Datei-IDs aus den Unterlagen.
videoQuery: kurze deutsche Suchanfrage für ein Erklärvideo zu dem Thema (z. B. „Preiselastizität der Nachfrage einfach erklärt“).
Antworte auf Deutsch.`;

const AI_SCHEMA = {
  type: "object",
  properties: {
    topics: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          subtopics: { type: "array", items: { type: "string" } },
          hours: { type: "number" },
          focus: { type: "boolean" },
          fileIds: { type: "array", items: { type: "string" } },
          videoQuery: { type: "string" },
        },
        required: ["title", "subtopics", "hours", "focus", "fileIds", "videoQuery"],
        additionalProperties: false,
      },
    },
    hinweis: { type: "string" },
  },
  required: ["topics", "hinweis"],
  additionalProperties: false,
};

export interface AiPlanInput {
  courseName: string;
  examDate: string;
  startDate: string;
  hoursPerDay: number;
  learningDays: number;
  focus: string[];
}

export async function aiPlanTopics(input: AiPlanInput, files: FileItem[], texts: Map<string, DocTextRow>): Promise<{ topics: StudyTopic[]; note: string }> {
  const user = [
    `Kurs: ${input.courseName}`,
    `Prüfung am: ${input.examDate}; Lernbeginn: ${input.startDate}`,
    `Verfügbar: ${input.learningDays} Lerntage à ${input.hoursPerDay} Stunden (insgesamt ${Math.round(input.learningDays * input.hoursPerDay)} Stunden, ohne Wiederholungstage)`,
    `Schwerpunkte: ${input.focus.length ? input.focus.join(", ") : "keine angegeben"}`,
    "",
    files.length ? `Kursunterlagen:\n${fileDigest(files, texts, 500)}` : "Keine Unterlagen vorhanden – nutze typische Inhalte des Kurses.",
  ].join("\n");
  const r = await aiJson<{ topics: Array<{ title: string; subtopics: string[]; hours: number; focus: boolean; fileIds: string[]; videoQuery: string }>; hinweis: string }>({
    system: AI_SYSTEM,
    user,
    schema: AI_SCHEMA,
    effort: "medium",
  });
  const valid = new Set(files.map((f) => f.id));
  return {
    note: r.hinweis.trim(),
    topics: r.topics
      .filter((t) => t.title.trim())
      .map((t) =>
        makeTopic(t.title, Number.isFinite(t.hours) ? t.hours : 2, {
          subtopics: t.subtopics.map((s) => s.trim()).filter(Boolean).slice(0, 6),
          focus: !!t.focus,
          fileIds: t.fileIds.filter((id) => valid.has(id)),
          query: t.videoQuery.trim() || t.title.trim(),
        }),
      ),
  };
}

// ------------------------------------------------------------------ scheduler

/** Distributes the open topics over the study days until the exam; the last days are for revision. */
export function schedule(plan: StudyPlan, today: string): ScheduleResult {
  const start = plan.startDate > today ? plan.startDate : today;
  const allDays: string[] = [];
  for (let d = start; d < plan.examDate; d = addDaysKey(d, 1)) {
    if (plan.studyDays.includes(weekdayOfKey(d))) allDays.push(d);
    if (allDays.length > 730) break;
  }
  const open = plan.topics.filter((t) => !t.done);
  const neededHours = open.reduce((s, t) => s + t.hours * (t.focus ? FOCUS_FACTOR : 1), 0);
  if (allDays.length === 0) {
    return {
      days: [],
      finishDate: null,
      freeDays: 0,
      neededHours,
      availableHours: 0,
      scale: 0,
      warning: plan.examDate <= today ? "Der Prüfungstermin liegt nicht in der Zukunft." : "Bis zur Prüfung ist kein Lerntag ausgewählt.",
    };
  }
  const reviewCount = Math.min(Math.max(0, plan.reviewDays), Math.floor(allDays.length / 3));
  const learnDays = allDays.slice(0, allDays.length - reviewCount);
  const reviewDays = allDays.slice(allDays.length - reviewCount);
  const availableHours = learnDays.length * plan.hoursPerDay;
  const scale = neededHours > availableHours && neededHours > 0 ? availableHours / neededHours : 1;

  const queue = open.map((t) => ({ t, remaining: roundQuarter(t.hours * (t.focus ? FOCUS_FACTOR : 1) * scale) })).filter((q) => q.remaining > 0);
  const days: ScheduleDay[] = [];
  let freeDays = 0;
  for (const date of learnDays) {
    const sessions: StudySession[] = [];
    let cap = plan.hoursPerDay;
    while (cap >= MIN_CHUNK && queue.length > 0) {
      const q = queue[0];
      const chunk = roundQuarter(Math.min(cap, q.remaining));
      if (chunk < MIN_CHUNK) {
        queue.shift();
        continue;
      }
      sessions.push({ topicId: q.t.id, title: q.t.title, hours: chunk, kind: "lernen" });
      cap = roundQuarter(cap - chunk);
      q.remaining = roundQuarter(q.remaining - chunk);
      if (q.remaining < MIN_CHUNK) queue.shift();
    }
    if (sessions.length === 0) freeDays++;
    else days.push({ date, sessions });
  }
  const finishDate = days.length ? days[days.length - 1].date : null;
  // One visible buffer day after the material is done (if there is room), the rest stays free.
  if (freeDays > 0 && finishDate) {
    const buffer = learnDays.find((d) => d > finishDate);
    if (buffer) {
      days.push({ date: buffer, sessions: [{ topicId: null, title: "Puffer: Vertiefen, Altklausuren rechnen", hours: plan.hoursPerDay, kind: "puffer" }] });
      freeDays--;
    }
  }

  // Revision: focus topics first, then the largest ones, up to three per day.
  const reviewOrder = [...plan.topics].sort((a, b) => Number(b.focus) - Number(a.focus) || b.hours - a.hours);
  let k = 0;
  for (const date of reviewDays) {
    const picks = reviewOrder.length ? Array.from({ length: Math.min(3, reviewOrder.length) }, () => reviewOrder[k++ % reviewOrder.length]) : [];
    const unique = [...new Map(picks.map((p) => [p.id, p])).values()];
    days.push({
      date,
      sessions: unique.length
        ? unique.map((t) => ({ topicId: t.id, title: `Wiederholung: ${t.title}`, hours: roundQuarter(plan.hoursPerDay / unique.length), kind: "wiederholung" as const }))
        : [{ topicId: null, title: "Gesamtwiederholung", hours: plan.hoursPerDay, kind: "wiederholung" }],
    });
  }

  let warning: string | null = null;
  if (scale < 1) {
    warning = `Zu wenig Zeit: ${fmtHours(neededHours)} geplant, aber nur ${fmtHours(availableHours)} verfügbar. Die Themen wurden auf ${Math.round(scale * 100)} % gekürzt – mehr Stunden pro Tag, mehr Lerntage oder einen früheren Start wählen.`;
  }
  return { days, finishDate, freeDays, neededHours, availableHours, scale, warning };
}

// ------------------------------------------------------------------ calendar export

const icsEscape = (v: string) => v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** All-day events per study day (one line per session), for any calendar app. */
export function planIcs(plan: StudyPlan, result: ScheduleResult): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//HWR App//Lernplan//DE", `X-WR-CALNAME:${icsEscape(`Lernplan ${plan.title}`)}`];
  for (const day of result.days) {
    const total = day.sessions.reduce((s, x) => s + x.hours, 0);
    lines.push(
      "BEGIN:VEVENT",
      `UID:lernplan-${plan.id}-${day.date}@unimanager`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day.date.replace(/-/g, "")}`,
      `DTEND;VALUE=DATE:${addDaysKey(day.date, 1).replace(/-/g, "")}`,
      `SUMMARY:${icsEscape(`Lernen ${plan.title} (${fmtHours(total)})`)}`,
      `DESCRIPTION:${icsEscape(day.sessions.map((s) => `${fmtHours(s.hours)} – ${s.title}`).join("\n"))}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push(
    "BEGIN:VEVENT",
    `UID:lernplan-${plan.id}-pruefung@unimanager`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${plan.examDate.replace(/-/g, "")}`,
    `DTEND;VALUE=DATE:${addDaysKey(plan.examDate, 1).replace(/-/g, "")}`,
    `SUMMARY:${icsEscape(`Prüfung: ${plan.title}`)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  );
  return `${lines.join("\r\n")}\r\n`;
}
