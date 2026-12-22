import {
  ArrowDown,
  ArrowUp,
  BookOpenCheck,
  CalendarPlus,
  CalendarRange,
  CheckSquare,
  CirclePlay,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Square,
  Star,
  Target,
  Timer,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useStudyTimer } from "../components/ContinueCard";
import { SlotPicker } from "../components/TimeBlocks";
import type { DragSource } from "../lib/blockDrag";
import { addMinutes } from "../lib/studyLog";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, Modal, Segmented, cx, inputClass } from "../components/ui";
import type { Exam, FileItem } from "../core/types";
import { saveBlob } from "../core/files";
import { api, errorMessage } from "../lib/api";
import { loadDocTexts } from "../lib/docText";
import { autoTopics, parseAiTopics, topicsFromAi } from "../lib/docTopics";
import { openUrl } from "../lib/open";
import { useCompactLayout } from "../lib/platform";
import { useSwipePager } from "../lib/swipe";
import { useData } from "../lib/store";
import {
  addDaysKey,
  aiPlanTopics,
  daysBetween,
  fmtHours,
  newId,
  parsePlans,
  planIcs,
  schedule,
  todayKey,
  topicsFromGroups,
  topicsFromLines,
  type StudyPlan,
  type StudyTopic,
  type VideoLink,
} from "../lib/studyPlan";
import { aiVideos, findVideos } from "../lib/videos";

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const dayFmt = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "UTC" });
const fmtDay = (key: string) => dayFmt.format(new Date(`${key}T12:00:00Z`));

type TopicSource = "unterlagen" | "ki" | "manuell";

interface PlanDraft {
  id: string | null;
  courseId: number | null;
  title: string;
  examDate: string;
  startDate: string;
  hoursPerDay: number;
  studyDays: number[];
  reviewDays: number;
  focus: string;
  source: TopicSource;
  manualTopics: string;
  regenerate: boolean;
}

function draftFrom(plan: StudyPlan | null): PlanDraft {
  const today = todayKey();
  return plan
    ? {
        id: plan.id,
        courseId: plan.courseId,
        title: plan.title,
        examDate: plan.examDate,
        startDate: plan.startDate,
        hoursPerDay: plan.hoursPerDay,
        studyDays: plan.studyDays,
        reviewDays: plan.reviewDays,
        focus: plan.topics.filter((t) => t.focus).map((t) => t.title).join(", "),
        source: plan.mode,
        manualTopics: plan.topics.map((t) => `${t.title}; ${t.hours}`).join("\n"),
        regenerate: false,
      }
    : {
        id: null,
        courseId: null,
        title: "",
        examDate: addDaysKey(today, 28),
        startDate: today,
        hoursPerDay: 2,
        studyDays: [0, 1, 2, 3, 4, 5],
        reviewDays: 2,
        focus: "",
        source: "unterlagen",
        manualTopics: "",
        regenerate: true,
      };
}

