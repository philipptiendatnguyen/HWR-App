import { Coffee, MapPin, MonitorPlay, Timer, Video } from "lucide-react";
import { fmtCountdown, fmtShortDate, fmtTime } from "../lib/format";
import { joinMeeting } from "../lib/meeting";
import { useNow } from "../lib/platform";
import type { LectureView } from "../core/types";
import { focusLecture } from "./FocusCountdown";
import { AccessCodeBadge, meetingLabel } from "./LectureCard";
import { nextLecture } from "./QuickJoin";
import { Button } from "./ui";

/** Live countdown to the next lecture (or remaining time of the running one), ticking every second. */
export default function NextLectureTimer({ lectures, onOpen }: { lectures: LectureView[]; onOpen: (l: LectureView) => void }) {
  const now = useNow(1000);
  const next = nextLecture(lectures, now);

  if (!next) {
    return (
      <div className="glass flex items-center gap-3 rounded-2xl px-4 py-3 text-sm text-slate-500 dark:text-neutral-400">
        <Coffee className="h-5 w-5 shrink-0" /> Keine anstehenden Vorlesungen im Stundenplan.
      </div>
    );
  }

  const running = now >= next.startTs;
  const total = next.endTs - next.startTs;
  const progress = running && total > 0 ? Math.min(1, (now - next.startTs) / total) : 0;
  const soon = !running && next.startTs - now <= 15 * 60;
  const place = next.effectiveOnline && !next.effectiveRoom ? "Online" : next.effectiveRoom || next.room;

  return (
    <div
      className={
        running
          ? "relative overflow-hidden rounded-2xl bg-gradient-to-r from-green-600 to-emerald-600 text-white shadow-lg"
          : soon
            ? "relative overflow-hidden rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-lg"
            : "relative overflow-hidden rounded-2xl bg-gradient-to-r from-blue-600 to-violet-600 text-white shadow-lg"
      }
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <Timer className="h-6 w-6 shrink-0 opacity-90" />
        <button className="min-w-0 flex-1 text-left" onClick={() => onOpen(next)}>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-white/80">
            {running ? "Läuft gerade · endet in" : "Nächste Vorlesung · beginnt in"}
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3">
            <span className="text-2xl font-bold tabular-nums">{fmtCountdown(running ? next.endTs - now : next.startTs - now)}</span>
            <span className="min-w-0 truncate font-semibold">{next.title}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-white/85">
            <span className="tabular-nums">
              {fmtShortDate(next.startTs)} · {fmtTime(next.startTs)}–{fmtTime(next.endTs)}
            </span>
            {place && (
              <span className="flex items-center gap-1">
                {place === "Online" ? <MonitorPlay className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
                {place}
              </span>
            )}
            {next.overrideInfo && <span className="rounded-full bg-white/20 px-2 py-0.5 font-medium">{next.overrideInfo.label}</span>}
          </div>
        </button>
        {next.meetingLink && (
          <Button className="bg-white/95 text-slate-900 hover:bg-white" onClick={() => joinMeeting(next.meetingLink!, next.accessCode, next.title)}>
            <Video className="h-4 w-4" /> {meetingLabel(next.meetingLink)}
          </Button>
        )}
        {running && (
          <Button className="bg-black/40 text-white hover:bg-black/55" onClick={() => focusLecture(next)}>
            <Timer className="h-4 w-4" /> Fokus
          </Button>
        )}
        {next.meetingLink && next.accessCode && <AccessCodeBadge code={next.accessCode} className="border-white/30 bg-white/15 text-white dark:text-white" />}
      </div>
      {running && (
        <div className="h-1 w-full bg-white/20">
          <div className="h-full bg-white/80 transition-[width] duration-1000" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
    </div>
  );
}
