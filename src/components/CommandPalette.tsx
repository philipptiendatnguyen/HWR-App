import { BookOpen, Copy, EyeOff, FileText, LayoutGrid, Search, Timer, Video } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { joinMeeting } from "../lib/meeting";
import { setPrivacy, usePrivacy } from "../lib/privacy";
import { useData } from "../lib/store";
import { focusExam, focusLecture } from "./FocusCountdown";
import { Modal, cx, inputClass } from "./ui";

export const OPEN_COURSE_KEY = "hwr-open-course";
export const OPEN_FILE_KEY = "hwr-open-file";
export const OPEN_EVENT = "hwr-app:open-doc";

interface Cmd {
  id: string;
  icon: ReactNode;
  label: string;
  hint: string;
  run: () => void;
}

/** Ctrl+K / Cmd+K: jump to views, courses and PDFs, join the next meeting or copy its access code. */
export default function CommandPalette<V extends string>({ views, onNavigate }: { views: Array<{ id: V; label: string }>; onNavigate: (v: V) => void }) {
  const { courses, files, lectures, showToast } = useData();
  const privacy = usePrivacy();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
        setQ("");
        setSel(0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const cmds = useMemo<Cmd[]>(() => {
    const now = Date.now() / 1000;
    const openDoc = (key: string, value: string) => {
      sessionStorage.setItem(key, value);
      onNavigate("documents" as V);
      window.dispatchEvent(new Event(OPEN_EVENT));
    };
    const meetings = lectures
      .filter((l) => l.meetingLink && !l.effectiveCancelled && l.endTs > now && l.startTs < now + 7 * 86_400)
      .slice(0, 6)
      .flatMap((l): Cmd[] => [
        ...(l.accessCode
          ? [{ id: `code:${l.uid}`, icon: <Copy className="h-4 w-4" />, label: `Zugangscode kopieren: ${l.title}`, hint: l.accessCode, run: () => void navigator.clipboard.writeText(l.accessCode!).then(() => showToast(`Zugangscode ${l.accessCode} kopiert`)) }]
          : []),
        { id: `join:${l.uid}`, icon: <Video className="h-4 w-4" />, label: `Beitreten: ${l.title}`, hint: new Date(l.startTs * 1000).toLocaleString("de-DE", { weekday: "short", hour: "2-digit", minute: "2-digit" }), run: () => void joinMeeting(l.meetingLink!, l.accessCode, l.title) },
      ]);
    const running = lectures.find((l) => !l.effectiveCancelled && l.startTs <= now && l.endTs > now);
    return [
      ...meetings,
      { id: "focus", icon: <Timer className="h-4 w-4" />, label: running ? `Fokus-Countdown: ${running.title}` : "Klausur-Countdown starten", hint: "Vollbild, dunkel", run: () => (running ? focusLecture(running) : focusExam("Klausur")) },
      { id: "privacy", icon: <EyeOff className="h-4 w-4" />, label: privacy ? "Privacy-Modus beenden" : "Privacy-Modus einschalten", hint: "Noten, Matrikelnummer, Nachrichten", run: () => setPrivacy(!privacy) },
      ...views.map((v) => ({ id: `view:${v.id}`, icon: <LayoutGrid className="h-4 w-4" />, label: v.label, hint: "Ansicht", run: () => onNavigate(v.id) })),
      ...courses.map((c) => ({ id: `course:${c.id}`, icon: <BookOpen className="h-4 w-4" />, label: c.fullname, hint: "Kurs", run: () => openDoc(OPEN_COURSE_KEY, String(c.id)) })),
      ...files
        .filter((f) => /\.pdf$/i.test(f.filename))
        .map((f) => ({ id: `file:${f.id}`, icon: <FileText className="h-4 w-4" />, label: f.filename, hint: f.courseName, run: () => openDoc(OPEN_FILE_KEY, f.id) })),
    ];
  }, [courses, files, lectures, views, onNavigate, showToast, privacy]);

  const hits = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return cmds.filter((c) => terms.every((t) => `${c.label} ${c.hint}`.toLowerCase().includes(t))).slice(0, 40);
  }, [cmds, q]);

  const run = (c: Cmd | undefined) => {
    if (!c) return;
    setOpen(false);
    c.run();
  };

  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Schnellsuche">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        <input
          autoFocus
          className={cx(inputClass, "pl-9")}
          placeholder="Kurs, PDF, Ansicht oder Meeting …"
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(hits.length - 1, s + 1)));
            else if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
            else if (e.key === "Enter") run(hits[sel]);
          }}
        />
      </div>
      <ul className="mt-2 max-h-[50vh] overflow-y-auto">
        {hits.map((c, i) => (
          <li key={c.id}>
            <button
              onMouseEnter={() => setSel(i)}
              onClick={() => run(c)}
              className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm", i === sel && "bg-blue-600/10")}
            >
              <span className="text-slate-500">{c.icon}</span>
              <span className="min-w-0 flex-1 truncate">{c.label}</span>
              <span className="max-w-[40%] shrink-0 truncate text-xs text-slate-400">{c.hint}</span>
            </button>
          </li>
        ))}
        {hits.length === 0 && <li className="px-3 py-4 text-sm text-slate-500">Nichts gefunden.</li>}
      </ul>
    </Modal>
  );
}
