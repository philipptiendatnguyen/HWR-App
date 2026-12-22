import { ArrowLeft, Loader2, MessageCircle, Pin, RefreshCw, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Conversation } from "../core/moodleCourse";
import { api, errorMessage } from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { useData } from "../lib/store";
import { Badge, Button, Card, EmptyState, ErrorBanner, Skeleton, cx, inputClass } from "./ui";

export interface Partner {
  id: number;
  name: string;
  courseId: number;
}

export const CHAT_EVENT = "hwr-app:chat";
/** Opens a direct message thread (Kurse › Nachrichten). */
export const startChat = (to: { userId: number; name: string }) => {
  sessionStorage.setItem(CHAT_EVENT, JSON.stringify(to));
  window.dispatchEvent(new Event(CHAT_EVENT));
};

/** Pinned project/learning partners (setting "pinned_partners", synced). */
export function usePins() {
  const { settings, updateSetting } = useData();
  const pins: Partner[] = JSON.parse(settings.pinned_partners || "[]");
  return {
    pins,
    isPinned: (id: number) => pins.some((p) => p.id === id),
    togglePin: (p: Partner) => void updateSetting("pinned_partners", JSON.stringify(pins.some((x) => x.id === p.id) ? pins.filter((x) => x.id !== p.id) : [...pins, p])),
  };
}

function Thread({ conv, onBack }: { conv: { convId?: number; userId?: number; name: string }; onBack: () => void }) {
  const [msgs, setMsgs] = useState<Array<{ id: number; mine: boolean; text: string; ts: number }> | null>(conv.convId ? null : []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    if (!conv.convId) return;
    try {
      setMsgs(await api.moodle.messages(conv.convId));
    } catch (e) {
      setErr(errorMessage(e));
    }
  }, [conv.convId]);
  useEffect(() => {
    void load();
    const id = window.setInterval(() => void load(), 20_000);
    return () => window.clearInterval(id);
  }, [load]);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [msgs]);

  async function send() {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await api.moodle.send(conv.convId ? { convId: conv.convId } : { userId: conv.userId }, text.trim());
      setMsgs((m) => [...(m ?? []), { id: Date.now(), mine: true, text: text.trim(), ts: Date.now() / 1000 }]);
      setText("");
      void load();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="flex h-[70dvh] flex-col gap-2 p-3">
      <div className="flex items-center gap-2">
        <Button variant="ghost" className="px-2 py-1" onClick={onBack} aria-label="Zurück">
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <b className="private truncate">{conv.name}</b>
      </div>
      <div className="scroll-area min-h-0 flex-1 space-y-1.5">
        {msgs === null && <Skeleton rows={4} />}
        {msgs?.map((m) => (
          <div key={m.id} className={cx("max-w-[80%] rounded-2xl px-3 py-1.5 text-sm", m.mine ? "ml-auto bg-blue-600 text-white" : "bg-slate-900/10 dark:bg-white/10")}>
            <div className="private whitespace-pre-wrap break-words">{m.text}</div>
            <div className="text-right text-[10px] opacity-60">{fmtDateTime(m.ts)}</div>
          </div>
        ))}
        {msgs?.length === 0 && <p className="text-center text-sm text-slate-500">Noch keine Nachrichten.</p>}
        <div ref={end} />
      </div>
      {err && <p className="text-xs text-red-700 dark:text-red-300">{err}</p>}
      <div className="flex gap-2">
        <input className={cx(inputClass, "flex-1")} placeholder="Nachricht …" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void send()} />
        <Button variant="primary" onClick={() => void send()} disabled={busy} aria-label="Senden">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </div>
    </Card>
  );
}

/** Moodle direct messages as messenger threads, pinned partners on top. */
export function Messages() {
  const { pins } = usePins();
  const [list, setList] = useState<Conversation[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<{ convId?: number; userId?: number; name: string } | null>(() => {
    const p = sessionStorage.getItem(CHAT_EVENT);
    sessionStorage.removeItem(CHAT_EVENT);
    return p ? JSON.parse(p) : null;
  });
  const load = useCallback(() => {
    setErr(null);
    api.moodle.conversations().then(setList, (e) => setErr(errorMessage(e)));
  }, []);
  useEffect(() => {
    load();
    const id = window.setInterval(load, 60_000);
    return () => window.clearInterval(id);
  }, [load]);

  if (open) {
    const conv = open.convId ? open : { ...open, convId: list?.find((c) => c.userId === open.userId)?.id };
    return <Thread key={`${conv.convId}-${conv.userId}`} conv={conv} onBack={() => (setOpen(null), load())} />;
  }
  return (
    <div className="space-y-3">
      {pins.length > 0 && (
        <Card className="space-y-1 p-3">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Angepinnte Lernpartner</div>
          {pins.map((p) => (
            <button key={p.id} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-900/5 dark:hover:bg-white/5" onClick={() => setOpen({ userId: p.id, name: p.name })}>
              <Pin className="h-4 w-4 fill-current text-amber-500 dark:text-amber-300" /> <span className="private">{p.name}</span>
              <MessageCircle className="ml-auto h-4 w-4 text-slate-400" />
            </button>
          ))}
        </Card>
      )}
      <Card className="divide-y divide-slate-900/5 px-4 py-2 dark:divide-white/5">
        <div className="flex items-center justify-between pb-2">
          <span className="text-sm font-medium">Moodle-Nachrichten</span>
          <Button variant="ghost" className="px-2 py-1" onClick={load} aria-label="Aktualisieren">
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
        {err && (
          <div className="py-2">
            <ErrorBanner onRetry={load}>{err}</ErrorBanner>
          </div>
        )}
        {list === null && !err && <Skeleton rows={3} className="py-2" />}
        {list?.length === 0 && <EmptyState icon={<MessageCircle className="h-8 w-8" />} title="Keine Unterhaltungen" text="Schreibe Kommiliton:innen über Kurse › Teilnehmer an." />}
        {list?.map((c) => (
          <button key={c.id} className="flex w-full items-center gap-2 py-2 text-left text-sm" onClick={() => setOpen({ convId: c.id, userId: c.userId ?? undefined, name: c.name })}>
            <div className="min-w-0 flex-1">
              <div className="private truncate font-medium">{c.name}</div>
              <div className="private truncate text-xs text-slate-400">{c.last}</div>
            </div>
            {c.unread > 0 && <Badge tone="blue">{c.unread}</Badge>}
          </button>
        ))}
      </Card>
    </div>
  );
}
