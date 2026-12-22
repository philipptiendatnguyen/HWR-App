import { moodleMuted, parseDual } from "./dualStudy";
import { deliverDigest, parseDigest, queueDigest } from "./digest";
// Sync orchestration: fetch all sources, diff against IndexedDB, persist, recompute
// email overrides, publish the calendar feed and raise notifications.
// Runs in the page (all platforms) and in the PWA service worker (periodic background sync).

import { applyEdits, parseEdits, parseJsonMap, withLiveLinks } from "./lectureEdits";
import { db, getSetting, setSetting, settingFlag } from "./db";
import { publishFeed } from "./feed";
import { generateIcs } from "./ics";
import { notify } from "./notify";
import { buildViews, computeOverrides, moodleLinkOverrides, overrideLabel } from "./overrides";
import { DeviceRevokedError, exchange, type AppliedSetting } from "./deviceSync";
import { calendarExtras, fetchMoodleCalendar } from "./moodleCalendar";
import { moodleSnapshot } from "./scrapers/moodle";
import { samFetch } from "./scrapers/sam";
import { oxRecent } from "./scrapers/oxMail";
import { fetchTimetable } from "./scrapers/timetable";
import { session } from "./session";
import { parseBlocks } from "./timeBlocks";
import { transport } from "./transport";
import type { ChangeEntry, Lecture, LectureView, MailItem, ManualLecture, SyncProgress, SyncReport, Task } from "./types";
import { berlinDateKey, collapse, fmtBerlin, nowTs } from "./util";

export const MAIL_WINDOW_DAYS = 30;
export const MAIL_LIMIT = 120;
const LOCK_NAME = "hwr-app-sync";

