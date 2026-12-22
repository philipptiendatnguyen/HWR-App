import { BarChart3, Brain, Download, Flame, Loader2, Play, Plus, RotateCcw, Sparkles, Timer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, SectionTitle, Segmented, cx, inputClass } from "../components/ui";
import { attendanceStats, type Presence } from "../core/campus";
import { db } from "../core/db";
import { parseJsonMap } from "../core/lectureEdits";
import { transport } from "../core/transport";
import type { Exam } from "../core/types";
import { api, errorMessage } from "../lib/api";
import { ankiCsv, localAi, quizletTsv, runCopilot, toQuestions, type CopilotResult } from "../lib/copilot";
import { analyzeFiles, extractKind, loadDocTexts } from "../lib/docText";
import { gradeStats } from "../lib/grades";
import { COPILOT_FILE_KEY } from "../lib/nav";
import { parsePdfMarks } from "../lib/pdfMarks";
import { bankRate, isCorrect, mergeBank, parseBank, type Question, type Response } from "../lib/quiz";
import { useData } from "../lib/store";
import { addMinutes, parseLog, streak } from "../lib/studyLog";
import { addDaysKey, parsePlans, todayKey } from "../lib/studyPlan";

type Tab = "copilot" | "trainer" | "stats";

export default function Learn() {
  const [tab, setTab] = useState<Tab>(() => (sessionStorage.getItem(COPILOT_FILE_KEY) ? "copilot" : "trainer"));
  return (
    <div className="animate-fade-up space-y-3">
      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: "copilot", label: "KI-Copilot" },
          { value: "trainer", label: "Probeklausur" },
          { value: "stats", label: "Statistik" },
        ]}
      />
      {tab === "copilot" && <Copilot />}
      {tab === "trainer" && <Trainer />}
      {tab === "stats" && <Stats />}
    </div>
  );
}

// ------------------------------------------------------------------ copilot

