import { joinMeeting } from "../lib/meeting";
import { Clock, Mail, MapPin, Timer, Video } from "lucide-react";
import { fmtDuration, fmtShortDate, fmtTime } from "../lib/format";
import type { LectureView, OverrideInfo } from "../core/types";
import { focusLecture } from "./FocusCountdown";
import { AccessCodeBadge, meetingLabel, overrideTone } from "./LectureCard";
import { Badge, Button } from "./ui";

/** Picks the running lecture, otherwise the next upcoming one that takes place. */
export function nextLecture(lectures: LectureView[], now: number): LectureView | null {
  const active = lectures.filter((l) => !l.effectiveCancelled && l.endTs > now);
  active.sort((a, b) => a.startTs - b.startTs);
  return active[0] ?? null;
}

export default function QuickJoin({
  lectures,
  now,
  onShowMail,
}: {
  lectures: LectureView[];
  now: number;
  onShowMail: (info: OverrideInfo) => void;
}) {
  const next = nextLecture(lectures, now);
  if (!next) {
    return (
      <div className="glass rounded-2xl p-4">
        <div className="text-sm text-slate-500 dark:text-neutral-400">Keine anstehenden Veranstaltungen.</div>
      </div>
    );
  }
  const running = now >= next.startTs;
  const o = next.overrideInfo;

  return (
    <div className="min-w-0 rounded-2xl bg-gradient-to-br from-blue-600 to-violet-600 p-4 text-white shadow-lg">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-white/80">
        <Clock className="h-3.5 w-3.5" />
        {running ? `Läuft · noch ${fmtDuration(next.endTs - now)}` : `Nächste Veranstaltung · in ${fmtDuration(next.startTs - now)}`}
      </div>
      <div className="mt-2 text-xl font-semibold leading-snug">{next.title}</div>
      <div className="mt-1 text-sm text-white/85">
        {fmtShortDate(next.startTs)} · {fmtTime(next.startTs)}–{fmtTime(next.endTs)}
        {next.lecturer && ` · ${next.lecturer}`}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {next.meetingLink ? (
          <Button className="bg-white text-blue-700 hover:bg-white/90" onClick={() => joinMeeting(next.meetingLink!, next.accessCode, next.title)}>
            <Video className="h-4 w-4" />
            {meetingLabel(next.meetingLink)}
          </Button>
        ) : null}
        {next.meetingLink && next.accessCode && <AccessCodeBadge code={next.accessCode} className="border-white/30 bg-white/15 text-white dark:text-white" />}
        {next.meetingLink ? null : next.effectiveOnline ? (
          <span className="rounded-xl bg-white/15 px-3 py-2 text-sm font-medium">Online – Link folgt per Mail/Moodle</span>
        ) : (
          <span className="flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-sm font-medium">
            <MapPin className="h-4 w-4" />
            {next.effectiveRoom || "Raum unbekannt"}
          </span>
        )}
        {running && (
          <Button className="bg-black/40 text-white hover:bg-black/55" onClick={() => focusLecture(next)}>
            <Timer className="h-4 w-4" /> Fokus-Countdown
          </Button>
        )}
        {o && (
          <button onClick={() => onShowMail(o)}>
            <Badge tone={overrideTone(o.kind)} className="bg-white/90 dark:bg-white/90">
              <Mail className="h-3 w-3" />
              {o.label}
            </Badge>
          </button>
        )}
      </div>
    </div>
  );
}