export class SyncBusyError extends Error {
  constructor() {
    super("Eine Synchronisierung läuft bereits.");
    this.name = "SyncBusyError";
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function lectureViews(): Promise<LectureView[]> {
  const [lectures, overrides, mails] = await Promise.all([db.lectures.toArray(), db.overrides.toArray(), db.mails.toArray()]);
  const changes = parseChanges(await getSetting("lecture_changes"));
  const ghosts = Object.values(changes).flatMap((c) => (c.removed && !lectures.some((l) => l.uid === c.removed!.uid) ? [c.removed] : []));
  const views = buildViews(withManual([...lectures, ...ghosts], await getSetting("manual_lectures")), overrides, mails).map((v) => {
    const c = changes[v.uid];
    return c ? { ...v, prevRoom: c.prevRoom ?? null, prevStart: c.prevStart ?? null } : v;
  });
  const [live, edits] = await Promise.all([getSetting("live_links"), getSetting("lecture_edits")]);
  return applyEdits(withLiveLinks(views, parseJsonMap(live)), parseEdits(edits));
}

interface LectureChange {
  prevRoom?: string;
  prevStart?: number;
  /** Future lecture that vanished from the calendar: kept as "entfällt". */
  removed?: Lecture;
  endTs: number;
}
type LectureChanges = Record<string, LectureChange>;

function parseChanges(raw: string | null): LectureChanges {
  try {
    return raw ? (JSON.parse(raw) as LectureChanges) : {};
  } catch {
    return {};
  }
}

/** Remembers room/time changes and removed dates between two calendar states (shown on the cards). */
export function trackLectureChanges(old: Lecture[], next: Lecture[], prev: LectureChanges, now: number): LectureChanges {
  const out: LectureChanges = {};
  for (const [uid, c] of Object.entries(prev)) if (c.endTs >= now) out[uid] = c;
  const nextMap = new Map(next.map((l) => [l.uid, l]));
  for (const o of old) {
    if (o.endTs < now) continue;
    const n = nextMap.get(o.uid);
    if (!n) {
      if (o.startTs - now < 30 * 86_400 && !out[o.uid]?.removed) out[o.uid] = { removed: { ...o, cancelled: true, info: `${o.info ? `${o.info}\n` : ""}Aus dem Kalender entfernt` }, endTs: o.endTs };
      continue;
    }
    const c: LectureChange = { ...out[o.uid], endTs: n.endTs };
    delete c.removed;
    if (collapse(o.room) !== collapse(n.room)) c.prevRoom = out[o.uid]?.prevRoom ?? o.room;
    if (o.startTs !== n.startTs) c.prevStart = out[o.uid]?.prevStart ?? o.startTs;
    if (c.prevRoom != null && collapse(c.prevRoom) === collapse(n.room)) delete c.prevRoom;
    if (c.prevStart === n.startTs) delete c.prevStart;
    if (c.prevRoom != null || c.prevStart != null) out[o.uid] = c;
    else delete out[o.uid];
  }
  return out;
}

/** Timetable plus entries taken over by hand (they replace the lecture they were created for). */
export function withManual(lectures: Lecture[], raw: string | null): Lecture[] {
  let manual: ManualLecture[] = [];
  try {
    manual = raw ? (JSON.parse(raw) as ManualLecture[]) : [];
  } catch {
    return lectures;
  }
  if (!manual.length) return lectures;
  const replaced = new Set(manual.map((m) => m.replaces).filter(Boolean));
  const extra: Lecture[] = manual.map((m) => ({
    uid: m.uid,
    title: m.title,
    lecturer: m.lecturer,
    room: m.room,
    startTs: m.startTs,
    endTs: m.endTs,
    online: false,
    cancelled: false,
    info: "Aus E-Mail in den Stundenplan übernommen",
    meetingUrl: null,
  }));
  return [...lectures.filter((l) => !replaced.has(l.uid)), ...extra].sort((a, b) => a.startTs - b.startTs);
}

/** Structured timetable diff (new, removed, moved, room, cancelled, online). */
export function diffLectureEntries(old: Lecture[], next: Lecture[], now: number): ChangeEntry[] {
  const oldMap = new Map(old.filter((l) => l.endTs >= now).map((l) => [l.uid, l]));
  const newMap = new Map(next.filter((l) => l.endTs >= now).map((l) => [l.uid, l]));
  const out: ChangeEntry[] = [];
  const entry = (kind: ChangeEntry["kind"], title: string, before: string | null | undefined, after: string | null | undefined, startTs: number): ChangeEntry => ({
    kind,
    area: "Stundenplan",
    title,
    before: before ?? null,
    after: after ?? null,
    source: "Kalender (.ics)",
    at: now,
    ref: `lecture:${startTs}`,
  });
  const added = [...newMap.values()].filter((l) => !oldMap.has(l.uid)).sort((a, b) => a.startTs - b.startTs);
  const removed = [...oldMap.values()].filter((l) => !newMap.has(l.uid)).sort((a, b) => a.startTs - b.startTs);

  // Removed + added lecture of the same module on the same day = time change.
  const usedAdded = new Set<string>();
  for (const r of removed) {
    const day = berlinDateKey(r.startTs);
    const partner = added.find((a) => !usedAdded.has(a.uid) && a.title === r.title && berlinDateKey(a.startTs) === day);
    if (partner) {
      usedAdded.add(partner.uid);
      out.push(entry("geändert", `${r.title}: Zeit`, fmtBerlin(r.startTs), fmtBerlin(partner.startTs), partner.startTs));
    } else {
      out.push(entry("entfernt", r.title, fmtBerlin(r.startTs), null, r.startTs));
    }
  }
  for (const a of added) if (!usedAdded.has(a.uid)) out.push(entry("neu", a.title, null, `${fmtBerlin(a.startTs)}${a.room ? ` · ${a.room}` : ""}`, a.startTs));
  for (const [uid, n] of newMap) {
    const o = oldMap.get(uid);
    if (!o) continue;
    if (o.room !== n.room && n.room) out.push(entry("geändert", `${n.title} (${fmtBerlin(n.startTs)}): Raum`, o.room || "–", n.room, n.startTs));
    if (!o.cancelled && n.cancelled) out.push(entry("geändert", `${n.title} (${fmtBerlin(n.startTs)})`, "findet statt", "entfällt", n.startTs));
    if (!o.online && n.online) out.push(entry("geändert", `${n.title} (${fmtBerlin(n.startTs)})`, "Präsenz", "online", n.startTs));
  }
  return out;
}

/** One-line text of a change (notifications, report.changes). */
export function entryText(e: ChangeEntry): string {
  if (e.kind === "neu") return `Neu: ${e.title}${e.after ? ` (${e.after})` : ""}`;
  if (e.kind === "entfernt") return `Entfernt: ${e.title}${e.before ? ` (${e.before})` : ""}`;
  return `${e.title}: ${e.before ?? "–"} → ${e.after ?? "–"}`;
}

export function diffLectures(old: Lecture[], next: Lecture[], now: number): string[] {
  return diffLectureEntries(old, next, now).map(entryText);
}

const SETTING_LABELS: Record<string, string> = {
  sam_enabled: "S.A.M.-Abgleich",
  sam_lang: "S.A.M.-Sprache",
  sam_username: "S.A.M.-Benutzername",
  timetable_ics_url: "Stundenplan-Link",
  timetable_ics_data: "Stundenplan-Datei",
  timetable_ics_name: "Stundenplan-Dateiname",
  timetable_label: "Stundenplan-Name",
  timetable_filter: "Kursfilter",
  moodle_calendar_url: "Moodle-Kalender",
  alarm_rules: "Wecker",
  sync_interval_min: "Sync-Intervall",
  mail_source: "E-Mail-Quelle",
  moodle_only_current: "Nur aktuelle Kurse",
  notify_enabled: "Mitteilungen",
  theme: "Erscheinungsbild",
  ai_mode: "KI-Modus",
  ai_provider: "KI-Anbieter",
  ai_model: "KI-Modell",
  ai_base_url: "KI-Endpunkt",
  ai_auto: "Automatische Mail-Einordnung",
  mail_triage: "Postfach-Einordnungen",
  docs_mode: "Dokumente-Ansicht",
  doc_org: "Dokument-Ordner",
  doc_topics_ai: "KI-Themen",
  study_plans: "Lernpläne",
  accent: "Akzentfarbe",
  font_scale: "Schriftgröße",
  mensa_prefs: "Mensa-Filter",
  digest: "Smart-Digest",
  resume_pdf: "PDF-Leseposition",
  resume_course: "Zuletzt geöffneter Kurs",
  resume_draft: "Mail-Entwurf",
  resume_timer: "Lern-Timer",
  name_schemes: "Namensschema für Abgaben",
  time_blocks: "Lernblöcke",
};
/** Short readable value; long/structured values are only summarised (never secrets – those are not synced). */
const summarise = (v: string | null) => (v == null || v === "" ? "–" : v.length > 60 || /^[[{]/.test(v) ? "(aktualisiert)" : v);

/** Settings taken over from other devices as change entries. */
export function settingEntries(applied: AppliedSetting[], at: number): ChangeEntry[] {
  return applied.map((a) => ({
    kind: a.before == null ? ("neu" as const) : a.after == null ? ("entfernt" as const) : ("geändert" as const),
    area: "Einstellungen",
    title: SETTING_LABELS[a.key] ?? a.key,
    before: summarise(a.before),
    after: summarise(a.after),
    source: "Anderes Gerät (Geräte-Sync)",
    at,
  }));
}

async function notifyBatch(title: string, messages: string[], summary: (n: number) => string): Promise<void> {
  if (messages.length === 0) return;
  if (messages.length <= 4) for (const m of messages) await notify(title, m);
  else await notify(title, summary(messages.length));
}

export interface SyncOptions {
  /** false = never notify (e.g. right after login). */
  notify?: boolean;
  onProgress?: (p: SyncProgress) => void;
}

async function syncInner(opts: SyncOptions): Promise<SyncReport> {
  const progress = (stage: string, message: string) => opts.onProgress?.({ stage, message });
  const creds = await session.credentials();
  const now = nowTs();
  const firstSync = (await getSetting("initialized")) == null;
  const shouldNotify = (opts.notify ?? true) && !firstSync && settingFlag(await getSetting("notify_enabled"), true);
  const report: SyncReport = {
    startedTs: now,
    finishedTs: 0,
    lectureCount: 0,
    mailCount: 0,
    taskCount: 0,
    fileCount: 0,
    overrideCount: 0,
    timetableSource: null,
    changes: [],
    warnings: [],
    errors: [],
  };
  const entries: ChangeEntry[] = [];

  // -------------------------------------------------------------- other devices (pull + push)
  try {
    const applied = (await exchange()).filter((a) => !a.key.startsWith("resume_"));
    if (applied.length) report.changes.push(`Von deinen anderen Geräten übernommen: ${applied.length} Einstellung(en)`);
    entries.push(...settingEntries(applied, now));
  } catch (e) {
    if (e instanceof DeviceRevokedError) throw e;
    report.warnings.push(`Geräte-Sync: ${errText(e)}`);
  }

  // -------------------------------------------------------------- timetable
  progress("stundenplan", "Stundenplan wird geladen …");
  const oldLectures = await db.lectures.toArray();
  let lectures = oldLectures;
  let timetableChanges: string[] = [];
  const filterRaw = await getSetting("timetable_filter");
  try {
    const result = await fetchTimetable({
      icsUrl: await getSetting("timetable_ics_url"),
      icsData: await getSetting("timetable_ics_data"),
      filter: filterRaw ? (JSON.parse(filterRaw) as string[]) : [],
    });
    report.timetableSource = result.source;
    if (result.source === "keine") {
      report.warnings.push("Stundenplan: Noch kein Kalender importiert – unter Einstellungen › Stundenplan eine .ics-Datei oder -Adresse hinterlegen.");
    } else if (result.lectures.length === 0) {
      report.warnings.push("Stundenplan: Keine Termine gefunden – Cache bleibt erhalten.");
    } else {
      const diff = diffLectureEntries(oldLectures, result.lectures, now);
      await setSetting("lecture_changes", JSON.stringify(trackLectureChanges(oldLectures, result.lectures, parseChanges(await getSetting("lecture_changes")), now)));
      entries.push(...diff);
      timetableChanges = diff.map(entryText);
      await db.transaction("rw", db.lectures, async () => {
        await db.lectures.clear();
        await db.lectures.bulkPut(result.lectures);
      });
      lectures = result.lectures;
    }
  } catch (e) {
    report.errors.push(`Stundenplan: ${errText(e)}`);
  }
  report.lectureCount = lectures.length;

  // -------------------------------------------------------------- Moodle
  progress("moodle", "Moodle-Kurse werden gelesen …");
  const since = now - MAIL_WINDOW_DAYS * 86_400;
  const oldTaskIds = new Set((await db.tasks.toArray()).map((t) => t.id));
  const oldFiles = new Map((await db.files.toArray()).map((f) => [f.id, f]));
  const newTasks: string[] = [];
  const newFiles: Array<[string, string]> = [];
  try {
    const snap = await moodleSnapshot(settingFlag(await getSetting("moodle_only_current"), true), since, (m) => progress("moodle", m));
    report.warnings.push(...snap.warnings);
    if (snap.meetingLinks.length || snap.completeCourses.length) await setSetting("moodle_meeting_links", JSON.stringify(snap.meetingLinks));
    for (const t of snap.tasks) {
      if (!oldTaskIds.has(t.id) && !t.submitted && (t.dueTs == null || t.dueTs > now)) {
        newTasks.push(t.dueTs != null ? `${t.name} (${t.courseName}) – fällig ${fmtBerlin(t.dueTs)}` : `${t.name} (${t.courseName})`);
        entries.push({ kind: "neu", area: "Aufgaben", title: t.name, after: t.dueTs != null ? `fällig ${fmtBerlin(t.dueTs)}` : t.courseName, source: `Moodle · ${t.courseName}`, at: now, ref: `url:${t.url}` });
      }
    }
    const complete = new Set(snap.completeCourses);
    const keepIds = new Set(snap.files.map((f) => f.id));
    await db.transaction("rw", [db.courses, db.tasks, db.files, db.blobs, db.mails], async () => {
      await db.courses.clear();
      await db.courses.bulkPut(snap.courses);
      await db.tasks.clear();
      await db.tasks.bulkPut(snap.tasks satisfies Task[]);
      // Files of fully synced courses that disappeared, and changed files lose their offline copy.
      const removed = [...oldFiles.values()].filter((f) => complete.has(f.courseId) && !keepIds.has(f.id)).map((f) => f.id);
      await db.files.bulkDelete(removed);
      await db.blobs.bulkDelete(removed);
      const merged = snap.files.map((f) => {
        const prev = oldFiles.get(f.id);
        if (!prev) return f;
        if (prev.timeModified !== f.timeModified) return { ...f, cachedTs: null };
        return { ...f, filename: prev.cachedTs ? prev.filename : f.filename, cachedTs: prev.cachedTs, size: f.size || prev.size };
      });
      const invalidated = merged.filter((f) => f.cachedTs == null && oldFiles.get(f.id)?.cachedTs).map((f) => f.id);
      await db.blobs.bulkDelete(invalidated);
      await db.files.bulkPut(merged);
      await db.mails.where("source").equals("moodle").delete();
      await db.mails.bulkPut(snap.announcements);
    });
    for (const f of snap.files) {
      if (oldFiles.has(f.id)) continue;
      newFiles.push([f.courseName, f.filename]);
      entries.push({ kind: "neu", area: "Dokumente", title: f.filename, after: f.section || null, source: `Moodle · ${f.courseName}`, at: now, ref: `file:${f.id}` });
    }
    report.taskCount = snap.tasks.length;
    report.fileCount = snap.files.length;
  } catch (e) {
    report.errors.push(`Moodle: ${errText(e)}`);
  }

  // -------------------------------------------------------------- Moodle calendar feed (web relay)
  try {
    const events = await fetchMoodleCalendar();
    if (events) {
      const existing = (await db.tasks.toArray()).filter((t) => !t.id.startsWith("cal:"));
      const extras = calendarExtras(events, existing);
      await db.transaction("rw", db.tasks, async () => {
        await db.tasks.filter((t) => t.id.startsWith("cal:")).delete();
        await db.tasks.bulkPut(extras);
      });
      for (const t of extras) {
        if (!oldTaskIds.has(t.id) && t.dueTs != null && t.dueTs > now) {
          newTasks.push(`${t.name} – ${fmtBerlin(t.dueTs)}`);
          entries.push({ kind: "neu", area: "Aufgaben", title: t.name, after: `fällig ${fmtBerlin(t.dueTs)}`, source: "Moodle-Kalender", at: now, ref: `url:${t.url}` });
        }
      }
      report.taskCount += extras.length;
    }
  } catch (e) {
    report.warnings.push(`Moodle-Kalender: ${errText(e)}`);
  }

  // -------------------------------------------------------------- mail
  const mailSource = (await getSetting("mail_source")) ?? "auto";
  if (mailSource !== "off") {
    progress("mail", "E-Mails werden geprüft …");
    let mails: MailItem[] | null = null;
    if (mailSource === "auto" || mailSource === "ox") {
      try {
        mails = await oxRecent(since, MAIL_LIMIT);
      } catch (e) {
        if (mailSource === "ox") report.errors.push(`Webmail: ${errText(e)}`);
        else console.warn("OX-API fehlgeschlagen, versuche IMAP", e);
      }
    }
    if (!mails && (mailSource === "auto" || mailSource === "imap")) {
      try {
        mails = await transport().imapRecent(creds.username, creds.password, since, MAIL_LIMIT);
      } catch (e) {
        report.errors.push(`E-Mail (IMAP): ${errText(e)}`);
      }
    }
    if (mails) {
      report.mailCount = mails.length;
      const fresh = mails;
      await db.transaction("rw", db.mails, async () => {
        await db.mails.where("source").anyOf("ox", "imap").delete();
        await db.mails.bulkPut(fresh);
      });
    }
  }

  // -------------------------------------------------------------- overrides
  progress("overrides", "E-Mails werden mit dem Stundenplan abgeglichen …");
  const oldKeys = new Set((await db.overrides.toArray()).map((o) => `${o.lectureUid}|${o.kind}`));
  const recentMails = await db.mails.where("receivedTs").aboveOrEqual(since).toArray();
  let moodleLinks: Parameters<typeof moodleLinkOverrides>[1] = [];
  try {
    moodleLinks = JSON.parse((await getSetting("moodle_meeting_links")) ?? "[]");
  } catch {
    /* ignore broken cache */
  }
  const computed = [...moodleLinkOverrides(lectures, moodleLinks, now), ...computeOverrides(lectures, recentMails)];
  await db.transaction("rw", db.overrides, async () => {
    await db.overrides.clear();
    await db.overrides.bulkPut(computed);
  });
  report.overrideCount = computed.length;

  const lectureMap = new Map(lectures.map((l) => [l.uid, l]));
  const mailMap = new Map(recentMails.map((m) => [m.id, m]));
  const overrideMsgs: string[] = [];
  const freshLinks: ChangeEntry[] = [];
  for (const o of computed) {
    if (oldKeys.has(`${o.lectureUid}|${o.kind}`)) continue;
    const l = lectureMap.get(o.lectureUid);
    if (!l || l.endTs < now) continue;
    if (o.kind === "link") {
      freshLinks.push({ kind: "neu", area: "Online-Links", title: `${l.title} (${fmtBerlin(l.startTs)})`, source: mailMap.has(o.mailId) ? "E-Mail" : "Moodle", at: now, ref: `lecture:${l.startTs}` });
      continue;
    }
    const source = mailMap.get(o.mailId)?.source ?? "ox";
    overrideMsgs.push(`${overrideLabel(o.kind, source)}: ${l.title} (${fmtBerlin(l.startTs)})${o.newRoom ? ` → ${o.newRoom}` : ""}`);
    entries.push({
      kind: "geändert",
      area: "Stundenplan",
      title: `${l.title} (${fmtBerlin(l.startTs)})`,
      before: o.kind === "room" ? l.room || "–" : "laut Stundenplan",
      after: `${overrideLabel(o.kind, source)}${o.newRoom ? ` · ${o.newRoom}` : ""}`,
      source: source === "moodle" ? "Moodle-Ankündigung" : "E-Mail",
      at: now,
      ref: `lecture:${l.startTs}`,
    });
  }

  // -------------------------------------------------------------- S.A.M. (optional)
  const samMsgs: string[] = [];
  if ((await getSetting("sam_enabled")) === "1") {
    progress("sam", "S.A.M. wird geprüft …");
    try {
      const page = await samFetch("/");
      const seenRaw = await getSetting("sam_seen");
      const seen = new Set<string>(seenRaw ? (JSON.parse(seenRaw) as string[]) : []);
      const current = [
        ...page.items.map((i) => ({
          key: `${i.group}|${i.href ?? i.title}|${i.meta}`,
          title: i.title,
          after: i.meta || null,
          source: `S.A.M. · ${page.tabs.find((t) => t.id === i.group)?.label ?? "Startseite"}`,
        })),
        ...page.sections.map((s) => {
          const text = collapse(s.html.replace(/<[^>]+>/g, " "));
          return { key: `s|${s.title}|${text.slice(0, 160)}`, title: s.title, after: text.slice(0, 140), source: "S.A.M. · Startseite" };
        }),
      ];
      // First run only remembers the current state, later runs report what is new.
      if (seenRaw)
        for (const c of current.filter((c) => !seen.has(c.key))) {
          entries.push({ kind: "neu", area: /\bnoten?\b|ergebnis|bewertung/i.test(`${c.title} ${c.source}`) ? "Noten" : "S.A.M.", title: c.title, after: c.after, source: c.source, at: now });
          samMsgs.push(c.title);
        }
      await setSetting("sam_seen", JSON.stringify(current.map((c) => c.key)));
    } catch (e) {
      report.warnings.push(`S.A.M.: ${errText(e)}`);
    }
  }

  // -------------------------------------------------------------- notifications
  const byCourse = new Map<string, string[]>();
  for (const [course, name] of newFiles) byCourse.set(course, [...(byCourse.get(course) ?? []), name]);
  const fileMsgs = [...byCourse].map(([course, names]) => (names.length === 1 ? `${names[0]} – ${course}` : `${names.length} neue Dateien in ${course}`));
  report.changes.push(...timetableChanges, ...overrideMsgs, ...newTasks.map((t) => `Neue Aufgabe: ${t}`), ...fileMsgs.map((m) => `Neue Datei: ${m}`), ...samMsgs.map((m) => `S.A.M.: ${m}`));
  report.entries = entries;

  const digest = parseDigest(await getSetting("digest"));
  if (digest.on && !firstSync) {
    const muted = moodleMuted(parseDual(await getSetting("dual_mode")), berlinDateKey(now));
    const news = [...entries.filter((e) => e.area !== "Einstellungen" && !(muted && /^(Aufgaben|Dokumente)$/.test(e.area))), ...freshLinks];
    const soon = (e: ChangeEntry) => digest.urgent && e.area === "Stundenplan" && Number(e.ref?.slice(8)) < now + 86_400;
    if (shouldNotify) await notifyBatch("Kurzfristige Änderung", news.filter(soon).map(entryText), (n) => `${n} kurzfristige Änderungen im Stundenplan`);
    await queueDigest(digest, news.filter((e) => !(shouldNotify && soon(e))), now, !shouldNotify);
    await deliverDigest(digest, now, !shouldNotify);
  } else if (shouldNotify) {
    await notifyBatch("Stundenplan geändert", timetableChanges, (n) => `${n} Änderungen im Stundenplan`);
    await notifyBatch("Hinweis aus E-Mail", overrideMsgs, (n) => `${n} Veranstaltungen mit neuen Hinweisen`);
    if (!moodleMuted(parseDual(await getSetting("dual_mode")), berlinDateKey(now))) {
      await notifyBatch("Neue Aufgabe", newTasks, (n) => `${n} neue Aufgaben in Moodle`);
      await notifyBatch("Neue Unterlagen", fileMsgs, (n) => `Neue Dateien in ${n} Kursen`);
    }
    await notifyBatch("Neu in S.A.M.", samMsgs, (n) => `${n} neue Einträge in S.A.M.`);
  }

  // -------------------------------------------------------------- finish
  try {
    await publishFeed(generateIcs(await lectureViews(), parseBlocks(await getSetting("time_blocks"))));
  } catch (e) {
    report.warnings.push(`Kalender-Feed: ${errText(e)}`);
  }
  report.finishedTs = nowTs();
  await setSetting("last_sync", String(report.finishedTs));
  await setSetting("last_report", JSON.stringify(report));
  if (firstSync && report.errors.length === 0) await setSetting("initialized", "1");
  return report;
}

let running: Promise<SyncReport> | null = null;

interface LockManagerLike {
  request<T>(name: string, options: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<T>): Promise<T>;
}

/** Runs one sync. Never runs twice in parallel – also not across page and service worker. */
export function runSync(opts: SyncOptions = {}): Promise<SyncReport> {
  if (running) return Promise.reject(new SyncBusyError());
  const locks = (globalThis.navigator as unknown as { locks?: LockManagerLike } | undefined)?.locks;
  const exec = locks
    ? locks.request(LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (!lock) throw new SyncBusyError();
        return syncInner(opts);
      })
    : syncInner(opts);
  running = exec.finally(() => {
    running = null;
    broadcastSynced();
  });
  return running;
}

/** Tells other tabs / the page (when run from the service worker) to reload data. */
function broadcastSynced(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const ch = new BroadcastChannel("hwr-app");
  ch.postMessage({ type: "synced" });
  ch.close();
}

export async function lastReport(): Promise<SyncReport | null> {
  const raw = await getSetting("last_report");
  return raw ? (JSON.parse(raw) as SyncReport) : null;
}
