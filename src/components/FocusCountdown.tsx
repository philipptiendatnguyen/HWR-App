import { Eye, Maximize2, Minimize2, Timer, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CAMPUSES, roomInfo } from "../core/campus";
import type { LectureView } from "../core/types";
import { fmtTime } from "../lib/format";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import { AccessCodeBadge } from "./LectureCard";
import { cx } from "./ui";

interface FocusTarget {
  title: string;
  room: string;
  startTs: number;
  /** null = the length is still to be chosen (exam). */
  endTs: number | null;
  /** Timetable entry; room, times and access code follow it. */
  uid?: string;
}
const KEY = "hwr-focus-countdown";
const EVENT = "hwr-app:focus-countdown";

/** Opens the full-screen countdown for a running lecture. */
export function focusLecture(l: LectureView): void {
  window.dispatchEvent(new CustomEvent<FocusTarget>(EVENT, { detail: { uid: l.uid, title: l.title, room: l.effectiveRoom || l.room, startTs: l.startTs, endTs: l.endTs } }));
}
/** Opens the countdown for an exam; its length is chosen there. */
export function focusExam(title: string, room = ""): void {
  window.dispatchEvent(new CustomEvent<FocusTarget>(EVENT, { detail: { title, room, startTs: 0, endTs: null } }));
}

function restore(): FocusTarget | null {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? "null") as FocusTarget | null;
    return t?.endTs && t.endTs > Date.now() / 1000 ? t : null;
  } catch {
    return null;
  }
}

const clock = (s: number) => {
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0"));
  return h === "00" ? `${m}:${sec}` : `${Number(h)}:${m}:${sec}`;
};

/** Calm full-screen countdown for lectures and exams; can shrink to a small pill. */
export default function FocusCountdown() {
  const { lectures } = useData();
  const [target, setTarget] = useState<FocusTarget | null>(restore);
  // After a restart the countdown comes back as the small pill.
  const [mini, setMini] = useState(true);
  const [code, setCode] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      setTarget((e as CustomEvent<FocusTarget>).detail);
      setMini(false);
      setCode(false);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    try {
      if (target?.endTs) localStorage.setItem(KEY, JSON.stringify(target));
      else localStorage.removeItem(KEY);
    } catch {
      /* storage blocked: countdown ends with the page */
    }
  }, [target]);

  const full = !!target && !mini;
  // Keep the screen on while the countdown fills it.
  useEffect(() => {
    if (!full) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const take = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock?.request("screen").then((l) => (gone ? void l.release() : (lock = l)), () => undefined);
    };
    take();
    document.addEventListener("visibilitychange", take);
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setTarget((t) => (t?.endTs ? t : null));
      setMini(true);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      gone = true;
      void lock?.release().catch(() => undefined);
      document.removeEventListener("visibilitychange", take);
      window.removeEventListener("keydown", onKey);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [full]);

  if (!target) return null;
  const live = target.uid ? lectures.find((l) => l.uid === target.uid) : undefined;
  const end = live?.endTs ?? target.endTs;
  if (mini && end) return <Pill end={end} onOpen={() => setMini(false)} onClose={() => setTarget(null)} />;

  const info = roomInfo(live ? live.effectiveRoom || live.room : target.room);
  const place = [info.room && (/^(raum|online)/i.test(info.room) ? info.room : `Raum ${info.room}`), info.house && `Haus ${info.house}`, info.floor, info.campus && CAMPUSES[info.campus].name].filter(Boolean).join(" · ");
  const icon = "flex h-11 w-11 items-center justify-center rounded-full text-neutral-400 hover:bg-white/10 hover:text-white";
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Fokus-Countdown" className="fixed inset-0 z-[70] flex flex-col overflow-y-auto bg-black text-neutral-200" style={{ padding: "max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right)) max(1.25rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left))" }}>
      <div className="flex items-center justify-end gap-1">
        {document.fullscreenEnabled && (
          <button className={icon} aria-label="Vollbild ein oder aus" title="Vollbild" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)}>
            <Maximize2 className="h-5 w-5" />
          </button>
        )}
        {end && (
          <button className={icon} aria-label="Verkleinern" title="Verkleinern (Esc)" onClick={() => setMini(true)}>
            <Minimize2 className="h-5 w-5" />
          </button>
        )}
        <button ref={closeRef} className={icon} aria-label="Countdown beenden" title="Beenden" onClick={() => setTarget(null)}>
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="m-auto flex w-full max-w-3xl flex-col items-center gap-5 py-4 text-center">
        <h2 className="max-w-full text-lg font-medium text-balance break-words text-neutral-300 sm:text-2xl">{live?.title ?? target.title}</h2>
        {end ? (
          <Clock start={live?.startTs ?? target.startTs} end={end} />
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-neutral-400">Wie lange dauert die Klausur? Der Countdown startet sofort.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {[45, 60, 90, 120, 180].map((m) => (
                <button key={m} className="min-h-12 rounded-full border border-white/20 px-5 text-base font-medium hover:bg-white/10" onClick={() => setTarget({ ...target, startTs: Math.floor(Date.now() / 1000), endTs: Math.floor(Date.now() / 1000) + m * 60 })}>
                  {m} min
                </button>
              ))}
            </div>
          </div>
        )}
        {place && <p className="text-sm text-neutral-400 sm:text-base">{place}</p>}
        {live?.accessCode &&
          (code ? (
            <AccessCodeBadge code={live.accessCode} className="border-white/20 bg-white/5 px-4 py-3 text-lg text-neutral-100" />
          ) : (
            <button className="flex min-h-11 items-center gap-2 rounded-full border border-white/15 px-4 text-sm text-neutral-400 hover:text-white" onClick={() => setCode(true)}>
              <Eye className="h-4 w-4" /> Zugangscode zeigen
            </button>
          ))}
      </div>
    </div>,
    document.body,
  );
}

function Clock({ start, end }: { start: number; end: number }) {
  const now = useNow(1000);
  const left = Math.max(0, end - now);
  const share = Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start)));
  return (
    <>
      <div role="timer" aria-label={left ? `Noch ${Math.ceil(left / 60)} Minuten` : "Zeit ist um"} className={cx("font-extralight tabular-nums leading-none text-[clamp(4rem,23vw,12rem)]", left <= 300 ? "text-amber-200" : "text-neutral-100")}>
        {clock(left)}
      </div>
      <div className="h-0.5 w-full max-w-md overflow-hidden rounded-full bg-white/10">
        <div className="h-full bg-neutral-400" style={{ width: `${share * 100}%` }} />
      </div>
      <p className="text-sm text-neutral-400">{left ? `bis ${fmtTime(end)} Uhr` : "Zeit ist um"}</p>
    </>
  );
}

function Pill({ end, onOpen, onClose }: { end: number; onOpen: () => void; onClose: () => void }) {
  const left = Math.max(0, end - useNow(1000));
  return createPortal(
    <div className="fixed bottom-24 left-4 z-40 flex items-center rounded-full bg-black/90 text-white shadow-lg ring-1 ring-white/15 md:bottom-6 md:left-1/2 md:-translate-x-1/2">
      <button className="flex min-h-11 items-center gap-2 pr-1 pl-4 text-sm font-semibold tabular-nums" onClick={onOpen} aria-label="Fokus-Countdown öffnen">
        <Timer className="h-4 w-4" /> {left ? clock(left) : "Zeit ist um"}
      </button>
      <button className="flex h-11 w-10 items-center justify-center text-neutral-400 hover:text-white" onClick={onClose} aria-label="Countdown beenden">
        <X className="h-4 w-4" />
      </button>
    </div>,
    document.body,
  );
}
