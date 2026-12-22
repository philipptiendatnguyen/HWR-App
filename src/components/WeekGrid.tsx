import { Lock, MapPin, MonitorPlay, TriangleAlert } from "lucide-react";
import { useMemo } from "react";
import { dateDayKey, dayKey, fmtTime, minutesOfDay } from "../lib/format";
import { conflictOf, firstFit, fitBlock, freeSlots, type TimeBlock } from "../core/timeBlocks";
import type { LectureView } from "../core/types";
import { berlinTs } from "../core/util";
import { dragProps, useBlockDrag, type DragSource, type DropTarget } from "../lib/blockDrag";
import { asSource } from "./TimeBlocks";
import { cx } from "./ui";

const HOUR_PX = 60;
const DEFAULT_FROM_H = 8;
const DEFAULT_TO_H = 18;

const weekdayFmt = new Intl.DateTimeFormat("de-DE", { weekday: "short" });
const dateFmt = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit" });

interface Placed {
  lecture: LectureView;
  top: number;
  height: number;
  lane: number;
  lanes: number;
}

/** Side-by-side lanes for overlapping lectures (greedy interval colouring per overlap cluster). */
function layoutDay(items: LectureView[], fromMin: number, toMin: number): Placed[] {
  const sorted = [...items].sort((a, b) => a.startTs - b.startTs || b.endTs - a.endTs);
  const placed: Placed[] = [];
  let cluster: Placed[] = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];

  const flush = () => {
    const lanes = Math.max(1, laneEnds.length);
    for (const p of cluster) p.lanes = lanes;
    placed.push(...cluster);
    cluster = [];
    laneEnds = [];
  };

  for (const l of sorted) {
    if (cluster.length > 0 && l.startTs >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= l.startTs);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(l.endTs);
    } else laneEnds[lane] = l.endTs;
    clusterEnd = Math.max(clusterEnd, l.endTs);

    const start = Math.max(fromMin, minutesOfDay(l.startTs));
    const durationMin = Math.max(15, Math.round((l.endTs - l.startTs) / 60));
    const end = Math.min(toMin, start + durationMin);
    cluster.push({
      lecture: l,
      top: ((start - fromMin) / 60) * HOUR_PX,
      height: Math.max(22, ((end - start) / 60) * HOUR_PX - 2),
      lane,
      lanes: 1,
    });
  }
  flush();
  return placed;
}

function blockTone(l: LectureView): string {
  if (l.effectiveCancelled) return "border-red-500 bg-red-500/10 text-red-900 dark:text-red-200 bg-stripes";
  if (l.moved) return "border-purple-500 bg-purple-500/15 text-purple-950 dark:text-purple-100";
  if (l.overrideInfo?.kind === "room") return "border-amber-500 bg-amber-400/20 text-amber-950 dark:text-amber-100";
  if (l.effectiveOnline) return "border-sky-500 bg-sky-500/15 text-sky-950 dark:text-sky-100";
  return "border-blue-600 bg-blue-600/12 text-slate-900 dark:text-blue-50";
}

