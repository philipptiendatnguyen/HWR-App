import { deadlinesOn, parseDual, phaseOn } from "../core/dualStudy";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Copy, Filter, Import, Loader2, RefreshCw, Share2 } from "lucide-react";
import { DayHints, MilestoneBar } from "../components/LectureExtras";
import { PATCH_EVENT, PENDING_PATCH_KEY, PatchImport } from "../components/LectureEditor";
import { useCallback, useEffect, useMemo, useState } from "react";
import LectureCard from "../components/LectureCard";
import MailPreview from "../components/MailPreview";
import NextLectureTimer from "../components/NextLectureTimer";
import WeekGrid from "../components/WeekGrid";
import type { ViewId } from "../components/Layout";
import { Button, Card, EmptyState, Modal, cx } from "../components/ui";
import { api, errorMessage } from "../lib/api";
import { addDays, dateDayKey, dayKey, fmtDayHeader, fmtRelative, fmtShortDate, fmtTime, isoWeek, startOfWeek } from "../lib/format";
import { useCompactLayout, useNow } from "../lib/platform";
import { useSwipePager } from "../lib/swipe";
import { BlockDetail, BlockRow, DropZones, SessionTray, useBlocks } from "../components/TimeBlocks";
import type { TimeBlock } from "../core/timeBlocks";
import { useBlockDrag } from "../lib/blockDrag";
import { OPEN_DAY_EVENT, OPEN_DAY_KEY } from "../lib/nav";
import { useData } from "../lib/store";
import type { LectureView, OverrideInfo } from "../core/types";

const rangeFmt = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit" });
const tabFmt = new Intl.DateTimeFormat("de-DE", { weekday: "short" });

/** Monday-based index (0 = Mo … 6 = So) of a local date. */
const weekdayIndex = (d: Date) => (d.getDay() + 6) % 7;

function useDual() {
  const { settings } = useData();
  return useMemo(() => parseDual(settings.dual_mode), [settings.dual_mode]);
}

const PHASE_STYLE = {
  theorie: "bg-blue-600/10 text-blue-700 dark:text-blue-300",
  praxis: "bg-emerald-600/10 text-emerald-700 dark:text-emerald-300",
} as const;

/** Theory/practice phase and practice report deadlines of a day (dual study mode). */
function DualDayInfo({ dayKey }: { dayKey: string }) {
  const cfg = useDual();
  const phase = phaseOn(cfg, dayKey);
  const due = deadlinesOn(cfg, dayKey);
  if (!phase && !due.length) return null;
  return (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {phase && (
        <span className={cx("rounded-full px-2.5 py-1 text-xs font-medium", PHASE_STYLE[phase.kind])}>
          {phase.kind === "praxis" ? "Praxisphase" : "Theoriephase"} bis {fmtKey(phase.to)}
          {phase.kind === "praxis" && cfg.mute && " · Moodle stumm"}
        </span>
      )}
      {due.map((d) => (
        <span key={d.title} className="rounded-full bg-red-600/10 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300">
          Abgabe: {d.title}
        </span>
      ))}
    </div>
  );
}

function DualWeekInfo({ days }: { days: string[] }) {
  const cfg = useDual();
  if (!cfg.on) return null;
  const phases = [...new Set(days.map((d) => phaseOn(cfg, d)).filter(Boolean))] as NonNullable<ReturnType<typeof phaseOn>>[];
  const due = days.flatMap((d) => deadlinesOn(cfg, d));
  if (!phases.length && !due.length) return null;
  return (
    <div className="mb-3 flex flex-wrap gap-1.5">
      {phases.map((p) => (
        <span key={p.from} className={cx("rounded-full px-2.5 py-1 text-xs font-medium", PHASE_STYLE[p.kind])}>
          {p.kind === "praxis" ? "Praxisphase" : "Theoriephase"} {fmtKey(p.from)}–{fmtKey(p.to)}
        </span>
      ))}
      {due.map((d) => (
        <span key={d.title + d.date} className="rounded-full bg-red-600/10 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300">
          Abgabe {fmtKey(d.date)}: {d.title}
        </span>
      ))}
    </div>
  );
}

const fmtKey = (k: string) => `${k.slice(8, 10)}.${k.slice(5, 7)}.`;