function VideoChips({ videos }: { videos: VideoLink[] }) {
  if (videos.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {videos.map((v) => (
        <button
          key={v.url}
          onClick={() => openUrl(v.url)}
          title={v.channel ? `${v.title} – ${v.channel}` : v.title}
          className={cx(
            "flex max-w-full items-center gap-1.5 rounded-xl px-2 py-1 text-left text-xs transition",
            v.source === "suche" ? "bg-slate-900/5 text-slate-600 hover:bg-slate-900/10 dark:bg-white/5 dark:text-neutral-300" : "bg-red-500/10 text-red-800 hover:bg-red-500/15 dark:text-red-200",
          )}
        >
          {v.thumbnail ? <img src={v.thumbnail} alt="" className="h-6 w-10 shrink-0 rounded object-cover" loading="lazy" /> : v.source === "suche" ? <Search className="h-3.5 w-3.5 shrink-0" /> : <CirclePlay className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{v.title}</span>
          {v.source !== "suche" && <span className="shrink-0 opacity-60">{v.source === "studyflix" ? "Studyflix" : "YouTube"}</span>}
          {v.duration && <span className="shrink-0 opacity-60">{v.duration}</span>}
        </button>
      ))}
    </div>
  );
}

export default function StudyPlanView() {
  const { files, settings, updateSetting, showToast } = useData();
  const compact = useCompactLayout();
  const plans = useMemo(() => parsePlans(settings.study_plans), [settings.study_plans]);
  const aiOn = (settings.ai_mode ?? "off") !== "off";
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  const [creating, setCreating] = useState(false);
  const [exams, setExams] = useState<Exam[]>([]);
  const [videoBusy, setVideoBusy] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<"themen" | "zeitplan">("themen");
  const [newTopic, setNewTopic] = useState("");
  const [pick, setPick] = useState<DragSource | null>(null);
  const timer = useStudyTimer();

  useEffect(() => {
    api.exams().then(setExams).catch(() => undefined);
  }, []);

  const active = plans.find((p) => p.id === activeId) ?? plans[0] ?? null;
  const tabPager = useSwipePager(
    useCallback((dir: 1 | -1) => {
      const next = dir > 0 ? "zeitplan" : "themen";
      if (next === mobileTab) return false;
      setMobileTab(next);
    }, [mobileTab]),
    compact,
  );
  const today = todayKey();
  const result = useMemo(() => (active ? schedule(active, today) : null), [active, today]);

  const courses = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of files) map.set(f.courseId, f.courseName);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "de"));
  }, [files]);

  async function savePlans(next: StudyPlan[]) {
    try {
      await updateSetting("study_plans", next.length ? JSON.stringify(next) : "");
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  const updatePlan = (p: StudyPlan) => savePlans(plans.map((x) => (x.id === p.id ? p : x)));
  const updateTopic = (p: StudyPlan, t: StudyTopic) => updatePlan({ ...p, topics: p.topics.map((x) => (x.id === t.id ? t : x)) });

  // ---------------------------------------------------------------- create / edit

  async function submit() {
    if (!draft) return;
    const courseFiles: FileItem[] = draft.courseId != null ? files.filter((f) => f.courseId === draft.courseId) : [];
    const courseName = draft.courseId != null ? (courses.find(([id]) => id === draft.courseId)?.[1] ?? "") : "";
    const title = draft.title.trim() || courseName || "Lernplan";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.examDate)) return showToast("Bitte einen Prüfungstermin wählen.");
    if (draft.studyDays.length === 0) return showToast("Bitte mindestens einen Lerntag auswählen.");
    const focus = draft.focus.split(/[,;\n]/).map((f) => f.trim()).filter(Boolean);
    const existing = draft.id ? plans.find((p) => p.id === draft.id) : null;
    const base: StudyPlan = {
      id: draft.id ?? newId("p"),
      courseId: draft.courseId,
      courseName,
      title,
      examDate: draft.examDate,
      startDate: draft.startDate || today,
      hoursPerDay: Math.min(16, Math.max(0.5, draft.hoursPerDay)),
      studyDays: [...draft.studyDays].sort(),
      reviewDays: Math.min(10, Math.max(0, draft.reviewDays)),
      topics: existing?.topics ?? [],
      createdAt: existing?.createdAt ?? Date.now(),
      mode: draft.source,
      note: existing?.note,
    };

    setCreating(true);
    try {
      if (!existing || draft.regenerate) {
        if (draft.source === "manuell") {
          base.topics = topicsFromLines(draft.manualTopics);
          if (base.topics.length === 0) throw new Error("Bitte mindestens ein Thema eingeben (ein Thema pro Zeile).");
          const lc = focus.map((f) => f.toLowerCase());
          base.topics = base.topics.map((t) => ({ ...t, focus: lc.some((f) => t.title.toLowerCase().includes(f)) }));
        } else if (draft.source === "unterlagen") {
          if (courseFiles.length === 0) throw new Error("Für diesen Kurs gibt es keine Unterlagen – wähle „Manuell“ oder „Mit KI“.");
          const texts = await loadDocTexts();
          const aiEntry = parseAiTopics(settings.doc_topics_ai)[draft.courseId!];
          const groups = aiEntry ? topicsFromAi(aiEntry, courseFiles) : autoTopics(courseFiles, texts);
          base.topics = topicsFromGroups(groups, courseFiles, texts, focus);
          base.note = "Themen aus den Kursunterlagen; Zeitbedarf aus Seiten-/Folienzahl geschätzt.";
        } else {
          const texts = await loadDocTexts();
          const learningDays = Math.round(schedule({ ...base, topics: [] }, today).availableHours / base.hoursPerDay);
          const r = await aiPlanTopics(
            { courseName: courseName || title, examDate: base.examDate, startDate: base.startDate, hoursPerDay: base.hoursPerDay, learningDays, focus },
            courseFiles,
            texts,
          );
          base.topics = r.topics;
          base.note = r.note;
        }
      }
      const next = existing ? plans.map((p) => (p.id === base.id ? base : p)) : [...plans, base];
      await savePlans(next);
      setActiveId(base.id);
      setDraft(null);
      showToast(existing ? "Lernplan aktualisiert" : `Lernplan mit ${base.topics.length} Themen erstellt`);
      if (!existing || draft.regenerate) void fetchVideos(base, base.topics, next);
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setCreating(false);
    }
  }

  // ---------------------------------------------------------------- videos

  async function fetchVideos(plan: StudyPlan, topics: StudyTopic[], allPlans: StudyPlan[] = plans) {
    setVideoBusy(topics.length === 1 ? topics[0].id : "all");
    const updated = new Map<string, VideoLink[]>();
    const errors = new Set<string>();
    for (const t of topics) {
      const { videos, errors: errs } = await findVideos(t.query || t.title);
      errs.forEach((e) => errors.add(e));
      const ai = t.videos.filter((v) => v.source !== "suche");
      const merged = [...ai, ...videos].filter((v, i, arr) => arr.findIndex((x) => x.url === v.url) === i).slice(0, 6);
      updated.set(t.id, merged);
    }
    const fresh = allPlans.find((p) => p.id === plan.id) ?? plan;
    const next = { ...fresh, topics: fresh.topics.map((t) => (updated.has(t.id) ? { ...t, videos: updated.get(t.id)! } : t)) };
    await savePlans(allPlans.map((p) => (p.id === plan.id ? next : p)));
    setVideoBusy(null);
    if (errors.size) showToast([...errors][0]);
  }

  async function fetchAiVideos(plan: StudyPlan) {
    setVideoBusy("ai");
    try {
      const open = plan.topics.filter((t) => !t.done);
      const found = await aiVideos(open);
      const next = {
        ...plan,
        topics: plan.topics.map((t) => {
          const v = found.get(t.id);
          if (!v || v.length === 0) return t;
          return { ...t, videos: [...v, ...t.videos].filter((x, i, arr) => arr.findIndex((y) => y.url === x.url) === i).slice(0, 6) };
        }),
      };
      await updatePlan(next);
      const n = [...found.values()].reduce((s, v) => s + v.length, 0);
      showToast(n ? `${n} Video(s) per KI-Websuche gefunden` : "Die KI-Websuche hat keine passenden Videos gefunden");
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setVideoBusy(null);
    }
  }

  // ---------------------------------------------------------------- topic editing

  function moveTopic(p: StudyPlan, id: string, dir: -1 | 1) {
    const i = p.topics.findIndex((t) => t.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= p.topics.length) return;
    const topics = [...p.topics];
    [topics[i], topics[j]] = [topics[j], topics[i]];
    void updatePlan({ ...p, topics });
  }

  function addTopic(p: StudyPlan) {
    const parsed = topicsFromLines(newTopic);
    if (parsed.length === 0) return;
    setNewTopic("");
    void updatePlan({ ...p, topics: [...p.topics, ...parsed] });
    void fetchVideos(p, parsed, plans.map((x) => (x.id === p.id ? { ...p, topics: [...p.topics, ...parsed] } : x)));
  }

  async function exportIcs(p: StudyPlan) {
    if (!result) return;
    try {
      const r = await saveBlob(new Blob([planIcs(p, result)], { type: "text/calendar" }), `Lernplan-${p.title}.ics`, "Kalender");
      if (r) showToast(r.message);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  function remove(p: StudyPlan) {
    if (!window.confirm(`Lernplan „${p.title}“ löschen?`)) return;
    void savePlans(plans.filter((x) => x.id !== p.id));
    setActiveId(null);
  }

  // ---------------------------------------------------------------- render

  const fileName = new Map(files.map((f) => [f.id, f.filename]));
  const form = draft && (
    <Modal open onClose={() => !creating && setDraft(null)} title={draft.id ? "Lernplan bearbeiten" : "Neuer Lernplan"} wide>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Kurs</span>
            <select
              className={inputClass}
              value={draft.courseId ?? ""}
              onChange={(e) => {
                const id = e.target.value ? Number(e.target.value) : null;
                const name = courses.find(([cid]) => cid === id)?.[1] ?? "";
                const exam = exams.find((x) => x.exam_date && name && (name.toLowerCase().includes(x.module.toLowerCase()) || x.module.toLowerCase().includes(name.toLowerCase())));
                setDraft({ ...draft, courseId: id, title: draft.title || name, examDate: exam?.exam_date ?? draft.examDate });
              }}
            >
              <option value="">Ohne Kurs (manuelle Themen)</option>
              {courses.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Titel</span>
            <input className={inputClass} value={draft.title} placeholder="z. B. Mikroökonomie Klausur" onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Prüfungstermin / Zieldatum</span>
            <input type="date" className={inputClass} value={draft.examDate} min={addDaysKey(today, 1)} onChange={(e) => setDraft({ ...draft, examDate: e.target.value })} />
            {exams.some((x) => x.exam_date && x.exam_date > today) && (
              <select
                className={cx(inputClass, "mt-1.5 text-xs")}
                value=""
                onChange={(e) => {
                  const ex = exams.find((x) => String(x.id) === e.target.value);
                  if (ex?.exam_date) setDraft({ ...draft, examDate: ex.exam_date, title: draft.title || ex.module });
                }}
              >
                <option value="">Aus „Prüfungen“ übernehmen …</option>
                {exams
                  .filter((x) => x.exam_date && x.exam_date > today)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.module} – {x.exam_date}
                    </option>
                  ))}
              </select>
            )}
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Lernbeginn</span>
            <input type="date" className={inputClass} value={draft.startDate} onChange={(e) => setDraft({ ...draft, startDate: e.target.value })} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Lernzeit pro Tag (Stunden)</span>
            <input
              type="number"
              inputMode="decimal"
              min={0.5}
              max={16}
              step={0.5}
              className={inputClass}
              value={draft.hoursPerDay}
              onChange={(e) => setDraft({ ...draft, hoursPerDay: Number(e.target.value) || 0 })}
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Wiederholungstage vor der Prüfung</span>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={10}
              className={inputClass}
              value={draft.reviewDays}
              onChange={(e) => setDraft({ ...draft, reviewDays: Number(e.target.value) || 0 })}
            />
          </label>
        </div>

        <div>
          <div className="mb-1.5 text-xs font-medium text-slate-600 dark:text-neutral-300">Lerntage</div>
          <div className="grid grid-cols-7 gap-1">
            {WEEKDAYS.map((d, i) => {
              const on = draft.studyDays.includes(i);
              return (
                <button
                  key={d}
                  onClick={() => setDraft({ ...draft, studyDays: on ? draft.studyDays.filter((x) => x !== i) : [...draft.studyDays, i] })}
                  className={cx("h-9 min-w-0 rounded-xl text-sm font-medium", on ? "bg-blue-600 text-white" : "bg-slate-900/5 dark:bg-white/10")}
                >
                  {d}
                </button>
              );
            })}
          </div>
        </div>

        <label className="block">
          <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-neutral-300">Schwerpunkt-Themen (optional, mit Komma getrennt)</span>
          <input className={inputClass} placeholder="z. B. Elastizitäten, Marktformen" value={draft.focus} onChange={(e) => setDraft({ ...draft, focus: e.target.value })} />
          <span className="mt-1 block text-[11px] text-slate-500">Schwerpunkte bekommen 50 % mehr Lernzeit und werden zuerst wiederholt.</span>
        </label>

        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-600 dark:text-neutral-300">Themen</div>
          {draft.id && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={draft.regenerate} onChange={(e) => setDraft({ ...draft, regenerate: e.target.checked })} />
              Themen neu erstellen (sonst bleiben die bisherigen Themen erhalten)
            </label>
          )}
          {(!draft.id || draft.regenerate) && (
            <>
              <Segmented<TopicSource>
                value={draft.source}
                onChange={(v) => setDraft({ ...draft, source: v })}
                options={[
                  { value: "unterlagen", label: "Aus Kursunterlagen" },
                  ...(aiOn ? [{ value: "ki" as TopicSource, label: "Mit KI" }] : []),
                  { value: "manuell", label: "Manuell" },
                ]}
              />
              {draft.source === "unterlagen" && (
                <p className="text-xs text-slate-500 dark:text-neutral-400">
                  Nutzt die Themen aus „Dokumente“. Tipp: Dort vorher „Inhalte analysieren“, dann wird der Zeitbedarf aus Seiten- und Folienzahl geschätzt.
                </p>
              )}
              {draft.source === "ki" && (
                <p className="text-xs text-slate-500 dark:text-neutral-400">
                  Claude leitet aus Titeln, Überschriften und Textauszügen der Unterlagen die Lernthemen mit Zeitbedarf und Suchbegriffen ab.
                </p>
              )}
              {draft.source === "manuell" && (
                <textarea
                  className={cx(inputClass, "min-h-32 font-mono text-xs")}
                  placeholder={"Ein Thema pro Zeile, optional mit Stunden:\nElastizitäten; 3\nMarktformen (2h)\nKostenrechnung"}
                  value={draft.manualTopics}
                  onChange={(e) => setDraft({ ...draft, manualTopics: e.target.value })}
                />
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDraft(null)} disabled={creating}>
            Abbrechen
          </Button>
          <Button variant="primary" onClick={submit} disabled={creating}>
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : draft.source === "ki" && (!draft.id || draft.regenerate) ? <Sparkles className="h-4 w-4" /> : <Target className="h-4 w-4" />}
            {draft.id ? "Speichern" : "Lernplan erstellen"}
          </Button>
        </div>
      </div>
    </Modal>
  );

  if (plans.length === 0) {
    return (
      <div className="animate-fade-up">
        <Card>
          <EmptyState
            icon={<BookOpenCheck className="h-8 w-8" />}
            title="Noch kein Lernplan"
            text="Wähle Kurs, Prüfungstermin und Lernzeit – die HWR App verteilt die Themen aus deinen Unterlagen (oder per KI) auf die Tage bis zur Prüfung und verlinkt passende Lernvideos."
            action={
              <Button variant="primary" onClick={() => setDraft(draftFrom(null))}>
                <Plus className="h-4 w-4" /> Lernplan erstellen
              </Button>
            }
          />
        </Card>
        {form}
      </div>
    );
  }

  const p = active!;
  const r = result!;
  const daysLeft = daysBetween(today, p.examDate);
  const doneCount = p.topics.filter((t) => t.done).length;
  const topicHours = new Map<string, number>();
  for (const d of r.days) for (const s of d.sessions) if (s.topicId && s.kind === "lernen") topicHours.set(s.topicId, (topicHours.get(s.topicId) ?? 0) + s.hours);
  const firstDay = new Map<string, string>();
  for (const d of r.days) for (const s of d.sessions) if (s.topicId && s.kind === "lernen" && !firstDay.has(s.topicId)) firstDay.set(s.topicId, d.date);

  const topicsPanel = (
    <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <span className="text-sm font-semibold">Themen</span>
        <span className="text-xs text-slate-500">
          {doneCount}/{p.topics.length} erledigt
        </span>
        <div className="flex-1" />
        <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={() => fetchVideos(p, p.topics.filter((t) => !t.done))} disabled={videoBusy != null}>
          {videoBusy === "all" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CirclePlay className="h-3.5 w-3.5" />} Videos suchen
        </Button>
        {aiOn && (
          <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={() => fetchAiVideos(p)} disabled={videoBusy != null} title="Claude sucht auf YouTube und Studyflix">
            {videoBusy === "ai" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} KI-Websuche
          </Button>
        )}
      </div>
      {p.topics.map((t, i) => (
        <div key={t.id} className={cx("px-4 py-3", t.done && "opacity-60")}>
          <div className="flex items-start gap-2">
            <button
              onClick={() => {
                void updateTopic(p, { ...t, done: !t.done });
                // Finished topic counts as learning time (statistics / streaks); undo removes it again.
                void updateSetting("study_log", addMinutes(settings.study_log, (t.done ? -1 : 1) * Math.max(0, t.hours * 60 - (t.timedMin ?? 0))));
              }}
              className="mt-0.5 text-slate-400"
              aria-label="Erledigt"
            >
              {t.done ? <CheckSquare className="h-4 w-4 text-green-600" /> : <Square className="h-4 w-4" />}
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  className={cx("text-left text-sm font-medium", t.done && "line-through")}
                  onClick={() => {
                    const title = window.prompt("Thema umbenennen:", t.title)?.trim();
                    if (title) void updateTopic(p, { ...t, title, query: t.query === t.title ? title : t.query });
                  }}
                >
                  {t.title}
                </button>
                {t.focus && <Badge tone="amber">Schwerpunkt</Badge>}
                {firstDay.get(t.id) && <span className="text-[11px] text-slate-500">ab {fmtDay(firstDay.get(t.id)!)}</span>}
              </div>
              {t.subtopics.length > 0 && <div className="mt-0.5 text-xs text-slate-500 dark:text-neutral-400">{t.subtopics.join(" · ")}</div>}
              {t.fileIds.length > 0 && (
                <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-slate-400">
                  {t.fileIds.slice(0, 4).map((id) => (
                    <span key={id} className="inline-flex items-center gap-0.5">
                      <FileText className="h-3 w-3" /> {fileName.get(id) ?? "Datei"}
                    </span>
                  ))}
                  {t.fileIds.length > 4 && <span>+{t.fileIds.length - 4}</span>}
                </div>
              )}
              <VideoChips videos={t.videos} />
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <label className="flex items-center gap-1 text-xs text-slate-500">
                <input
                  type="number"
                  min={0.5}
                  max={60}
                  step={0.5}
                  className="w-14 rounded-lg border border-slate-900/10 bg-transparent px-1.5 py-0.5 text-right text-xs dark:border-white/10"
                  value={t.hours}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (v > 0) void updateTopic(p, { ...t, hours: v });
                  }}
                />
                Std
              </label>
              <div className="flex items-center">
                <button className="rounded p-1 text-slate-400 hover:text-amber-500" title="Schwerpunkt" onClick={() => updateTopic(p, { ...t, focus: !t.focus })}>
                  <Star className={cx("h-3.5 w-3.5", t.focus && "fill-amber-400 text-amber-500")} />
                </button>
                <button className="rounded p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30" disabled={i === 0} onClick={() => moveTopic(p, t.id, -1)} title="Nach oben">
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button className="rounded p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30" disabled={i === p.topics.length - 1} onClick={() => moveTopic(p, t.id, 1)} title="Nach unten">
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button className={cx("rounded p-1 hover:text-blue-600", timer.isOn(p.id, t.id) ? "text-green-600" : "text-slate-400")} title={timer.isOn(p.id, t.id) ? "Lern-Timer stoppen" : "Lern-Timer starten"} onClick={() => void timer.toggle({ planId: p.id, topicId: t.id, title: t.title })}>
                  <Timer className="h-3.5 w-3.5" />
                </button>
                <button className="rounded p-1 text-slate-400 hover:text-blue-600" title="Videos suchen" onClick={() => fetchVideos(p, [t])} disabled={videoBusy != null}>
                  {videoBusy === t.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CirclePlay className="h-3.5 w-3.5" />}
                </button>
                <button className="rounded p-1 text-slate-400 hover:text-red-600" title="Thema löschen" onClick={() => updatePlan({ ...p, topics: p.topics.filter((x) => x.id !== t.id) })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      ))}
      <div className="flex gap-2 px-4 py-3">
        <input
          className={inputClass}
          placeholder="Thema hinzufügen, z. B. „Kostenrechnung; 2“"
          value={newTopic}
          onChange={(e) => setNewTopic(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addTopic(p)}
        />
        <Button onClick={() => addTopic(p)} disabled={!newTopic.trim()}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
    </Card>
  );

  const schedulePanel = (
    <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
      <div className="flex items-center gap-2 px-4 py-3">
        <CalendarRange className="h-4 w-4 text-slate-500" />
        <span className="text-sm font-semibold">Zeitplan</span>
        <span className="text-xs text-slate-500">{r.days.length} Tage</span>
      </div>
      {r.days.length === 0 && <div className="px-4 py-3 text-sm text-slate-500">{r.warning}</div>}
      {r.days.map((d) => (
        <div key={d.date} className={cx("flex gap-3 px-4 py-2.5", d.date === today && "bg-blue-600/[0.06]")}>
          <div className={cx("w-20 shrink-0 text-xs font-semibold tabular-nums", d.date === today ? "text-blue-600" : "text-slate-500")}>
            {fmtDay(d.date)}
            {d.date === today && <div className="font-normal">heute</div>}
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            {d.sessions.map((s, i) => (
              <div key={i} className="flex items-baseline gap-2 text-sm">
                <span className="w-14 shrink-0 text-xs tabular-nums text-slate-500">{fmtHours(s.hours)}</span>
                <span title={s.title} className={cx("min-w-0 truncate", s.kind === "wiederholung" && "text-purple-700 dark:text-purple-300", s.kind === "puffer" && "text-slate-400")}>{s.title}</span>
                {s.kind !== "puffer" && (
                  <button className="ml-auto shrink-0 self-center rounded-lg p-1 text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/10" aria-label={`${s.title} im Stundenplan einplanen`} title="Im Stundenplan einplanen" onClick={() => setPick({ key: `${d.date}:${i}`, planId: p.id, topicId: s.topicId, title: s.title, plan: p.title, seconds: s.hours * 3600 })}>
                    <CalendarPlus className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="px-4 py-2.5 text-xs text-slate-500">
        {fmtDay(p.examDate)}: <b>Prüfung</b>
      </div>
    </Card>
  );

  return (
    <div className="animate-fade-up space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {plans.length > 1 && (
          <select className={cx(inputClass, "w-auto")} value={p.id} onChange={(e) => setActiveId(e.target.value)}>
            {plans.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
        )}
        <div className="flex-1" />
        <Button variant="primary" onClick={() => setDraft(draftFrom(null))}>
          <Plus className="h-4 w-4" /> Neuer Plan
        </Button>
      </div>

      <Card className="p-4">
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-start sm:gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{p.title}</h2>
              <Badge tone={p.mode === "ki" ? "purple" : "slate"}>{p.mode === "ki" ? "KI" : p.mode === "unterlagen" ? "Aus Unterlagen" : "Manuell"}</Badge>
            </div>
            <div className="mt-0.5 text-sm text-slate-500 dark:text-neutral-400">
              {p.courseName && `${p.courseName} · `}Prüfung {fmtDay(p.examDate)}
              {daysLeft > 0 ? ` · noch ${daysLeft} Tag${daysLeft === 1 ? "" : "e"}` : ""} · {fmtHours(p.hoursPerDay)}/Tag
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-neutral-300">
              <span>
                Geplant: <b>{fmtHours(r.neededHours)}</b>
              </span>
              <span>
                Verfügbar: <b>{fmtHours(r.availableHours)}</b>
              </span>
              <span>
                Fortschritt: <b>{p.topics.length ? Math.round((doneCount / p.topics.length) * 100) : 0} %</b>
              </span>
              {r.finishDate && (
                <span>
                  Stoff durch am <b>{fmtDay(r.finishDate)}</b>
                  {r.freeDays > 0 && ` · danach ${r.freeDays} freie Lerntag${r.freeDays === 1 ? "" : "e"} als Reserve`}
                </span>
              )}
            </div>
            {p.note && <div className="mt-2 text-xs text-slate-500 dark:text-neutral-400">{p.note}</div>}
          </div>
          <div className="flex justify-end gap-1">
            <Button variant="ghost" onClick={() => setDraft(draftFrom(p))} title="Bearbeiten">
              <Pencil className="h-4 w-4" />
            </Button>
            <Button variant="ghost" onClick={() => exportIcs(p)} title="Als Kalender (.ics) exportieren">
              <CalendarPlus className="h-4 w-4" />
            </Button>
            <Button variant="ghost" onClick={() => remove(p)} title="Löschen">
              <Trash2 className="h-4 w-4 text-red-600" />
            </Button>
          </div>
        </div>
        {r.warning && (
          <div className="mt-3 flex gap-2 rounded-xl bg-amber-400/10 p-2.5 text-xs text-amber-900 dark:text-amber-200">
            <TriangleAlert className="h-4 w-4 shrink-0" /> {r.warning}
          </div>
        )}
      </Card>

      {compact ? (
        <>
          <Segmented<"themen" | "zeitplan">
            value={mobileTab}
            onChange={setMobileTab}
            options={[
              { value: "themen", label: "Themen", count: p.topics.length },
              { value: "zeitplan", label: "Zeitplan", count: r.days.length },
            ]}
          />
          <div ref={tabPager.ref} style={tabPager.style} {...tabPager.handlers}>
            {mobileTab === "themen" ? topicsPanel : schedulePanel}
          </div>
        </>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {topicsPanel}
          {schedulePanel}
        </div>
      )}
      {form}
      <SlotPicker session={pick} fromDay={today} onClose={() => setPick(null)} />
    </div>
  );
}