export default function WeekGrid({
  days,
  byDay,
  now,
  onSelect,
  blocks,
  onBlock,
  onDrop,
}: {
  /** Monday … Friday (local noon dates). */
  days: Date[];
  byDay: Map<string, LectureView[]>;
  now: number;
  onSelect: (l: LectureView) => void;
  blocks: TimeBlock[];
  onBlock: (b: TimeBlock) => void;
  onDrop: (s: DragSource, t: DropTarget) => void;
}) {
  const drag = useBlockDrag();
  const todayKey = dayKey(now);

  const { fromH, toH } = useMemo(() => {
    let lo = DEFAULT_FROM_H * 60;
    let hi = DEFAULT_TO_H * 60;
    for (const d of days) {
      for (const l of byDay.get(dateDayKey(d)) ?? []) {
        const s = minutesOfDay(l.startTs);
        lo = Math.min(lo, s);
        hi = Math.max(hi, Math.min(24 * 60, s + Math.round((l.endTs - l.startTs) / 60)));
      }
    }
    return { fromH: Math.floor(lo / 60), toH: Math.min(24, Math.ceil(hi / 60)) };
  }, [days, byDay]);

  const fromMin = fromH * 60;
  const toMin = toH * 60;
  const hours = Array.from({ length: toH - fromH }, (_, i) => fromH + i);
  const bodyHeight = (toH - fromH) * HOUR_PX;
  const nowMin = minutesOfDay(now);
  const nowVisible = nowMin >= fromMin && nowMin <= toMin;

  return (
    <div className="glass overflow-hidden rounded-2xl">
      {/* Day headers */}
      <div className="grid grid-cols-[3.25rem_repeat(5,minmax(0,1fr))] border-b border-slate-900/5 dark:border-white/10">
        <div />
        {days.map((d) => {
          const key = dateDayKey(d);
          const isToday = key === todayKey;
          const count = byDay.get(key)?.length ?? 0;
          return (
            <div key={key} className="border-l border-slate-900/5 px-2 py-2.5 text-center dark:border-white/10">
              <div className={cx("text-xs font-medium uppercase tracking-wide", isToday ? "text-blue-600 dark:text-blue-400" : "text-slate-500 dark:text-neutral-400")}>
                {weekdayFmt.format(d)}
              </div>
              <div
                className={cx(
                  "mx-auto mt-0.5 inline-flex min-w-[3.25rem] justify-center rounded-full px-2 py-0.5 text-sm font-semibold tabular-nums",
                  isToday && "bg-blue-600 text-white",
                )}
              >
                {dateFmt.format(d)}
              </div>
              <div className="mt-0.5 text-[10px] text-slate-400">{count === 0 ? "frei" : `${count} Termin${count === 1 ? "" : "e"}`}</div>
            </div>
          );
        })}
      </div>

      {/* Time grid */}
      <div className="grid grid-cols-[3.25rem_repeat(5,minmax(0,1fr))]">
        <div className="relative" style={{ height: bodyHeight }}>
          {hours.map((h) => (
            <div key={h} className="absolute right-2 -translate-y-1/2 text-[11px] tabular-nums text-slate-400" style={{ top: (h - fromH) * HOUR_PX }}>
              {h > fromH && `${String(h).padStart(2, "0")}:00`}
            </div>
          ))}
        </div>
        {days.map((d) => {
          const key = dateDayKey(d);
          const isToday = key === todayKey;
          const placed = layoutDay(byDay.get(key) ?? [], fromMin, toMin);
          const box = (a: number, b: number) => ({ top: ((minutesOfDay(a) - fromMin) / 60) * HOUR_PX, height: ((b - a) / 3600) * HOUR_PX - 2 });
          const t = drag?.target && dayKey(drag.target.ts) === key ? drag.target : null;
          const slots = drag ? freeSlots(key, byDay.get(key) ?? [], blocks, now, drag.source.block?.id) : [];
          const preview = t && drag ? (t.until ? firstFit(slots, t.ts, t.until, drag.source.seconds) : fitBlock(slots, t.ts, drag.source.seconds)) : null;
          return (
            <div key={key} data-grid-from={(berlinTs(key, 0, 0) ?? 0) + fromMin * 60} data-grid-px={HOUR_PX / 60} className={cx("relative border-l border-slate-900/5 dark:border-white/10", isToday && "bg-blue-600/[0.04]")} style={{ height: bodyHeight }}>
              {hours.map((h) => (
                <div key={h} className="absolute inset-x-0 border-t border-slate-900/5 dark:border-white/5" style={{ top: (h - fromH) * HOUR_PX }} />
              ))}
              {slots.map((s) => (
                <div key={s.from} className="pointer-events-none absolute inset-x-0.5 rounded-lg bg-emerald-600/10 outline-1 outline-dashed outline-emerald-600/40" style={box(s.from, s.to)} />
              ))}
              {preview && (
                <div className="pointer-events-none absolute inset-x-0.5 z-20 rounded-lg bg-emerald-700 px-1.5 py-1 text-[11px] font-semibold tabular-nums text-white" style={box(preview.from, preview.to)}>
                  {fmtTime(preview.from)}–{fmtTime(preview.to)}
                </div>
              )}
              {blocks
                .filter((b) => dayKey(b.startTs) === key)
                .map((b) => {
                  const clash = conflictOf(b, byDay.get(key) ?? []);
                  return (
                    <button
                      key={b.id}
                      {...dragProps(asSource(b), onDrop)}
                      onClick={() => onBlock(b)}
                      title={`${b.title}\n${fmtTime(b.startTs)}–${fmtTime(b.endTs)}${clash ? `\nKollidiert mit ${clash.title}` : ""}`}
                      className={cx(
                        "absolute inset-x-0.5 select-none overflow-hidden rounded-lg border-l-[3px] px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm",
                        clash ? "z-10 border-red-500 bg-red-500/20 text-red-950 dark:text-red-100" : "border-emerald-600 bg-emerald-600/15 text-emerald-950 dark:text-emerald-50",
                        drag?.source.block?.id === b.id && "opacity-40",
                        now >= b.endTs && "opacity-55",
                      )}
                      style={{ ...box(b.startTs, b.endTs), cursor: "grab" }}
                    >
                      <div className="flex items-center gap-1 font-semibold">
                        {clash ? <TriangleAlert className="h-3 w-3 shrink-0" /> : <Lock className="h-3 w-3 shrink-0" />}
                        <span className="truncate">{b.title}</span>
                      </div>
                      {b.endTs - b.startTs >= 45 * 60 && (
                        <div className="tabular-nums opacity-75">
                          {fmtTime(b.startTs)}–{fmtTime(b.endTs)}
                        </div>
                      )}
                    </button>
                  );
                })}
              {placed.map(({ lecture: l, top, height, lane, lanes }) => {
                const running = now >= l.startTs && now < l.endTs && !l.effectiveCancelled;
                const past = now >= l.endTs;
                const compact = height < 48;
                return (
                  <button
                    key={l.uid}
                    onClick={() => onSelect(l)}
                    title={`${l.title}\n${fmtTime(l.startTs)}–${fmtTime(l.endTs)}${l.effectiveRoom ? `\n${l.effectiveRoom}` : ""}`}
                    className={cx(
                      "absolute overflow-hidden rounded-lg border-l-[3px] px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition hover:z-10 hover:brightness-105 focus:z-10 focus:outline-none focus:ring-2 focus:ring-blue-500",
                      blockTone(l),
                      past && !running && "opacity-55",
                      running && "ring-2 ring-green-500",
                    )}
                    style={{
                      top,
                      height,
                      left: `calc(${(lane / lanes) * 100}% + 2px)`,
                      width: `calc(${100 / lanes}% - 4px)`,
                    }}
                  >
                    <div className={cx("font-semibold", compact ? "truncate" : "line-clamp-2", l.effectiveCancelled && "line-through")}>{l.title}</div>
                    {!compact && (
                      <>
                        <div className="mt-0.5 tabular-nums opacity-75">
                          {fmtTime(l.startTs)}–{fmtTime(l.endTs)}
                        </div>
                        {(l.effectiveRoom || l.effectiveOnline) && height >= 70 && (
                          <div className="mt-0.5 flex items-center gap-1 truncate opacity-80">
                            {l.effectiveOnline && !l.effectiveRoom ? <MonitorPlay className="h-3 w-3 shrink-0" /> : <MapPin className="h-3 w-3 shrink-0" />}
                            <span className="truncate">{l.effectiveRoom || "Online"}</span>
                          </div>
                        )}
                        {l.overrideInfo && height >= 88 && <div className="mt-0.5 truncate font-medium">{l.overrideInfo.label}</div>}
                      </>
                    )}
                  </button>
                );
              })}
              {isToday && nowVisible && (
                <div className="pointer-events-none absolute inset-x-0 z-20" style={{ top: ((nowMin - fromMin) / 60) * HOUR_PX }}>
                  <div className="relative h-0.5 bg-red-500">
                    <span className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full bg-red-500" />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
