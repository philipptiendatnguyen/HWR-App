import { openUrl } from "../lib/open";
import { AlertTriangle, ChevronRight, FileText, ListChecks, Mail } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import LectureCard, { overrideTone } from "../components/LectureCard";
import MailPreview from "../components/MailPreview";
import QuickJoin from "../components/QuickJoin";
import ExamCrunch from "../components/ExamCrunch";
import BvgDepartures from "../components/BvgDepartures";
import CommuteCard from "../components/CommuteCard";
import ContinueCard from "../components/ContinueCard";
import DigestCard from "../components/DigestCard";
import MensaCard from "../components/MensaCard";
import { BlockDetail, BlockRow, useBlocks } from "../components/TimeBlocks";
import type { TimeBlock } from "../core/timeBlocks";
import type { ViewId } from "../components/Layout";
import { Badge, Card, EmptyState, SectionTitle } from "../components/ui";
import { dayKey, fmtDateTime, fmtRelative, fmtShortDate, fmtTime } from "../lib/format";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import { bucketOf, sortByUrgency } from "../lib/tasks";
import { api } from "../lib/api";
import { buildInbox, loadMailMeta, mailHashes, parseOverrides, type InboxItem } from "../lib/inbox";
import { fmtHours, parsePlans, schedule, todayKey } from "../lib/studyPlan";
import type { OverrideInfo } from "../core/types";

