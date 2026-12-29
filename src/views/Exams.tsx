import { CalendarClock, GraduationCap, Pencil, Plus, Timer, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { focusExam } from "../components/FocusCountdown";
import { Badge, Button, Card, EmptyState, Modal, SectionTitle, cx, inputClass } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { gradeStats } from "../lib/grades";
import { dayKey, fmtDate, fmtShortDate, fmtTime } from "../lib/format";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import type { Exam } from "../core/types";

const EXAM_RE = /(klausur|prüfung|pruefung|exam|test|präsentation|referat|mündlich)/i;
type ExamInput = Omit<Exam, "id">;
const EMPTY: ExamInput = { module: "", ects: 5, exam_date: null, exam_kind: "Klausur", grade: null, weight: 1, semester: "", notes: "" };

function gradeTone(grade: number | null) {
  if (grade == null) return "slate" as const;
  if (grade <= 1.5) return "green" as const;
  if (grade <= 2.5) return "teal" as const;
  if (grade <= 3.5) return "blue" as const;
  if (grade <= 4.0) return "amber" as const;
  return "red" as const;
}

function ExamForm({ initial, onSave, onCancel }: { initial: ExamInput; onSave: (e: ExamInput) => Promise<void>; onCancel: () => void }) {
  const [form, setForm] = useState<ExamInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof ExamInput>(key: K, value: ExamInput[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (form.grade != null && (form.grade < 1 || form.grade > 5)) {
      setError("Noten liegen zwischen 1,0 und 5,0.");
      return;
    }
    try {
      await onSave({ ...form, module: form.module.trim() });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <label className="sm:col-span-2">
        <span className="mb-1 block text-sm font-medium">Modul</span>
        <input className={inputClass} required value={form.module} onChange={(e) => set("module", e.target.value)} />
      </label>
      <label>
        <span className="mb-1 block text-sm font-medium">Prüfungsform</span>
        <select className={inputClass} value={form.exam_kind} onChange={(e) => set("exam_kind", e.target.value)}>
          {["Klausur", "Hausarbeit", "Referat", "Mündliche Prüfung", "Portfolio", "Projektarbeit", "Test", "Sonstige"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      <label>
        <span className="mb-1 block text-sm font-medium">Datum</span>
        <input className={inputClass} type="date" value={form.exam_date ?? ""} onChange={(e) => set("exam_date", e.target.value || null)} />
      </label>
      <label>
        <span className="mb-1 block text-sm font-medium">ECTS</span>
        <input className={inputClass} inputMode="decimal" required value={String(form.ects).replace(".", ",")} onChange={(e) => set("ects", num(e.target.value) ?? 0)} />
      </label>
      <label>
        <span className="mb-1 block text-sm font-medium">Gewichtung (Faktor)</span>
        <input className={inputClass} inputMode="decimal" required value={String(form.weight).replace(".", ",")} onChange={(e) => set("weight", num(e.target.value) ?? 1)} />
      </label>
      <label>
        <span className="mb-1 block text-sm font-medium">Note</span>
        <input
          className={inputClass}
          inputMode="decimal"
          placeholder="z. B. 1,7"
          value={form.grade == null ? "" : String(form.grade).replace(".", ",")}
          onChange={(e) => set("grade", num(e.target.value))}
        />
      </label>
      <label>
        <span className="mb-1 block text-sm font-medium">Semester</span>
        <input className={inputClass} placeholder="z. B. WiSe 2026/27" value={form.semester} onChange={(e) => set("semester", e.target.value)} />
      </label>
      <label className="sm:col-span-2">
        <span className="mb-1 block text-sm font-medium">Notizen</span>
        <textarea className={cx(inputClass, "min-h-20")} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
      </label>
      {error && <div className="text-sm text-red-600 sm:col-span-2">{error}</div>}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Abbrechen
        </Button>
        <Button type="submit" variant="primary">
          Speichern
        </Button>
      </div>
    </form>
  );
}

export default function Exams() {
  const { lectures, showToast } = useData();
  const now = useNow(60_000);
  const [exams, setExams] = useState<Exam[]>([]);
  const [editing, setEditing] = useState<{ id: number | null; data: ExamInput } | null>(null);

  const load = useCallback(() => api.exams().then(setExams).catch((e) => showToast(errorMessage(e))), [showToast]);
  useEffect(() => {
    load();
  }, [load]);

  const stats = useMemo(() => gradeStats(exams), [exams]);
  const timetableExams = useMemo(
    () => lectures.filter((l) => l.endTs > now && (EXAM_RE.test(l.title) || EXAM_RE.test(l.info.slice(0, 200)))).slice(0, 10),
    [lectures, now],
  );
  const upcoming = exams.filter((e) => e.exam_date && e.exam_date >= dayKey(now) && e.grade == null);

  async function save(data: ExamInput) {
    await api.saveExam(editing?.id != null ? { ...data, id: editing.id } : data);
    setEditing(null);
    await load();
  }

  async function remove(e: Exam) {
    if (!window.confirm(`„${e.module}“ wirklich löschen?`)) return;
    try {
      if (e.id != null) await api.deleteExam(e.id);
      await load();
    } catch (err) {
      showToast(errorMessage(err));
    }
  }

  return (
    <div className="animate-fade-up">
      <div className="grid grid-cols-3 gap-3">
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-neutral-400">Notenschnitt</div>
          <div className="private mt-1 text-2xl font-semibold tabular-nums">{stats.average != null ? stats.average.toFixed(1).replace(".", ",") : "–"}</div>
          <div className="text-xs text-slate-400">ECTS-gewichtet</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-neutral-400">Erreichte ECTS</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{stats.earnedEcts.toLocaleString("de-DE")}</div>
          <div className="text-xs text-slate-400">von {stats.totalEcts.toLocaleString("de-DE")} erfasst</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 dark:text-neutral-400">Anstehend</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{upcoming.length}</div>
          <div className="text-xs text-slate-400">Prüfungen</div>
        </Card>
      </div>

      {timetableExams.length > 0 && (
        <>
          <SectionTitle>Prüfungstermine aus dem Stundenplan</SectionTitle>
          <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
            {timetableExams.map((l) => (
              <div key={l.uid} className="flex items-center gap-3 px-4 py-3 text-sm">
                <CalendarClock className="h-4 w-4 shrink-0 text-violet-500" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{l.title}</div>
                  <div className="text-xs text-slate-500 dark:text-neutral-400">
                    {fmtShortDate(l.startTs)} · {fmtTime(l.startTs)} · {l.effectiveRoom || "Raum offen"}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  onClick={() =>
                    setEditing({ id: null, data: { ...EMPTY, module: l.title, exam_date: dayKey(l.startTs), notes: l.effectiveRoom ? `Raum ${l.effectiveRoom}` : "" } })
                  }
                >
                  <Plus className="h-4 w-4" /> Übernehmen
                </Button>
              </div>
            ))}
          </Card>
        </>
      )}

      <SectionTitle
        right={
          <Button variant="primary" onClick={() => setEditing({ id: null, data: EMPTY })}>
            <Plus className="h-4 w-4" /> Modul
          </Button>
        }
      >
        Module & Prüfungen
      </SectionTitle>
      {exams.length === 0 ? (
        <Card>
          <EmptyState
            icon={<GraduationCap className="h-8 w-8" />}
            title="Noch keine Module erfasst"
            text="Trage Module mit ECTS, Prüfungsdatum und Note ein, um deinen Notenschnitt zu berechnen."
          />
        </Card>
      ) : (
        <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
          {exams.map((e) => (
            <div key={e.id} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{e.module}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-neutral-400">
                  <span>{e.exam_kind}</span>
                  <span>· {e.ects.toLocaleString("de-DE")} ECTS</span>
                  {e.weight !== 1 && <span>· Faktor {e.weight.toLocaleString("de-DE")}</span>}
                  {e.exam_date && <span>· {fmtDate(Date.parse(`${e.exam_date}T12:00:00`) / 1000)}</span>}
                  {e.semester && <span>· {e.semester}</span>}
                </div>
              </div>
              <Badge tone={gradeTone(e.grade)} className="private text-sm">
                {e.grade != null ? e.grade.toFixed(1).replace(".", ",") : "offen"}
              </Badge>
              {e.grade == null && e.exam_date === dayKey(now) && (
                <Button variant="primary" className="px-2.5 py-1 text-xs" onClick={() => focusExam(e.module, /raum\s+([\w. ]+)/i.exec(e.notes)?.[1].trim())}>
                  <Timer className="h-3.5 w-3.5" /> Countdown
                </Button>
              )}
              <button
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10"
                onClick={() => {
                  const { id, ...data } = e;
                  setEditing({ id: id ?? null, data });
                }}
                aria-label="Bearbeiten"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button className="rounded-lg p-1.5 text-slate-500 hover:bg-red-500/10 hover:text-red-600" onClick={() => remove(e)} aria-label="Löschen">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </Card>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing?.id != null ? "Modul bearbeiten" : "Modul hinzufügen"}>
        {editing && <ExamForm initial={editing.data} onSave={save} onCancel={() => setEditing(null)} />}
      </Modal>
    </div>
  );
}