function Copilot() {
  const { files, settings, updateSetting, showToast } = useData();
  const scripts = useMemo(() => files.filter((f) => extractKind(f) !== null).sort((a, b) => a.courseName.localeCompare(b.courseName) || a.filename.localeCompare(b.filename)), [files]);
  const [fileId, setFileId] = useState(() => sessionStorage.getItem(COPILOT_FILE_KEY) ?? "");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<CopilotResult | null>(null);
  const file = scripts.find((f) => f.id === fileId);
  useEffect(() => sessionStorage.removeItem(COPILOT_FILE_KEY), []);

  const weak = useMemo(
    () => parsePlans(settings.study_plans).filter((p) => file && p.courseId === file.courseId).flatMap((p) => p.topics.filter((t) => t.focus && !t.done).map((t) => t.title)),
    [settings.study_plans, file],
  );

  async function run() {
    if (!file) return;
    setBusy(true);
    setRes(null);
    try {
      let row = (await loadDocTexts()).get(file.id);
      if (!row?.pageTexts?.length) {
        if (!file.cachedTs) await api.downloadFile(file.id);
        await analyzeFiles([{ ...file, cachedTs: file.cachedTs ?? Date.now() / 1000 }]);
        row = (await loadDocTexts()).get(file.id);
      }
      const text = row?.pageTexts?.map((t, i) => `[Seite ${i + 1}]\n${t}`).join("\n\n") ?? row?.excerpt ?? "";
      setRes(await runCopilot(file.filename, text, weak, localAi(settings.ai_local)));
    } catch (e) {
      showToast(`Copilot: ${errorMessage(e)}`);
    } finally {
      setBusy(false);
    }
  }

  async function toTrainer() {
    if (!res || !file) return;
    const add = toQuestions(res, file.courseName, file.id);
    await updateSetting("quiz_bank", JSON.stringify(mergeBank(parseBank(settings.quiz_bank), add)));
    showToast(`${add.length} Fragen im Probeklausur-Trainer`);
  }

  return (
    <Card className="space-y-3 p-4">
      <SectionTitle>Skript-Copilot</SectionTitle>
      <select className={inputClass} value={fileId} onChange={(e) => setFileId(e.target.value)}>
        <option value="">Skript wählen …</option>
        {scripts.map((f) => (
          <option key={f.id} value={f.id}>
            {f.courseName} – {f.filename}
          </option>
        ))}
      </select>
      {weak.length > 0 && <p className="text-xs text-slate-400">Schwachpunkte aus dem Lernplan: {weak.join(", ")}</p>}
      <p className="text-xs text-slate-500">
        {localAi(settings.ai_local) ? `Lokal über Ollama (${localAi(settings.ai_local)!.model}) – das Skript verlässt das Gerät nicht.` : "Über die KI aus Einstellungen › KI. Für lokale Verarbeitung Ollama unter Einstellungen › KI eintragen."}
      </p>
      <Button variant="primary" onClick={run} disabled={!file || busy}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Zusammenfassung, Fragen & Karteikarten
      </Button>
      {res && (
        <div className="space-y-4">
          <div className="space-y-2">
            {res.summary.map((s, i) => (
              <div key={i}>
                <div className="font-medium">{s.heading}</div>
                <ul className="list-disc pl-5 text-sm text-slate-700 dark:text-slate-300">
                  {s.points.map((p, j) => (
                    <li key={j}>{p}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={toTrainer}>
              <Brain className="h-4 w-4" /> {res.questions.length} Fragen in den Trainer
            </Button>
            <Button onClick={() => void api.saveText(ankiCsv(res.cards), `${file?.filename ?? "Karten"}-anki.csv`, "text/csv")}>
              <Download className="h-4 w-4" /> Anki (.csv)
            </Button>
            <Button onClick={() => void api.saveText(quizletTsv(res.cards), `${file?.filename ?? "Karten"}-quizlet.txt`, "text/plain")}>
              <Download className="h-4 w-4" /> Quizlet (.txt)
            </Button>
          </div>
          <details>
            <summary className="cursor-pointer text-sm text-slate-700 dark:text-slate-300">{res.cards.length} Karteikarten</summary>
            <ul className="mt-2 divide-y divide-slate-900/5 dark:divide-white/5 text-sm">
              {res.cards.map((c, i) => (
                <li key={i} className="py-1.5">
                  <b>{c.front}</b> – {c.back}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------ trainer

function QuestionImage({ url }: { url: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let u: string | null = null;
    void db.blobs.get(`quizimg:${url}`).then((b) => b && setSrc((u = URL.createObjectURL(b.data))));
    return () => void (u && URL.revokeObjectURL(u));
  }, [url]);
  return src ? <img src={src} alt="" className="my-2 max-h-64 rounded" /> : null;
}

function AnswerInput({ q, value, onChange, done }: { q: Question; value: Response; onChange: (r: Response) => void; done: boolean }) {
  if (q.type === "single" || q.type === "tf" || q.type === "multi")
    return (
      <div className="space-y-1">
        {q.options.map((o, i) => {
          const sel = (value as number[]).includes(i);
          const right = (q.answer as number[]).includes(i);
          return (
            <label key={i} className={cx("flex items-start gap-2 rounded-lg px-2 py-1.5 text-sm", done && right && "bg-green-500/15", done && sel && !right && "bg-red-500/15")}>
              <input
                type={q.type === "multi" ? "checkbox" : "radio"}
                disabled={done}
                checked={sel}
                onChange={() => onChange(q.type === "multi" ? (sel ? (value as number[]).filter((x) => x !== i) : [...(value as number[]), i]) : [i])}
              />
              {o}
            </label>
          );
        })}
      </div>
    );
  if (q.type === "match")
    return (
      <div className="space-y-1 text-sm">
        {q.options.map((l, i) => (
          <label key={i} className="flex items-center gap-2">
            <span className="flex-1">{l}</span>
            <select className={cx(inputClass, "w-1/2")} disabled={done} value={String(value[i] ?? "")} onChange={(e) => onChange(q.options.map((_, j) => (j === i ? e.target.value : String(value[j] ?? ""))))}>
              <option value="">–</option>
              {(q.choices ?? []).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
    );
  const n = q.type === "gap" ? q.answer.length : 1;
  return (
    <div className="space-y-1">
      {Array.from({ length: n }, (_, i) =>
        q.type === "open" ? (
          <textarea key={i} className={cx(inputClass, "min-h-20")} disabled={done} value={String(value[i] ?? "")} onChange={(e) => onChange([e.target.value])} />
        ) : (
          <input key={i} className={inputClass} disabled={done} placeholder={`Lücke ${i + 1}`} value={String(value[i] ?? "")} onChange={(e) => onChange(Array.from({ length: n }, (_, j) => (j === i ? e.target.value : String(value[j] ?? ""))))} />
        ),
      )}
    </div>
  );
}

function Trainer() {
  const { courses, settings, updateSetting, showToast } = useData();
  const bank = useMemo(() => parseBank(settings.quiz_bank), [settings.quiz_bank]);
  const [course, setCourse] = useState("");
  const [onlyWrong, setOnlyWrong] = useState(false);
  const [count, setCount] = useState(20);
  const [importing, setImporting] = useState(false);
  const [run, setRun] = useState<{ qs: Question[]; answers: Response[]; endTs: number | null; done: boolean; startTs: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  const pool = bank.filter((q) => (!course || q.course === course) && (!onlyWrong || (q.stats.lastBad ?? 0) > 0));
  const wrong = bank.filter((q) => (q.stats.lastBad ?? 0) > 0).length;

  useEffect(() => {
    if (!run || run.done || !run.endTs) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [run]);
  useEffect(() => {
    if (run && !run.done && run.endTs && now >= run.endTs) void finish();
  });

  async function importMoodle(id: number) {
    const c = courses.find((x) => x.id === id);
    if (!c) return;
    setImporting(true);
    try {
      const r = await api.moodle.quizQuestions(c);
      // Offline copies of the question images.
      for (const url of new Set(r.questions.flatMap((q) => q.images ?? []))) {
        if (await db.blobs.get(`quizimg:${url}`)) continue;
        const res = await transport().request({ method: "GET", url, responseType: "bytes" }).catch(() => null);
        if (res?.data) await db.blobs.put({ id: `quizimg:${url}`, data: new Blob([res.data as BlobPart]), savedTs: Date.now() / 1000 });
      }
      await updateSetting("quiz_bank", JSON.stringify(mergeBank(bank, r.questions)));
      showToast(r.questions.length ? `${r.questions.length} Fragen aus ${r.attempts} abgeschlossenen Versuchen (${r.quizzes} Tests) geladen` : `Keine auswertbaren Versuche gefunden (${r.quizzes} Tests im Kurs)`);
    } catch (e) {
      showToast(`Moodle-Tests: ${errorMessage(e)}`);
    } finally {
      setImporting(false);
    }
  }

  function start(exam: boolean) {
    const qs = [...pool].sort(() => Math.random() - 0.5).slice(0, count);
    const limit = qs.find((q) => q.timeLimitMin)?.timeLimitMin ?? Math.ceil(qs.length * 1.5);
    setRun({ qs, answers: qs.map(() => []), endTs: exam ? Date.now() + limit * 60_000 : null, done: false, startTs: Date.now() });
  }

  async function finish() {
    if (!run || run.done) return;
    const result = new Map(run.qs.map((q, i) => [q.id, isCorrect(q, run.answers[i])]));
    const next = bank.map((q) => (result.has(q.id) ? { ...q, stats: result.get(q.id) ? { ...q.stats, ok: q.stats.ok + 1, lastBad: 0 } : { ok: q.stats.ok, bad: q.stats.bad + 1, lastBad: Date.now() } } : q));
    setRun({ ...run, done: true });
    await updateSetting("quiz_bank", JSON.stringify(next));
    await updateSetting("study_log", addMinutes(settings.study_log, (Date.now() - run.startTs) / 60_000));
  }

  if (run) {
    const right = run.qs.filter((q, i) => isCorrect(q, run.answers[i])).length;
    const left = run.endTs ? Math.max(0, Math.round((run.endTs - now) / 1000)) : null;
    return (
      <div className="space-y-3">
        <Card className="sticky top-0 z-10 flex flex-wrap items-center gap-2 p-3">
          {left !== null && !run.done && (
            <Badge tone={left < 120 ? "red" : "slate"}>
              <Timer className="mr-1 inline h-3.5 w-3.5" />
              {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
            </Badge>
          )}
          {run.done && (
            <b>
              {right} / {run.qs.length} richtig ({Math.round((right / run.qs.length) * 100)} %)
            </b>
          )}
          <div className="ml-auto flex gap-2">
            {!run.done && (
              <Button variant="primary" onClick={() => void finish()}>
                Abgeben
              </Button>
            )}
            <Button onClick={() => setRun(null)}>{run.done ? "Fertig" : "Abbrechen"}</Button>
          </div>
        </Card>
        {run.qs.map((q, i) => (
          <Card key={q.id} className={cx(run.done && (isCorrect(q, run.answers[i]) ? "ring-1 ring-green-500/40" : "ring-1 ring-red-500/40"))}>
            <div className="mb-1 text-xs text-slate-500">
              Frage {i + 1} · {q.course}
              {q.topic ? ` · ${q.topic}` : ""}
            </div>
            <p className="mb-2 whitespace-pre-wrap text-sm font-medium">{q.text}</p>
            {q.images?.map((u) => <QuestionImage key={u} url={u} />)}
            <AnswerInput q={q} value={run.answers[i]} done={run.done} onChange={(r) => setRun({ ...run, answers: run.answers.map((a, j) => (j === i ? r : a)) })} />
            {run.done && !isCorrect(q, run.answers[i]) && q.type !== "single" && q.type !== "multi" && q.type !== "tf" && <p className="mt-2 text-xs text-green-700 dark:text-green-300">Lösung: {q.answer.join(" · ")}</p>}
          </Card>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Card className="space-y-3 p-4">
        <SectionTitle>Probeklausur-Trainer</SectionTitle>
        <p className="text-xs text-slate-500">
          Fragen kommen aus deinen <b>abgeschlossenen</b> Moodle-Tests (es wird kein neuer Versuch gestartet) und aus dem KI-Copilot. Alles liegt offline auf dem Gerät.
        </p>
        <div className="flex flex-wrap gap-2">
          <select className={cx(inputClass, "w-auto flex-1")} value="" onChange={(e) => e.target.value && void importMoodle(Number(e.target.value))} disabled={importing}>
            <option value="">{importing ? "Lade Tests …" : "Moodle-Tests eines Kurses laden …"}</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullname}
              </option>
            ))}
          </select>
          {importing && <Loader2 className="h-5 w-5 animate-spin self-center" />}
        </div>
      </Card>
      {bank.length === 0 ? (
        <Card>
          <EmptyState icon={<Brain className="h-8 w-8" />} title="Noch keine Fragen" text="Lade Moodle-Tests oder erzeuge Fragen mit dem KI-Copilot aus einem Skript." />
        </Card>
      ) : (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <select className={cx(inputClass, "w-auto flex-1")} value={course} onChange={(e) => setCourse(e.target.value)}>
              <option value="">Alle Kurse ({bank.length} Fragen)</option>
              {[...new Set(bank.map((q) => q.course))].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <label className="flex items-center gap-1 whitespace-nowrap">
              <input type="checkbox" checked={onlyWrong} onChange={(e) => setOnlyWrong(e.target.checked)} /> Nur falsch beantwortete ({wrong})
            </label>
            <label className="flex items-center gap-1 whitespace-nowrap">
              Anzahl <input type="number" min={1} max={100} className={cx(inputClass, "w-20")} value={count} onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))} />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => start(true)} disabled={!pool.length}>
              <Timer className="h-4 w-4" /> Prüfungsmodus
            </Button>
            <Button onClick={() => start(false)} disabled={!pool.length}>
              <Play className="h-4 w-4" /> Üben ohne Zeit
            </Button>
            {wrong > 0 && (
              <Button variant="ghost" onClick={() => (setOnlyWrong(true), setCourse(""))}>
                <RotateCcw className="h-4 w-4" /> Wiederholungsliste
              </Button>
            )}
          </div>
          <p className="text-xs text-slate-500">{pool.length} Fragen in der Auswahl · Trefferquote gesamt {bankRate(bank) === null ? "–" : `${Math.round(bankRate(bank)! * 100)} %`}</p>
        </Card>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ statistics

function Bar({ label, value, max, text, title }: { label: string; value: number; max: number; text: string; title?: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-2 text-sm" title={title ?? `${label}: ${text}`}>
      <span className="truncate text-slate-700 dark:text-slate-300">{label}</span>
      <div className="h-2 rounded-full bg-slate-900/5 dark:bg-white/5">
        <div className="h-2 rounded-full bg-blue-400" style={{ width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%` }} />
      </div>
      <span className="tabular-nums text-slate-700 dark:text-slate-300">{text}</span>
    </div>
  );
}

function Tile({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <Card className="flex items-center gap-3 p-4">
      <span className="text-blue-700 dark:text-blue-300">{icon}</span>
      <div>
        <div className="text-xl font-semibold tabular-nums">{value}</div>
        <div className="text-xs text-slate-400">{label}</div>
      </div>
    </Card>
  );
}

/** "WiSe 25/26" → 2025.75, "SoSe 26" → 2026.25, "3. Semester" → 3 (chronological order). */
function semKey(s: string): number {
  const n = /(\d{2,4})/.exec(s);
  if (!n) return 0;
  const y = Number(n[1]) < 100 && /(wi|so)/i.test(s) ? 2000 + Number(n[1]) : Number(n[1]);
  return y + (/wi/i.test(s) ? 0.75 : /so/i.test(s) ? 0.25 : 0);
}

function Stats() {
  const { lectures, settings, updateSetting } = useData();
  const [exams, setExams] = useState<Exam[]>([]);
  useEffect(() => void api.exams().then(setExams).catch(() => undefined), []);
  const log = parseLog(settings.study_log);
  const s = streak(log);
  const today = todayKey();
  const days = Array.from({ length: 14 }, (_, i) => addDaysKey(today, i - 13));
  const month = Object.entries(log).filter(([d]) => d > addDaysKey(today, -30)).reduce((a, [, m]) => a + m, 0);
  const read = Object.values(parsePdfMarks(settings.pdf_marks)).filter((m) => m.read).length;
  const att = parseJsonMap<Presence>(settings.attendance);
  const quota = Number(settings.attendance_quota) || 80;
  const modules = [...new Set(lectures.filter((l) => att[l.uid]).map((l) => l.title))].map((t) => ({ t, ...attendanceStats(lectures, t, att, quota) }));
  const sems = [...new Set(exams.map((e) => e.semester).filter(Boolean))].sort((a, b) => semKey(a) - semKey(b));
  const trend = sems.map((sem, i) => ({ sem, own: gradeStats(exams.filter((e) => e.semester === sem)).average, total: gradeStats(exams.filter((e) => sems.indexOf(e.semester) <= i)).average }));
  const rate = bankRate(parseBank(settings.quiz_bank));

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile icon={<Flame className="h-6 w-6" />} label={`Lern-Streak (Rekord ${s.best})`} value={`${s.current} Tage`} />
        <Tile icon={<Timer className="h-6 w-6" />} label="Lernzeit 30 Tage" value={`${(month / 60).toFixed(1)} h`} />
        <Tile icon={<BarChart3 className="h-6 w-6" />} label="Skripte durchgearbeitet" value={String(read)} />
        <Tile icon={<Brain className="h-6 w-6" />} label="Probeklausur-Quote" value={rate === null ? "–" : `${Math.round(rate * 100)} %`} />
      </div>
      <Card className="space-y-2 p-4">
        <SectionTitle right={<Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => void updateSetting("study_log", addMinutes(settings.study_log, 30))}><Plus className="h-3.5 w-3.5" /> 30 min</Button>}>Lernzeit (14 Tage)</SectionTitle>
        {days.map((d) => (
          <Bar key={d} label={new Date(`${d}T12:00:00`).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })} value={log[d] ?? 0} max={Math.max(60, ...days.map((x) => log[x] ?? 0))} text={`${Math.round(((log[d] ?? 0) / 60) * 10) / 10} h`} />
        ))}
      </Card>
      <Card className="space-y-2 p-4">
        <SectionTitle>Anwesenheit pro Modul (Pflicht {quota} %)</SectionTitle>
        {modules.length === 0 ? (
          <p className="text-sm text-slate-400">Markiere im Stundenplan Anwesend/Entschuldigt/Gefehlt.</p>
        ) : (
          modules.map((m) => <Bar key={m.t} label={m.t} value={(m.rate ?? 0) * 100} max={100} text={m.rate === null ? "–" : `${Math.round(m.rate * 100)} %`} title={`${m.t}: ${m.present} anwesend, ${m.excused} entschuldigt, ${m.absent} gefehlt · noch ${m.remaining} Fehltermine möglich`} />)
        )}
      </Card>
      <Card className="space-y-2 p-4">
        <SectionTitle>Notenschnitt-Verlauf</SectionTitle>
        {trend.length === 0 ? (
          <p className="text-sm text-slate-400">Noch keine Noten unter Prüfungen erfasst.</p>
        ) : (
          <div className="private space-y-2">{trend.map((t) => <Bar key={t.sem} label={t.sem} value={t.total ? 5 - t.total : 0} max={4} text={`${t.own?.toFixed(1) ?? "–"} (gesamt ${t.total?.toFixed(1) ?? "–"})`} title={`${t.sem}: Semesterschnitt ${t.own ?? "–"}, kumuliert ${t.total ?? "–"} (Balken: besser = länger)`} />)}</div>
        )}
      </Card>
    </div>
  );
}