export default function Timetable({ onNavigate }: { onNavigate: (v: ViewId) => void }) {
  const { lectures, showToast, sync, syncing, progress, settings } = useData();
  const now = useNow();
  const compact = useCompactLayout();
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));
  const [selectedDay, setSelectedDay] = useState(() => Math.min(4, weekdayIndex(new Date())));
  const [onlyChanges, setOnlyChanges] = useState(false);
  const { blocks, place } = useBlocks();
  const dragging = useBlockDrag() != null;
  const [block, setBlock] = useState<TimeBlock | null>(null);
  const [detail, setDetail] = useState<LectureView | null>(null);
  const [mailInfo, setMailInfo] = useState<OverrideInfo | null>(null);
  const [feedUrl, setFeedUrl] = useState<string | null>(null);
  const [patchText, setPatchText] = useState<string | null>(null);

  // A3: shared course update (?patch=…, hwrapp://patch?d=…) waiting for confirmation.
  useEffect(() => {
    const take = () => {
      const p = sessionStorage.getItem(PENDING_PATCH_KEY);
      if (!p) return;
      sessionStorage.removeItem(PENDING_PATCH_KEY);
      setPatchText(p);
    };
    take();
    window.addEventListener(PATCH_EVENT, take);
    return () => window.removeEventListener(PATCH_EVENT, take);
  }, []);

  // Jump from the digest, a change or a study block to its day.
  useEffect(() => {
    const take = () => {
      const ts = Number(sessionStorage.getItem(OPEN_DAY_KEY));
      if (!ts) return;
      sessionStorage.removeItem(OPEN_DAY_KEY);
      const d = new Date(ts * 1000);
      setWeekStart(startOfWeek(d));
      setSelectedDay(Math.min(4, weekdayIndex(d)));
    };
    take();
    window.addEventListener(OPEN_DAY_EVENT, take);
    return () => window.removeEventListener(OPEN_DAY_EVENT, take);
  }, []);

  useEffect(() => {
    api.calendarFeedUrl().then(setFeedUrl).catch(() => setFeedUrl(null));
  }, [settings.web_feed_enabled]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const workdays = days.slice(0, 5);

  const byDay = useMemo(() => {
    const map = new Map<string, LectureView[]>();
    for (const l of lectures) {
      if (onlyChanges && !l.overrideInfo && !l.cancelled && l.prevRoom == null && l.prevStart == null) continue;
      const k = dayKey(l.startTs);
      const list = map.get(k) ?? [];
      list.push(l);
      map.set(k, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.startTs - b.startTs);
    return map;
  }, [lectures, onlyChanges]);

  const weekendItems = days.slice(5).flatMap((d) => byDay.get(dateDayKey(d)) ?? []);
  const weekCount = days.reduce((n, d) => n + (byDay.get(dateDayKey(d))?.length ?? 0), 0);
  const isCurrentWeek = dateDayKey(weekStart) === dateDayKey(startOfWeek(new Date()));

  const goWeek = useCallback((delta: number) => setWeekStart((w) => addDays(w, 7 * delta)), []);
  const goToday = useCallback(() => {
    setWeekStart(startOfWeek(new Date()));
    setSelectedDay(Math.min(4, weekdayIndex(new Date())));
  }, []);

  // Keyboard: ← / → switch weeks, T = today (ignored while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (detail || mailInfo || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable))) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft") goWeek(-1);
      else if (e.key === "ArrowRight") goWeek(1);
      else if (e.key.toLowerCase() === "t") goToday();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goWeek, goToday, detail, mailInfo]);

  // Mobile: swipe between days (also across the week boundary); larger touch screens: between weeks.
  const stepDay = useCallback(
    (dir: 1 | -1) => {
      const n = selectedDay + dir;
      if (n > 4) {
        goWeek(1);
        setSelectedDay(0);
      } else if (n < 0) {
        goWeek(-1);
        setSelectedDay(4);
      } else setSelectedDay(n);
    },
    [selectedDay, goWeek],
  );
  const stepWeek = useCallback((dir: 1 | -1) => goWeek(dir), [goWeek]);
  const dayPager = useSwipePager(stepDay, compact);
  const weekPager = useSwipePager(stepWeek, !compact);

  function openLecture(l: LectureView) {
    // Jump to the lecture's week so the grid shows it, then open the details.
    const d = new Date(l.startTs * 1000);
    setWeekStart(startOfWeek(d));
    setSelectedDay(Math.min(4, weekdayIndex(d)));
    setDetail(l);
  }

  async function exportIcs() {
    try {
      const result = await api.exportCalendar();
      if (result) showToast(result.message);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  async function copyFeed() {
    if (!feedUrl) return;
    try {
      await navigator.clipboard.writeText(feedUrl);
      showToast("Abo-Adresse kopiert – im Kalender als Internetkalender hinzufügen");
    } catch {
      window.prompt("Abo-Adresse:", feedUrl);
    }
  }

  async function share() {
    try {
      const s = await api.shareCourse();
      if (!s) {
        showToast("Zum Teilen zuerst in den Einstellungen einen Kurs auswählen");
        return;
      }
      const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
      if (nav.share) {
        await nav.share({ title: "Mein HWR-Stundenplan", text: s.text, url: s.url }).catch(() => undefined);
        return;
      }
      await navigator.clipboard.writeText(s.text);
      showToast("Link kopiert – deine Freunde wählen damit denselben Kurs. Zugangsdaten werden nicht geteilt.");
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  const lastSync = Number(settings.last_sync ?? 0);

  const toolbar = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="glass flex items-center rounded-xl">
        <button className="rounded-l-xl p-2 hover:bg-slate-900/5 dark:hover:bg-white/10" onClick={() => goWeek(-1)} aria-label="Vorherige Woche" title="Vorherige Woche (←)">
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="min-w-[10.5rem] px-1 text-center text-sm font-medium tabular-nums">
          KW {isoWeek(weekStart)} · {rangeFmt.format(weekStart)}–{rangeFmt.format(addDays(weekStart, 4))}
        </div>
        <button className="rounded-r-xl p-2 hover:bg-slate-900/5 dark:hover:bg-white/10" onClick={() => goWeek(1)} aria-label="Nächste Woche" title="Nächste Woche (→)">
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>
      <Button variant={isCurrentWeek ? "ghost" : "secondary"} onClick={goToday} title="Aktuelle Woche (T)">
        Heute
      </Button>
      <Button variant={onlyChanges ? "primary" : "ghost"} onClick={() => setOnlyChanges((v) => !v)} title="Nur Ausfälle, Raum- und Online-Änderungen">
        <Filter className="h-4 w-4" />
        {!compact && "Nur Änderungen"}
      </Button>
      <div className="flex-1" />
      <Button onClick={() => sync()} disabled={syncing} title={progress?.message ?? (lastSync ? `Zuletzt ${fmtRelative(lastSync, now)}` : "Noch nie synchronisiert")}>
        {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        {syncing ? "Synchronisiere …" : "Sync"}
      </Button>
      <Button variant="ghost" onClick={share} title="Kurs mit Freunden teilen">
        <Share2 className="h-4 w-4" />
        {!compact && "Teilen"}
      </Button>
      <Button variant="ghost" onClick={() => { const t = window.prompt("Kurs-Update-Link oder Code einfügen:"); if (t) setPatchText(t); }} title="Kurs-Update (Link/QR-Code) importieren">
        <Import className="h-4 w-4" />
        {!compact && "Import"}
      </Button>
      <Button variant="ghost" onClick={exportIcs} title=".ics exportieren">
        <CalendarPlus className="h-4 w-4" />
        {!compact && ".ics"}
      </Button>
      {feedUrl && (
        <Button variant="ghost" onClick={copyFeed} title={feedUrl}>
          <Copy className="h-4 w-4" />
          {!compact && "Abo"}
        </Button>
      )}
    </div>
  );

  if (lectures.length === 0) {
    return (
      <div className="animate-fade-up">
        {toolbar}
        <Card>
          <EmptyState
            icon={syncing ? <Loader2 className="h-8 w-8 animate-spin" /> : <CalendarDays className="h-8 w-8" />}
            title={syncing ? "Stundenplan wird geladen …" : "Noch kein Stundenplan"}
            text={
              syncing
                ? progress?.message
                : "Synchronisiere oder wähle in den Einstellungen deinen Kurs aus bzw. hinterlege einen ICS-Link."
            }
            action={!syncing && <Button onClick={() => onNavigate("settings")}>Kurs auswählen</Button>}
          />
        </Card>
      </div>
    );
  }

  const selectedDate = workdays[selectedDay];
  const selectedItems = byDay.get(dateDayKey(selectedDate)) ?? [];
  const dayBlocks = onlyChanges ? [] : blocks.filter((b) => dayKey(b.startTs) === dateDayKey(selectedDate));
  const todayKey = dayKey(now);

  return (
    <div className="animate-fade-up">
      <div className="mb-4">
        <NextLectureTimer lectures={lectures} onOpen={openLecture} />
      </div>
      <MilestoneBar fromTs={Math.floor(weekStart.getTime() / 1000)} />
      {toolbar}
      {!onlyChanges && <SessionTray fromDay={dateDayKey(weekStart)} />}

      {compact ? (
        <div>
          <div className="glass mb-3 grid grid-cols-5 gap-1 rounded-2xl p-1">
            {workdays.map((d, i) => {
              const key = dateDayKey(d);
              const n = byDay.get(key)?.length ?? 0;
              return (
                <button
                  key={key}
                  data-drag-tab
                  onClick={() => setSelectedDay(i)}
                  className={cx(
                    "flex flex-col items-center rounded-xl py-1.5 text-xs transition",
                    i === selectedDay ? "bg-blue-600 text-white shadow" : key === todayKey ? "text-blue-600 dark:text-blue-400" : "text-slate-600 dark:text-neutral-300",
                  )}
                >
                  <span className="font-semibold uppercase">{tabFmt.format(d)}</span>
                  <span className="tabular-nums">{rangeFmt.format(d)}</span>
                  <span className={cx("mt-0.5 h-1.5 w-1.5 rounded-full", n > 0 ? (i === selectedDay ? "bg-white" : "bg-blue-500") : "bg-transparent")} />
                </button>
              );
            })}
          </div>
          <div ref={dayPager.ref} style={dayPager.style} {...dayPager.handlers}>
          <h2 className={cx("mb-2 px-1 text-sm font-semibold", dateDayKey(selectedDate) === todayKey ? "text-blue-600 dark:text-blue-400" : "text-slate-500 dark:text-neutral-400")}>
            {fmtDayHeader(Math.floor(selectedDate.getTime() / 1000))}
            {dateDayKey(selectedDate) === todayKey && " · Heute"}
          </h2>
          <DualDayInfo dayKey={dateDayKey(selectedDate)} />
          {dragging && <DropZones day={dateDayKey(selectedDate)} lectures={selectedItems} />}
          {!onlyChanges && !dragging && <DayHints day={selectedItems} />}
          {selectedItems.length + dayBlocks.length === 0 ? (
            <Card className="p-4 text-sm text-slate-500 dark:text-neutral-400">{onlyChanges ? "Keine Änderungen an diesem Tag." : "Frei – keine Veranstaltungen."}</Card>
          ) : (
            <div className="space-y-2.5">
              {[...selectedItems, ...dayBlocks]
                .sort((a, b) => a.startTs - b.startTs)
                .map((x) => ("uid" in x ? <LectureCard key={x.uid} lecture={x} now={now} onShowMail={setMailInfo} /> : <BlockRow key={x.id} block={x} lectures={selectedItems} onOpen={setBlock} />))}
            </div>
          )}
          </div>
          <p className="mt-3 text-center text-xs text-slate-400">Wischen für den nächsten/vorherigen Tag</p>
        </div>
      ) : (
        <>
          {weekCount === 0 && (
            <Card className="mb-3 p-3 text-sm text-slate-500 dark:text-neutral-400">
              {onlyChanges ? "Keine Änderungen in dieser Woche." : "Keine Veranstaltungen in dieser Woche."}
            </Card>
          )}
          <DualWeekInfo days={workdays.map(dateDayKey)} />
          {!onlyChanges &&
            workdays.map((d) => {
              const items = byDay.get(dateDayKey(d)) ?? [];
              return items.length > 1 ? (
                <div key={dateDayKey(d)} className="[&>div]:mb-1">
                  <DayHints day={items} />
                </div>
              ) : null;
            })}
          <div ref={weekPager.ref} style={weekPager.style} {...weekPager.handlers}>
            <WeekGrid days={workdays} byDay={byDay} now={now} onSelect={setDetail} blocks={onlyChanges ? [] : blocks} onBlock={setBlock} onDrop={place} />
          </div>
        </>
      )}

      {weekendItems.length > 0 && (
        <Card className="mt-4 p-3">
          <div className="mb-2 px-1 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-neutral-400">Am Wochenende</div>
          <div className="space-y-1">
            {weekendItems.map((l) => (
              <button
                key={l.uid}
                onClick={() => setDetail(l)}
                className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left text-sm hover:bg-slate-900/5 dark:hover:bg-white/5"
              >
                <span className="w-28 shrink-0 tabular-nums text-slate-500">
                  {fmtShortDate(l.startTs)} {fmtTime(l.startTs)}
                </span>
                <span className={cx("min-w-0 truncate font-medium", l.effectiveCancelled && "line-through")}>{l.title}</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      <Modal open={detail != null} onClose={() => setDetail(null)} title={detail ? fmtDayHeader(detail.startTs) : ""}>
        {detail && (
          <LectureCard
            lecture={detail}
            now={now}
            onShowMail={(info) => {
              setDetail(null);
              setMailInfo(info);
            }}
          />
        )}
      </Modal>
      <BlockDetail block={block} onClose={() => setBlock(null)} />
      <MailPreview info={mailInfo} onClose={() => setMailInfo(null)} />
      <PatchImport text={patchText} onClose={() => setPatchText(null)} />
    </div>
  );
}
