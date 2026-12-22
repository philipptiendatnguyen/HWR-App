import { CalendarPlus, GripVertical, Lock, Timer, Trash2, TriangleAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { generateIcs } from "../core/ics";
import { conflictOf, firstFit, fitBlock, freeSlots, MIN_BLOCK, parseBlocks, type TimeBlock } from "../core/timeBlocks";
import type { LectureView } from "../core/types";
import { addDaysKey, berlinDateKey, berlinTs } from "../core/util";
import { api, errorMessage } from "../lib/api";
import { dragProps, type DragSource, type DropTarget } from "../lib/blockDrag";
import { fmtDayHeader, fmtTime } from "../lib/format";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import { openSessions, type OpenSession } from "../lib/studyBlocks";
import { newId, parsePlans } from "../lib/studyPlan";
import { useStudyTimer } from "./ContinueCard";
import { Button, Card, Modal, cx, inputClass } from "./ui";

const mins = (sec: number) => (sec % 3600 ? `${Math.round(sec / 60)} min` : `${sec / 3600} h`);

export function useBlocks() {
  const { settings, updateSetting, lectures, showToast } = useData();
  const blocks = useMemo(() => parseBlocks(settings.time_blocks), [settings.time_blocks]);
  // Blocks older than 60 days are dropped with the next change.
  const save = (list: TimeBlock[]) => updateSetting("time_blocks", JSON.stringify(list.filter((b) => b.endTs > Date.now() / 1000 - 60 * 86_400))).catch((e) => showToast(errorMessage(e)));
  /** Drops a session or an existing block at a time or into a gap. */
  const place = (s: DragSource, t: DropTarget) => {
    const now = Math.floor(Date.now() / 1000);
    const day = berlinDateKey(t.ts);
    const slots = freeSlots(day, lectures.filter((l) => berlinDateKey(l.startTs) === day), blocks, now, s.block?.id);
    const fit = t.until ? firstFit(slots, t.ts, t.until, s.seconds) : fitBlock(slots, t.ts, s.seconds);
    if (!fit) return showToast(t.ts < now ? "Dieser Zeitpunkt ist schon vorbei" : "Dort sind keine 30 Minuten frei");
    const block: TimeBlock = { id: s.block?.id ?? newId("b"), planId: s.planId, topicId: s.topicId, title: s.title, plan: s.plan, startTs: fit.from, endTs: fit.to, lock: true };
    void save([...blocks.filter((b) => b.id !== block.id), block]);
    showToast(`${s.title}: ${fmtDayHeader(fit.from)}, ${fmtTime(fit.from)}–${fmtTime(fit.to)}`);
  };
  return { blocks, save, place };
}

export const asSource = (b: TimeBlock): DragSource => ({ key: b.id, planId: b.planId, topicId: b.topicId, title: b.title, plan: b.plan, seconds: b.endTs - b.startTs, block: b });

/** Open study sessions above the timetable: drag into free time, or tap to choose a gap. */
export function SessionTray({ fromDay }: { fromDay: string }) {
  const { settings } = useData();
  const { blocks, place } = useBlocks();
  const now = useNow();
  const sessions = useMemo(() => openSessions(parsePlans(settings.study_plans), blocks, berlinDateKey(now), now), [settings.study_plans, blocks, now]);
  const [pick, setPick] = useState<OpenSession | null>(null);
  if (!sessions.length) return null;
  return (
    <Card className="mb-3 p-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-semibold">Lerneinheiten einplanen</span>
        <span className="text-xs text-slate-500 dark:text-neutral-400">{window.matchMedia("(pointer: coarse)").matches ? "Gedrückt halten und in eine freie Zeit ziehen, oder antippen" : "In eine freie Zeit ziehen oder anklicken"}</span>
      </div>
      <div className="flex gap-1.5 overflow-x-auto overflow-y-hidden pb-1.5">
        {sessions.map((s) => (
          <button
            key={s.key}
            {...dragProps(s, place)}
            onClick={() => setPick(s)}
            title={`${s.title} · ${s.plan}`}
            className="flex max-w-56 shrink-0 select-none items-center gap-1 rounded-lg bg-emerald-600/10 px-2 py-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300"
          >
            <GripVertical className="h-3.5 w-3.5 shrink-0 opacity-60" />
            <span className="truncate">{s.title}</span>
            <span className="shrink-0 font-normal">{mins(s.seconds)}</span>
          </button>
        ))}
      </div>
      <SlotPicker session={pick} fromDay={fromDay} onClose={() => setPick(null)} />
    </Card>
  );
}

/** Same as dragging, but by tapping a free time (keyboard and screen reader friendly). */
export function SlotPicker({ session, fromDay, onClose }: { session: DragSource | null; fromDay: string; onClose: () => void }) {
  const { lectures } = useData();
  const { blocks, place } = useBlocks();
  const now = Math.floor(Date.now() / 1000);
  if (!session) return null;
  const today = berlinDateKey(now);
  const start = fromDay > today ? fromDay : today;
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(start, i)).map((k) => ({ k, slots: freeSlots(k, lectures.filter((l) => berlinDateKey(l.startTs) === k), blocks, now) }));
  return (
    <Modal open onClose={onClose} title={`${session.title} · ${mins(session.seconds)}`}>
      <ul className="space-y-2.5">
        {days.map(({ k, slots }) => (
          <li key={k}>
            <div className="mb-1 text-xs font-semibold text-slate-500 dark:text-neutral-400">{fmtDayHeader(berlinTs(k, 12, 0)!)}</div>
            <div className="flex flex-wrap gap-1.5">
              {slots.map((s) => (
                <Button key={s.from} className="!px-2.5 !py-1 text-xs tabular-nums" onClick={() => (place(session, { ts: s.from, until: s.to }), onClose())}>
                  {fmtTime(s.from)}–{fmtTime(s.to)}
                </Button>
              ))}
              {!slots.length && <span className="text-xs text-slate-500">Keine freie Zeit</span>}
            </div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/** Free times of the selected day as drop targets while something is dragged (phone layout). */
export function DropZones({ day, lectures }: { day: string; lectures: LectureView[] }) {
  const { blocks } = useBlocks();
  const slots = freeSlots(day, lectures, blocks, Math.floor(Date.now() / 1000));
  return (
    <div className="mb-2 space-y-1.5">
      {slots.map((s) => (
        <div key={s.from} data-slot-from={s.from} data-slot-to={s.to} className="rounded-xl border-2 border-dashed border-emerald-600/50 px-3 py-3 text-center text-xs font-medium text-emerald-800 dark:text-emerald-300">
          Frei {fmtTime(s.from)}–{fmtTime(s.to)}
        </div>
      ))}
      {!slots.length && <div className="rounded-xl px-3 py-3 text-center text-xs text-slate-500">An diesem Tag ist nichts mehr frei.</div>}
    </div>
  );
}

/** One study block in a day list. */
export function BlockRow({ block, lectures, onOpen }: { block: TimeBlock; lectures: LectureView[]; onOpen: (b: TimeBlock) => void }) {
  const clash = conflictOf(block, lectures);
  return (
    <button onClick={() => onOpen(block)} className={cx("flex w-full items-center gap-3 rounded-2xl border-l-4 px-4 py-2.5 text-left text-sm", clash ? "border-red-500 bg-red-500/10" : "border-emerald-600 bg-emerald-600/10")}>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{block.title}</div>
        <div className="truncate text-xs text-slate-600 dark:text-neutral-300">
          {fmtTime(block.startTs)}–{fmtTime(block.endTs)} · {block.plan}
          {clash && ` · kollidiert mit ${clash.title}`}
        </div>
      </div>
      {clash ? <TriangleAlert className="h-4 w-4 shrink-0 text-red-600" /> : <Lock className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />}
    </button>
  );
}

/** Time, timer, export and removal of one block. */
export function BlockDetail({ block, onClose }: { block: TimeBlock | null; onClose: () => void }) {
  const { showToast } = useData();
  const { blocks, save } = useBlocks();
  const timer = useStudyTimer();
  const [draft, setDraft] = useState<{ id: string; from: string; to: string } | null>(null);
  if (!block) return null;
  const d = draft?.id === block.id ? draft : { id: block.id, from: fmtTime(block.startTs), to: fmtTime(block.endTs) };
  const day = berlinDateKey(block.startTs);
  const ts = (v: string) => (/^\d\d:\d\d$/.test(v) ? berlinTs(day, Number(v.slice(0, 2)), Number(v.slice(3))) : null);
  const [from, to] = [ts(d.from), ts(d.to)];
  const valid = from != null && to != null && to - from >= MIN_BLOCK;
  return (
    <Modal open onClose={onClose} title={block.title}>
      <div className="space-y-4 text-sm">
        <div className="text-slate-600 dark:text-neutral-300">
          {fmtDayHeader(block.startTs)} · {block.plan}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-slate-500">
            Von
            <input type="time" step={900} className={inputClass} value={d.from} onChange={(e) => setDraft({ ...d, from: e.target.value })} />
          </label>
          <label className="text-xs text-slate-500">
            Bis
            <input type="time" step={900} className={inputClass} value={d.to} onChange={(e) => setDraft({ ...d, to: e.target.value })} />
          </label>
        </div>
        {!valid && <p className="text-xs text-red-600">Mindestens 30 Minuten</p>}
        <p className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-neutral-400">
          <Lock className="h-3.5 w-3.5 shrink-0" /> Geschützt: Ein Sync ändert oder löscht diesen Block nicht.
        </p>
        <div className="flex flex-wrap gap-2">
          {draft && (
            <Button variant="primary" disabled={!valid} onClick={() => (void save(blocks.map((b) => (b.id === block.id ? { ...b, startTs: from!, endTs: to! } : b))), onClose())}>
              Speichern
            </Button>
          )}
          <Button onClick={() => void timer.toggle(block)}>
            <Timer className="h-4 w-4" /> {timer.isOn(block.planId, block.topicId) ? "Timer stoppen" : "Timer starten"}
          </Button>
          <Button onClick={() => void api.saveIcs(generateIcs([], [block]), "Lernblock.ics").then((r) => r && showToast(r.message), (e) => showToast(errorMessage(e)))}>
            <CalendarPlus className="h-4 w-4" /> .ics
          </Button>
          <Button variant="ghost" onClick={() => (void save(blocks.filter((b) => b.id !== block.id)), onClose())}>
            <Trash2 className="h-4 w-4" /> Entfernen
          </Button>
        </div>
      </div>
    </Modal>
  );
}
