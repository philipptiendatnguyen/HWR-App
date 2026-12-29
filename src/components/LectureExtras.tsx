import { AlertTriangle, BellOff, BookOpen, CalendarClock, Coffee, FileText, FolderOpen, Lock, Navigation, NotebookPen, Pencil, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { attendanceStats, CAMPUSES, courseFor, freeGaps, mapsLinks, roomInfo, type Presence } from "../core/campus";
import { commutes, planCommute } from "../core/commute";
import { deadlinesOn, parseDual } from "../core/dualStudy";
import { parseJsonMap } from "../core/lectureEdits";
import { inLiveWindow } from "../core/liveLinks";
import type { Exam, LectureView } from "../core/types";
import { api, errorMessage } from "../lib/api";
import { fmtShortDate, fmtTime } from "../lib/format";
import { setFocus } from "../lib/meeting";
import { goTo, LAST_FILE_KEY, openDocument } from "../lib/nav";
import { openUrl } from "../lib/open";
import { IS_IOS } from "../lib/platform";
import { useData } from "../lib/store";
import { parsePlans, schedule, todayKey } from "../lib/studyPlan";
import { LectureEditor } from "./LectureEditor";
import { MensaHint } from "./MensaCard";
import { SlotPicker } from "./TimeBlocks";
import { parseBlocks } from "../core/timeBlocks";
import type { DragSource } from "../lib/blockDrag";
import { Button, Modal, cx, inputClass } from "./ui";

const chip = "inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition hover:bg-slate-900/5 dark:hover:bg-white/10";

/** Card actions: edit (A1–A3), material (A5), notes/focus (A10), live link check (B1), attendance (A4). */
export function CardExtras({ lecture, now }: { lecture: LectureView; now: number }) {
  const { courses, settings, lectures, updateSetting, showToast, reload } = useData();
  const [edit, setEdit] = useState(false);
  const [notes, setNotes] = useState(false);
  const [checking, setChecking] = useState(false);
  const course = useMemo(() => courseFor(lecture.title, courses), [lecture.title, courses]);
  const last = useMemo(() => {
    try {
      return course ? (JSON.parse(localStorage.getItem(LAST_FILE_KEY(course.id)) ?? "null") as { id: string; name: string } | null) : null;
    } catch {
      return null;
    }
  }, [course]);
  const att = useMemo(() => parseJsonMap<Presence>(settings.attendance), [settings.attendance]);
  const noteText = parseJsonMap<string>(settings.lecture_notes)[lecture.uid] ?? "";
  const running = now >= lecture.startTs && now < lecture.endTs && !lecture.effectiveCancelled;
  const started = now >= lecture.startTs && !lecture.effectiveCancelled;
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  async function mark(p: Presence) {
    const next = { ...att };
    if (next[lecture.uid] === p) delete next[lecture.uid];
    else next[lecture.uid] = p;
    await updateSetting("attendance", JSON.stringify(next));
  }

  const stats = started ? attendanceStats(lectures, lecture.title, att, Number(settings.attendance_quota ?? 80) || 80) : null;

  return (
    <div onClick={stop}>
      <div className="mt-2 flex flex-wrap items-center gap-1 text-slate-600 dark:text-neutral-300">
        <button className={chip} onClick={() => setEdit(true)} title="Termin bearbeiten (Raum, Zeit, Online, Entfall)">
          <Pencil className="h-3.5 w-3.5" /> Bearbeiten
        </button>
        {course && (
          <button className={chip} onClick={() => openDocument("course", String(course.id))} title={course.fullname}>
            <FolderOpen className="h-3.5 w-3.5" /> Material
          </button>
        )}
        {last && (
          <button className={cx(chip, "max-w-[12rem]")} onClick={() => openDocument("file", last.id)} title={`Zuletzt geöffnet: ${last.name}`}>
            <FileText className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{last.name}</span>
          </button>
        )}
        {(running || noteText) && (
          <button className={cx(chip, noteText && "text-blue-600 dark:text-blue-400")} onClick={() => setNotes(true)}>
            <NotebookPen className="h-3.5 w-3.5" /> {running ? "Fokus & Notiz" : "Notiz"}
          </button>
        )}
        {inLiveWindow(lecture, now) && (
          <button
            className={chip}
            disabled={checking}
            onClick={async () => {
              setChecking(true);
              try {
                const found = await api.checkLiveLink(lecture);
                if (found) await reload();
                showToast(found ? "Neuer Meeting-Link gefunden" : "Noch kein neuer Link im Moodle-Kurs");
              } catch (e) {
                showToast(errorMessage(e));
              } finally {
                setChecking(false);
              }
            }}
          >
            <RefreshCw className={cx("h-3.5 w-3.5", checking && "animate-spin")} /> Link prüfen
          </button>
        )}
        {lecture.manualEdit && (
          <span className="inline-flex items-center gap-1 px-1 text-xs text-slate-500" title={lecture.manualEdit.lock ? "Manuell geändert, vor Sync geschützt" : "Manuell geändert"}>
            {lecture.manualEdit.lock && <Lock className="h-3 w-3" />} Manuell{lecture.manualEdit.series && " (Serie)"}
          </span>
        )}
      </div>
      {started && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
          {(
            [
              ["p", "Anwesend", "bg-green-600"],
              ["e", "Entschuldigt", "bg-amber-500"],
              ["a", "Gefehlt", "bg-red-600"],
            ] as const
          ).map(([k, label, on]) => (
            <button key={k} onClick={() => void mark(k)} className={cx("rounded-full px-2.5 py-1 font-medium transition", att[lecture.uid] === k ? `${on} text-white` : "bg-slate-900/5 text-slate-600 dark:bg-white/10 dark:text-neutral-300")}>
              {label}
            </button>
          ))}
          {stats && stats.rate != null && (
            <span className={cx("ml-1", stats.remaining < 0 ? "font-semibold text-red-600" : "text-slate-500")}>
              {Math.round(stats.rate * 100)} % · {stats.remaining >= 0 ? `noch ${stats.remaining} von ${stats.allowed} Fehlterminen` : `${-stats.remaining} Fehltermin(e) zu viel`}
            </span>
          )}
        </div>
      )}
      {edit && <LectureEditor lecture={lecture} onClose={() => setEdit(false)} />}
      <FocusSheet open={notes} lecture={lecture} onClose={() => setNotes(false)} />
    </div>
  );
}