export default function Dashboard({ onNavigate }: { onNavigate: (v: ViewId) => void }) {
  const { lectures, tasks, files, report, settings } = useData();
  const now = useNow();
  const [mailInfo, setMailInfo] = useState<OverrideInfo | null>(null);
  const blocksToday = useBlocks().blocks.filter((b) => dayKey(b.startTs) === dayKey(now));
  const [block, setBlock] = useState<TimeBlock | null>(null);
  const [importantMails, setImportantMails] = useState<InboxItem[]>([]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const mails = await api.mails();
      const [meta, hashes] = await Promise.all([loadMailMeta(), mailHashes(mails)]);
      const items = buildInbox(mails, meta, hashes, parseOverrides(settings.mail_triage), lectures);
      const recent = items.filter((i) => i.important && i.mail.receivedTs > Date.now() / 1000 - 7 * 86_400).slice(0, 4);
      if (!cancelled) setImportantMails(recent);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [report, settings.mail_triage, lectures]);

  const today = useMemo(() => lectures.filter((l) => dayKey(l.startTs) === dayKey(now)), [lectures, now]);
  const urgent = useMemo(
    () =>
      tasks
        .filter((t) => ["overdue", "today", "week"].includes(bucketOf(t, now)))
        .sort(sortByUrgency)
        .slice(0, 6),
    [tasks, now],
  );
  const studyToday = useMemo(() => {
    const day = todayKey();
    return parsePlans(settings.study_plans).flatMap((p) =>
      (schedule(p, day).days.find((d) => d.date === day)?.sessions ?? []).map((s) => ({ ...s, plan: p.title })),
    );
  }, [settings.study_plans]);
  const changes = useMemo(
    () => lectures.filter((l) => l.overrideInfo && l.endTs > now).sort((a, b) => a.startTs - b.startTs).slice(0, 6),
    [lectures, now],
  );
  const recentFiles = useMemo(
    () => [...files].filter((f) => f.timeModified > 0).sort((a, b) => b.timeModified - a.timeModified).slice(0, 5),
    [files],
  );

  return (
    <div className="animate-fade-up">
      <QuickJoin lectures={lectures} now={now} onShowMail={setMailInfo} />
      <CommuteCard />
      <ExamCrunch />

      {report && report.errors.length > 0 && (
        <Card className="mt-4 flex gap-3 p-4 text-sm">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <div className="font-medium">Letzte Synchronisierung unvollständig</div>
            <div className="text-slate-500 dark:text-neutral-400">{report.errors.join(" · ")}</div>
          </div>
        </Card>
      )}

      <div className="mt-2 grid gap-x-6 lg:grid-cols-2">
        <div>
          <SectionTitle
            right={
              <button onClick={() => onNavigate("timetable")} className="flex items-center text-xs font-medium text-blue-600">
                Woche <ChevronRight className="h-3.5 w-3.5" />
              </button>
            }
          >
            Heute
          </SectionTitle>
          {today.length === 0 ? (
            <Card className="p-4 text-sm text-slate-500 dark:text-neutral-400">Heute keine Veranstaltungen. 🎉</Card>
          ) : (
            <div className="space-y-2.5">
              {today.map((l) => (
                <LectureCard key={l.uid} lecture={l} now={now} onShowMail={setMailInfo} />
              ))}
            </div>
          )}

          {blocksToday.length > 0 && (
            <div className="mt-2.5 space-y-2.5">
              {blocksToday.map((b) => (
                <BlockRow key={b.id} block={b} lectures={today} onOpen={setBlock} />
              ))}
            </div>
          )}
          <MensaCard />
          <BvgDepartures />

          {changes.length > 0 && (
            <>
              <SectionTitle>Hinweise aus E-Mails & Moodle</SectionTitle>
              <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
                {changes.map((l) => (
                  <button
                    key={l.uid}
                    onClick={() => setMailInfo(l.overrideInfo)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-slate-900/[0.03] dark:hover:bg-white/5"
                  >
                    <Mail className="h-4 w-4 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{l.title}</div>
                      <div className="truncate text-xs text-slate-500 dark:text-neutral-400">
                        {fmtShortDate(l.startTs)} {fmtTime(l.startTs)} · {l.overrideInfo!.sender}
                      </div>
                    </div>
                    <Badge tone={overrideTone(l.overrideInfo!.kind)}>{l.overrideInfo!.label}</Badge>
                  </button>
                ))}
              </Card>
            </>
          )}
        </div>

        <div>
          <DigestCard />
          <ContinueCard />
          {studyToday.length > 0 && (
            <>
              <SectionTitle
                right={
                  <button onClick={() => onNavigate("study")} className="flex items-center text-xs font-medium text-blue-600">
                    Lernplan <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                }
              >
                Heute lernen
              </SectionTitle>
              <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
                {studyToday.map((s, i) => (
                  <button
                    key={i}
                    onClick={() => onNavigate("study")}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-slate-900/[0.03] dark:hover:bg-white/5"
                  >
                    <span className="w-14 shrink-0 text-xs tabular-nums text-slate-500">{fmtHours(s.hours)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{s.title}</div>
                      <div className="truncate text-xs text-slate-500 dark:text-neutral-400">{s.plan}</div>
                    </div>
                  </button>
                ))}
              </Card>
            </>
          )}

          {importantMails.length > 0 && (
            <>
              <SectionTitle
                right={
                  <button onClick={() => onNavigate("inbox")} className="flex items-center text-xs font-medium text-blue-600">
                    Postfach <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                }
              >
                Wichtige E-Mails
              </SectionTitle>
              <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
                {importantMails.map((i) => (
                  <button
                    key={i.mail.id}
                    onClick={() => onNavigate("inbox")}
                    className="flex w-full items-start gap-3 px-4 py-3 text-left text-sm hover:bg-slate-900/[0.03] dark:hover:bg-white/5"
                  >
                    <Mail className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <div className="private truncate font-medium">{i.mail.subject || "(ohne Betreff)"}</div>
                      <div className="private truncate text-xs text-slate-500 dark:text-neutral-400">
                        {i.mail.sender} · {i.tldr[0] ?? i.reason}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs text-slate-500 dark:text-neutral-400">{fmtShortDate(i.mail.receivedTs)}</span>
                  </button>
                ))}
              </Card>
            </>
          )}

          <SectionTitle
            right={
              <button onClick={() => onNavigate("tasks")} className="flex items-center text-xs font-medium text-blue-600">
                Alle <ChevronRight className="h-3.5 w-3.5" />
              </button>
            }
          >
            Fristen
          </SectionTitle>
          {urgent.length === 0 ? (
            <Card>
              <EmptyState icon={<ListChecks className="h-7 w-7" />} title="Keine dringenden Aufgaben" text="Diese Woche ist nichts fällig." />
            </Card>
          ) : (
            <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
              {urgent.map((t) => {
                const overdue = t.dueTs != null && t.dueTs < now;
                return (
                  <button
                    key={t.id}
                    onClick={() => openUrl(t.url)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-slate-900/[0.03] dark:hover:bg-white/5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{t.name}</div>
                      <div className="truncate text-xs text-slate-500 dark:text-neutral-400">{t.courseName}</div>
                    </div>
                    {t.dueTs != null && (
                      <span className={overdue ? "text-xs font-semibold text-red-600" : "text-xs text-slate-500 dark:text-neutral-400"}>
                        {fmtRelative(t.dueTs, now)}
                      </span>
                    )}
                  </button>
                );
              })}
            </Card>
          )}

          {recentFiles.length > 0 && (
            <>
              <SectionTitle
                right={
                  <button onClick={() => onNavigate("documents")} className="flex items-center text-xs font-medium text-blue-600">
                    Dokumente <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                }
              >
                Neue Unterlagen
              </SectionTitle>
              <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
                {recentFiles.map((f) => (
                  <div key={f.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                    <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{f.filename}</div>
                      <div className="truncate text-xs text-slate-500 dark:text-neutral-400">{f.courseName}</div>
                    </div>
                    <span className="text-xs text-slate-500 dark:text-neutral-400">{fmtDateTime(f.timeModified)}</span>
                  </div>
                ))}
              </Card>
            </>
          )}
        </div>
      </div>

      <BlockDetail block={block} onClose={() => setBlock(null)} />
      <MailPreview info={mailInfo} onClose={() => setMailInfo(null)} />
    </div>
  );
}
