import { ChevronRight, FileText, Mail, School, Square, Timer } from "lucide-react";
import type { ReactNode } from "react";
import { fmtRelative } from "../lib/format";
import { goTo, openDocument } from "../lib/nav";
import { useNow } from "../lib/platform";
import { latestDraft, parsePositions, parseResumeCourse, parseTimer, THIS_DEVICE, timerMinutes, type StudyTimer } from "../lib/resume";
import { useData } from "../lib/store";
import { addMinutes } from "../lib/studyLog";
import { parsePlans } from "../lib/studyPlan";
import { compose } from "./MailComposer";
import { Button, Card, SectionTitle } from "./ui";

/** Books a running learning timer into the statistics and its topic. */
export function useStopTimer() {
  const { settings, updateSetting, showToast } = useData();
  return async () => {
    const t = parseTimer(settings.resume_timer);
    if (!t) return;
    const min = timerMinutes(t);
    await updateSetting("resume_timer", "");
    if (min < 1) return;
    await updateSetting("study_log", addMinutes(settings.study_log, min));
    const plans = parsePlans(settings.study_plans);
    if (t.topicId && plans.some((p) => p.id === t.planId))
      await updateSetting("study_plans", JSON.stringify(plans.map((p) => (p.id === t.planId ? { ...p, topics: p.topics.map((x) => (x.id === t.topicId ? { ...x, timedMin: (x.timedMin ?? 0) + min } : x)) } : p))));
    showToast(`${min} min Lernzeit verbucht`);
  };
}

/** Learning timer that follows the user to other devices; starting a second one books the first. */
export function useStudyTimer() {
  const { settings, updateSetting, showToast } = useData();
  const stop = useStopTimer();
  const running = parseTimer(settings.resume_timer);
  const isOn = (planId: string | null, topicId: string | null) => running != null && running.planId === planId && running.topicId === topicId;
  async function toggle(t: Pick<StudyTimer, "planId" | "topicId" | "title">) {
    const same = isOn(t.planId, t.topicId);
    if (running) await stop();
    if (same) return;
    await updateSetting("resume_timer", JSON.stringify({ planId: t.planId, topicId: t.topicId, title: t.title, startedAt: Date.now(), device: THIS_DEVICE } satisfies StudyTimer));
    showToast(`Lern-Timer läuft: ${t.title}`);
  }
  return { isOn, toggle };
}

const RECENT = 14 * 86_400;

/** Last PDF page, course, mail draft and running timer – also from the user's other devices. */
export default function ContinueCard() {
  const { settings, files, courses } = useData();
  const now = useNow(15_000);
  const stop = useStopTimer();
  const from = (device: string | undefined, at: number) => `${fmtRelative(Math.min(now, Math.floor(at / 1000)), now)}${device && device !== THIS_DEVICE ? ` · ${device}` : ""}`;
  const pdf = Object.entries(parsePositions(settings.resume_pdf))
    .sort((a, b) => b[1][2] - a[1][2])
    .map(([id, pos]) => ({ file: files.find((f) => f.id === id), pos }))
    .find((x) => x.file && now - x.pos[2] / 1000 < RECENT);
  const rc = parseResumeCourse(settings.resume_course);
  const course = rc && now - rc.at / 1000 < RECENT ? courses.find((c) => c.id === rc.id) : null;
  const draft = latestDraft(settings.resume_draft);
  const timer = parseTimer(settings.resume_timer);
  if (!pdf && !course && !draft && !timer) return null;
  const row = (icon: ReactNode, title: ReactNode, sub: string, run: () => void) => (
    <button onClick={run} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-slate-900/[0.03] dark:hover:bg-white/5">
      <span className="shrink-0 text-slate-400">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{title}</div>
        <div className="truncate text-xs text-slate-500 dark:text-neutral-400">{sub}</div>
      </div>
      <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
    </button>
  );
  return (
    <>
      <SectionTitle>Weitermachen</SectionTitle>
      <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
        {timer && (
          <div className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <Timer className="h-4 w-4 shrink-0 text-green-600" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{timer.title}</div>
              <div className="text-xs tabular-nums text-slate-500 dark:text-neutral-400">
                läuft seit {timerMinutes(timer, now * 1000)} min{timer.device !== THIS_DEVICE && ` · ${timer.device}`}
              </div>
            </div>
            <Button className="!px-2.5 !py-1 text-xs" onClick={() => void stop()}>
              <Square className="h-3.5 w-3.5" /> Stoppen
            </Button>
          </div>
        )}
        {pdf && row(<FileText className="h-4 w-4" />, pdf.file!.filename, `Seite ${pdf.pos[0]} · ${Math.round(pdf.pos[1] * 100)} % · ${from(pdf.pos[3], pdf.pos[2])}`, () => openDocument("file", pdf.file!.id))}
        {course && rc && row(<School className="h-4 w-4" />, course.fullname, `Kurs · ${from(rc.device, rc.at)}`, () => goTo("courses"))}
        {draft && row(<Mail className="h-4 w-4" />, <span className="private">{draft.subject || "(ohne Betreff)"}</span>, `Mail-Entwurf${draft.at ? ` · ${from(draft.device, draft.at)}` : ""}`, () => compose({}))}
      </Card>
    </>
  );
}