/** A10: lecture notes + optional focus/DND trigger. */
function FocusSheet({ open, lecture, onClose }: { open: boolean; lecture: LectureView; onClose: () => void }) {
  const { settings, updateSetting, showToast } = useData();
  const all = useMemo(() => parseJsonMap<string>(settings.lecture_notes), [settings.lecture_notes]);
  const [text, setText] = useState(all[lecture.uid] ?? "");
  useEffect(() => setText(all[lecture.uid] ?? ""), [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const shortcut = settings.focus_shortcut || "HWR Fokus";
  async function save() {
    const next = { ...all };
    if (text.trim()) next[lecture.uid] = text.slice(0, 5000);
    else delete next[lecture.uid];
    await updateSetting("lecture_notes", JSON.stringify(next));
    onClose();
  }
  return (
    <Modal open={open} onClose={() => void save()} title={`Notiz · ${lecture.title}`}>
      <div className="space-y-3">
        <textarea autoFocus className={cx(inputClass, "min-h-48 font-mono")} placeholder="Schnellnotiz zur Vorlesung …" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void save()}>
            Speichern
          </Button>
          {[true, false].map((on) => (
            <Button key={String(on)} variant="ghost" onClick={async () => { const err = await setFocus(on, shortcut); if (err) showToast(err); }}>
              <BellOff className="h-4 w-4" /> {on ? "Fokus an" : "Fokus aus"}
            </Button>
          ))}
        </div>
        {IS_IOS && <p className="text-xs text-slate-500">iOS: startet deinen Kurzbefehl „{shortcut}“ (bzw. „{shortcut} aus“) – z. B. mit der Aktion „Fokus festlegen“.</p>}
      </div>
    </Modal>
  );
}

/** A8: tappable room → campus, building, floor and navigation. */
export function RoomButton({ room, children }: { room: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const info = roomInfo(room);
  const campus = info.campus ? CAMPUSES[info.campus] : null;
  const maps = info.campus ? mapsLinks(info.campus) : null;
  return (
    <>
      <button className="flex items-center gap-1 hover:underline" onClick={(e) => { e.stopPropagation(); setOpen(true); }} title="Raum-Infos">
        {children}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={`Raum ${info.room}`}>
        <div className="space-y-2 text-sm" onClick={(e) => e.stopPropagation()}>
          <div className="grid grid-cols-[6rem_1fr] gap-y-1">
            <span className="text-slate-500">Campus</span>
            <span>{campus?.name ?? "unbekannt"}</span>
            <span className="text-slate-500">Haus</span>
            <span>{info.house ?? "–"}</span>
            <span className="text-slate-500">Etage</span>
            <span>{info.floor ?? "–"}</span>
            {campus && (
              <>
                <span className="text-slate-500">Adresse</span>
                <span>{campus.address}</span>
              </>
            )}
          </div>
          {maps && (
            <div className="flex flex-wrap gap-2 pt-2">
              {(IS_IOS ? [["Apple Karten", maps.apple], ["Google Maps", maps.google]] : [["Google Maps", maps.google], ["Apple Karten", maps.apple]]).map(([label, url], i) => (
                <Button key={label} variant={i === 0 ? "primary" : "ghost"} onClick={() => void openUrl(url)}>
                  <Navigation className="h-4 w-4" /> {label}
                </Button>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-400">Haus/Etage werden aus der Raumnummer abgeleitet.</p>
        </div>
      </Modal>
    </>
  );
}

/** Campus of the last on-site lecture before a gap. */
const campusBefore = (day: LectureView[], ts: number) => roomInfo([...day].reverse().find((l) => l.endTs <= ts && !l.effectiveCancelled)?.effectiveRoom ?? "").campus;

/** A6 + A7: campus change warnings (VBB, door to door) and free gaps with study/task suggestions. */
export function DayHints({ day }: { day: LectureView[] }) {
  const { settings, tasks } = useData();
  const changes = useMemo(() => commutes(day), [day]);
  const gaps = useMemo(() => freeGaps(day), [day]);
  const [pick, setPick] = useState<DragSource | null>(null);
  const blocks = useMemo(() => parseBlocks(settings.time_blocks), [settings.time_blocks]);
  const [travel, setTravel] = useState<Record<string, number>>({});
  useEffect(() => {
    let alive = true;
    const now = Date.now() / 1000;
    for (const c of changes) {
      if (c.to.startTs < now) continue;
      planCommute(c, now).then(
        (p) => alive && p && setTravel((t) => ({ ...t, [`${c.from.uid}>${c.to.uid}`]: Math.round((p.trip.arriveTs - p.trip.departTs) / 60) })),
        () => undefined,
      );
    }
    return () => {
      alive = false;
    };
  }, [changes]);
  const dayKey = day[0] ? todayKey(new Date(day[0].startTs * 1000)) : "";
  const sessions = useMemo(() => parsePlans(settings.study_plans).flatMap((p) => schedule(p, todayKey()).days.filter((d) => d.date === dayKey).flatMap((d) => d.sessions.map((s) => ({ ...s, plan: p.title, planId: p.id })))), [settings.study_plans, dayKey]);
  const dueTasks = useMemo(() => {
    const t0 = day[0]?.startTs ?? 0;
    return tasks.filter((t) => !t.submitted && t.dueTs != null && t.dueTs > t0 && t.dueTs < t0 + 7 * 86_400).sort((a, b) => (a.dueTs ?? 0) - (b.dueTs ?? 0)).slice(0, 2);
  }, [tasks, day]);
  if (!changes.length && !gaps.length) return null;
  return (
    <div className="mb-2 space-y-1.5">
      <SlotPicker session={pick} fromDay={dayKey} onClose={() => setPick(null)} />
      {changes.map((c) => {
        const t = travel[`${c.from.uid}>${c.to.uid}`];
        const gapMin = Math.round((c.to.startTs - c.from.endTs) / 60);
        const tight = gapMin < (t ?? 60);
        return (
          <div key={c.from.uid + c.to.uid} className={cx("flex items-center gap-2 rounded-xl px-3 py-2 text-xs", tight ? "bg-red-600/10 text-red-700 dark:text-red-300" : "bg-amber-400/10 text-amber-800 dark:text-amber-300")}>
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {fmtTime(c.from.endTs)} Standortwechsel {CAMPUSES[c.a].name.replace("Campus ", "")} → {CAMPUSES[c.b].name.replace("Campus ", "")}: {gapMin} min Pause, {t ? `Tür zu Tür ca. ${t} min` : "Fahrzeit meist rund eine Stunde"}
              {tight && " – das wird knapp!"}
            </span>
          </div>
        );
      })}
      {gaps.map((g) => (
        <div key={g.from} data-slot-from={g.from} data-slot-to={g.to} className="rounded-xl bg-emerald-600/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
          <div className="flex items-center gap-2 font-semibold">
            <Coffee className="h-4 w-4" /> Freistunde {fmtTime(g.from)}–{fmtTime(g.to)} ({Math.round((g.to - g.from) / 60)} min)
          </div>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {blocks.filter((b) => b.startTs < g.to && b.endTs > g.from).map((b) => (
              <span key={b.id} className="rounded-full bg-emerald-700 px-2.5 py-1 text-white">
                <Lock className="mr-1 inline h-3 w-3" /> {fmtTime(b.startTs)} {b.title}
              </span>
            ))}
            {sessions.slice(0, 2).map((s, i) => (
              <button key={i} className="rounded-full bg-white/60 px-2.5 py-1 dark:bg-white/10" onClick={() => setPick({ key: `${g.from}:${i}`, planId: s.planId, topicId: s.topicId, title: s.title, plan: s.plan, seconds: s.hours * 3600 })} title="In freie Zeit einplanen">
                <BookOpen className="mr-1 inline h-3 w-3" /> {s.title} · {s.hours} h
              </button>
            ))}
            {dueTasks.map((t) => (
              <button key={t.id} className="rounded-full bg-white/60 px-2.5 py-1 dark:bg-white/10" onClick={() => void openUrl(t.url)}>
                <CalendarClock className="mr-1 inline h-3 w-3" /> {t.name} · fällig {fmtShortDate(t.dueTs!)}
              </button>
            ))}
            <MensaHint from={g.from} to={g.to} campus={campusBefore(day, g.from)} chip="rounded-full bg-white/60 px-2.5 py-1 dark:bg-white/10" />
            {!sessions.length && !dueTasks.length && <span>Nichts fällig – Zeit für eine Pause.</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A9: upcoming exams, presentations and Moodle deadlines above the grid. */
export function MilestoneBar({ fromTs }: { fromTs: number }) {
  const { tasks, settings } = useData();
  const [exams, setExams] = useState<Exam[]>([]);
  useEffect(() => {
    api.exams().then(setExams, () => setExams([]));
  }, []);
  const items = useMemo(() => {
    const to = fromTs + 21 * 86_400;
    const out: Array<{ ts: number; label: string; tone: string; run: () => void }> = [];
    for (const e of exams) {
      const ts = e.exam_date ? Date.parse(`${e.exam_date}T09:00:00`) / 1000 : NaN;
      if (ts >= fromTs - 86_400 && ts < to && e.grade == null) out.push({ ts, label: `${/präsent/i.test(e.exam_kind) ? "Präsentation" : "Prüfung"}: ${e.module}`, tone: "bg-red-600/10 text-red-700 dark:text-red-300", run: () => goTo("study") });
    }
    for (const t of tasks) if (!t.submitted && t.dueTs && t.dueTs >= fromTs && t.dueTs < to) out.push({ ts: t.dueTs, label: `${t.name}`, tone: "bg-amber-400/15 text-amber-800 dark:text-amber-300", run: () => goTo("tasks") });
    const dual = parseDual(settings.dual_mode);
    for (let d = 0; d < 21; d++) {
      const key = todayKey(new Date((fromTs + d * 86_400) * 1000));
      for (const x of deadlinesOn(dual, key)) out.push({ ts: fromTs + d * 86_400, label: `Abgabe: ${x.title}`, tone: "bg-red-600/10 text-red-700 dark:text-red-300", run: () => goTo("settings") });
    }
    return out.sort((a, b) => a.ts - b.ts).slice(0, 8);
  }, [exams, tasks, settings.dual_mode, fromTs]);
  if (!items.length) return null;
  return (
    <div className="mb-3 flex gap-1.5 overflow-x-auto pb-1">
      {items.map((m, i) => (
        <button key={i} onClick={m.run} className={cx("flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium", m.tone)} title={m.label}>
          <span className="tabular-nums">{fmtShortDate(m.ts)}</span> <span className="max-w-[14rem] truncate">{m.label}</span>
        </button>
      ))}
    </div>
  );
}
