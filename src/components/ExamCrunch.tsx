import { Flame, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Exam } from "../core/types";
import { api } from "../lib/api";
import { gradeStats, neededAverage } from "../lib/grades";
import { goTo } from "../lib/nav";
import { bankRate, parseBank } from "../lib/quiz";
import { useData } from "../lib/store";
import { daysBetween, parsePlans, schedule, todayKey } from "../lib/studyPlan";
import { Badge, Button, Card, SectionTitle, cx, inputClass } from "./ui";

/** "Exam Crunch": condensed exam-phase card, automatic 21 days before the first exam (or toggled by hand). */
export default function ExamCrunch() {
  const { settings, updateSetting } = useData();
  const [exams, setExams] = useState<Exam[]>([]);
  useEffect(() => void api.exams().then(setExams).catch(() => undefined), []);
  const today = todayKey();
  const mode = settings.crunch_mode || "auto";
  const upcoming = useMemo(() => exams.filter((e) => e.grade == null && e.exam_date && e.exam_date >= today).sort((a, b) => a.exam_date!.localeCompare(b.exam_date!)), [exams, today]);
  const first = upcoming[0]?.exam_date;
  const active = mode === "on" || (mode === "auto" && !!first && daysBetween(today, first) <= 21);
  if (!active) return null;

  const plans = parsePlans(settings.study_plans);
  const target = Number((settings.grade_target || "2.0").replace(",", ".")) || 2;
  const stats = gradeStats(exams);
  const graded = exams.filter((e) => e.grade != null && e.grade <= 4);
  const need = neededAverage({ average: stats.average, gradedEcts: graded.reduce((s, e) => s + e.ects, 0), earnedEcts: stats.earnedEcts }, target, upcoming.reduce((s, e) => s + e.ects, 0));
  const rate = bankRate(parseBank(settings.quiz_bank));

  return (
    <Card className="mt-4 space-y-3 p-4 ring-1 ring-orange-500/30">
      <SectionTitle
        right={
          <Button variant="ghost" className="px-2 py-1 text-xs" onClick={() => void updateSetting("crunch_mode", mode === "on" ? "auto" : "off")} title="Exam Crunch ausblenden">
            <X className="h-3.5 w-3.5" />
          </Button>
        }
      >
        <Flame className="mr-1 inline h-4 w-4 text-orange-400" /> Exam Crunch
      </SectionTitle>
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge tone="slate">Probeklausuren {rate === null ? "–" : `${Math.round(rate * 100)} %`}</Badge>
        <Badge className="private" tone={need === null ? "slate" : need < 1 ? "red" : need < 2.5 ? "amber" : "green"}>
          Für Ziel {target.toFixed(1).replace(".", ",")}: Ø {need === null ? "–" : Math.max(1, need).toFixed(1).replace(".", ",")} nötig{need !== null && need < 1 ? " (nicht erreichbar)" : ""}
        </Badge>
        <label className="flex items-center gap-1 whitespace-nowrap text-xs text-slate-400">
          Ziel <input className={cx(inputClass, "w-16 py-0.5")} defaultValue={target.toFixed(1).replace(".", ",")} onBlur={(e) => void updateSetting("grade_target", e.target.value.replace(",", "."))} />
        </label>
      </div>
      <ul className="divide-y divide-slate-900/5 dark:divide-white/5 text-sm">
        {upcoming.slice(0, 6).map((e) => {
          const plan = plans.find((p) => p.examDate === e.exam_date || p.courseName.toLowerCase().includes(e.module.toLowerCase().slice(0, 12)));
          const open = plan ? schedule(plan, today).days.reduce((s, d) => s + d.sessions.filter((x) => x.kind !== "puffer").length, 0) : null;
          const days = daysBetween(today, e.exam_date!);
          return (
            <li key={e.id ?? e.module} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate">{e.module}</span>
              <Badge tone={days <= 3 ? "red" : days <= 7 ? "amber" : "slate"}>{days === 0 ? "heute" : `${days} Lerntage`}</Badge>
              <span className="w-28 text-right text-xs text-slate-400">{open === null ? "kein Lernplan" : `${open} Einheiten offen`}</span>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => goTo("study")}>Lernplan</Button>
        <Button onClick={() => goTo("learn")}>Probeklausur</Button>
      </div>
    </Card>
  );
}
