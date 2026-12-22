import { Loader2, Mic, Square, Star, StickyNote, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { db } from "../core/db";
import { pdfjs } from "../lib/docText";
import { parsePdfMarks, type PdfMarks } from "../lib/pdfMarks";
import { parsePositions, withPosition } from "../lib/resume";
import { useData } from "../lib/store";
import { cx } from "./ui";

const COLORS = ["#facc15", "#4ade80", "#60a5fa", "#f472b6"];

/** Per-page tools: star, colour highlighter (drag), text note, voice note. */
function PageTools({ fileId, page, marks, save, color }: { fileId: string; page: number; marks: PdfMarks[string]; save: (m: PdfMarks[string]) => void; color: string }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const starred = marks.stars.includes(page);
  const key = `audio:${fileId}:${page}`;
  useEffect(() => {
    let url: string | null = null;
    if (marks.audio.includes(page)) void db.blobs.get(key).then((b) => b && setAudioUrl((url = URL.createObjectURL(b.data))));
    return () => void (url && URL.revokeObjectURL(url));
  }, [key, marks.audio, page]);
  async function record() {
    if (rec) return rec.stop();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const r = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => chunks.push(e.data);
    r.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: r.mimeType });
      await db.blobs.put({ id: key, data: blob, savedTs: Date.now() / 1000 });
      setAudioUrl(URL.createObjectURL(blob));
      save({ ...marks, audio: [...new Set([...marks.audio, page])] });
      setRec(null);
    };
    r.start();
    setRec(r);
  }
  return (
    <div className="flex flex-wrap items-center gap-1 px-1 pt-1 text-xs">
      <span className="text-slate-500">S. {page}</span>
      <button className={cx("flex items-center gap-1 rounded px-1.5 py-0.5", starred ? "bg-amber-400/20 text-amber-700 dark:text-amber-300" : "text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/5")} onClick={() => save({ ...marks, stars: starred ? marks.stars.filter((p) => p !== page) : [...marks.stars, page] })}>
        <Star className={cx("h-3.5 w-3.5", starred && "fill-current")} /> Klausurrelevant
      </button>
      <button className="flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/5" onClick={() => { const t = window.prompt("Notiz zu dieser Seite", marks.notes[page] ?? ""); if (t !== null) save({ ...marks, notes: { ...marks.notes, [page]: t } }); }}>
        <StickyNote className="h-3.5 w-3.5" /> Notiz
      </button>
      <button className={cx("flex items-center gap-1 rounded px-1.5 py-0.5", rec ? "bg-red-500/20 text-red-700 dark:text-red-300" : "text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/5")} onClick={() => void record().catch(() => window.alert("Mikrofon nicht verfügbar"))}>
        {rec ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />} {rec ? "Stopp" : "Sprachnotiz"}
      </button>
      {audioUrl && <audio src={audioUrl} controls className="h-7 max-w-48" />}
      {(marks.hl[page]?.length ?? 0) > 0 && (
        <button className="flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/5" onClick={() => save({ ...marks, hl: { ...marks.hl, [page]: [] } })}>
          <Trash2 className="h-3.5 w-3.5" /> Markierungen
        </button>
      )}
      {marks.notes[page] && <p className="w-full whitespace-pre-wrap rounded bg-amber-300/10 px-2 py-1 text-amber-900 dark:text-amber-100">{marks.notes[page]}</p>}
      <span className="sr-only">{color}</span>
    </div>
  );
}

/**
 * PDF rendered page by page onto canvases with PDF.js – works where <iframe> shows nothing
 * (iOS Safari/WKWebView, Android WebView). Pages render lazily when scrolled into view.
 */
export default function PdfViewer({ blob, page, fileId }: { blob: Blob; page?: number; fileId?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(0);
  const { settings, updateSetting } = useData();
  // Continue at the page and zoom of the last visit (any device); an explicit page (search hit) wins.
  const [start] = useState(() => (fileId ? parsePositions(settings.resume_pdf)[fileId] : undefined));
  const target = page ?? start?.[0];
  const [zoom, setZoomState] = useState(start?.[1] ?? 1);
  const at = useRef({ page: target ?? 1, frac: 0 });
  const saveTimer = useRef<number | undefined>(undefined);
  const resume = useRef(settings.resume_pdf);
  resume.current = settings.resume_pdf;
  const remember = (z: number) => {
    if (!fileId) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void updateSetting("resume_pdf", withPosition(resume.current, fileId, at.current.page, z)), 1500);
  };
  const setZoom = (z: number) => {
    const next = Math.min(4, Math.max(0.5, Math.round(z * 20) / 20));
    setZoomState(next);
    remember(next);
  };
  const onScroll = () => {
    const root = box.current;
    if (!root) return;
    const top = root.getBoundingClientRect().top;
    for (const c of root.querySelectorAll<HTMLCanvasElement>("canvas")) {
      const r = c.getBoundingClientRect();
      if (r.bottom - top <= root.clientHeight * 0.35) continue;
      const n = Number(c.dataset.page);
      const moved = n !== at.current.page;
      at.current = { page: n, frac: Math.max(0, (top - r.top) / r.height) };
      if (moved) remember(zoom);
      return;
    }
  };
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const all = parsePdfMarks(settings.pdf_marks);
  const marks = fileId ? (all[fileId] ?? { stars: [], hl: {}, notes: {}, audio: [] }) : null;
  const [onlyStars, setOnlyStars] = useState(false);
  const [pen, setPen] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ page: number; x: number; y: number; w: number; h: number } | null>(null);
  const save = (m: PdfMarks[string]) => fileId && void updateSetting("pdf_marks", JSON.stringify({ ...all, [fileId]: m }));
  const pos = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const shown = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => !onlyStars || marks?.stars.includes(n));
  const [error, setError] = useState<string | null>(null);
  const docRef = useRef<Awaited<ReturnType<Awaited<ReturnType<typeof pdfjs>>["getDocument"]>["promise"]> | null>(null);

  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    (async () => {
      const lib = await pdfjs();
      const t = lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), verbosity: 0 });
      task = t;
      const doc = await t.promise;
      if (cancelled) return;
      docRef.current = doc;
      setPages(doc.numPages);
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
      docRef.current = null;
      void task?.destroy();
    };
  }, [blob]);

  useEffect(() => {
    const root = box.current;
    if (!root || pages === 0) return;
    const rendered = new Set<number>();
    const render = async (canvas: HTMLCanvasElement) => {
      const n = Number(canvas.dataset.page);
      const doc = docRef.current;
      if (!doc || rendered.has(n)) return;
      rendered.add(n);
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const width = Math.max(200, root.clientWidth - 2) * zoom;
      // iOS limits a canvas to about 16 million pixels.
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5, Math.sqrt(16e6 / ((width * width * base.height) / base.width)));
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
    };
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && void render(e.target as HTMLCanvasElement)),
      { root, rootMargin: "600px 0px" },
    );
    const canvases = root.querySelectorAll<HTMLCanvasElement>("canvas");
    let alive = true;
    void (async () => {
      // Reserve page heights first so jumping to a page (search hit) lands on it.
      const doc = docRef.current;
      const goal = at.current;
      if (doc && (goal.page > 1 || goal.frac > 0 || zoom !== 1)) {
        const vp = (await doc.getPage(1)).getViewport({ scale: 1 });
        const w = Math.max(200, root.clientWidth - 2) * zoom;
        const h = Math.floor((w / vp.width) * vp.height);
        canvases.forEach((c) => ((c.style.width = `${w}px`), (c.style.height = `${h}px`)));
        const el = [...canvases].find((c) => Number(c.dataset.page) >= goal.page) ?? canvases[canvases.length - 1];
        if (el) root.scrollTop += el.getBoundingClientRect().top - root.getBoundingClientRect().top + goal.frac * h;
      }
      if (alive) canvases.forEach((c) => io.observe(c));
    })();
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [pages, target, onlyStars, shown.length, zoom]);

  // Last page seen → document counts as worked through (statistics).
  useEffect(() => {
    const root = box.current;
    const last = root?.querySelector<HTMLCanvasElement>(`canvas[data-page="${pages}"]`);
    if (!root || !last || !marks || marks.read || onlyStars) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && save({ ...marks, read: true }), { root });
    io.observe(last);
    return () => io.disconnect();
  });

  if (error) return <div className="p-4 text-sm text-red-600">PDF konnte nicht angezeigt werden: {error}</div>;
  return (
    <div
      ref={box}
      onScroll={onScroll}
      onWheel={(e) => e.ctrlKey && setZoom(zoom * (e.deltaY < 0 ? 1.1 : 0.9))}
      onTouchStart={(e) => {
        const [a, b] = [e.touches[0], e.touches[1]];
        pinch.current = b ? { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: zoom } : null;
      }}
      onTouchEnd={(e) => {
        // The page is redrawn sharply once the fingers are lifted.
        const p = pinch.current;
        const [a, b] = [e.touches[0] ?? e.changedTouches[1], e.changedTouches[0]];
        pinch.current = null;
        if (p && a && b) setZoom(p.z * (Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / p.d));
      }}
      className={cx("h-full min-h-0 w-full space-y-2 rounded-xl bg-slate-900/5 p-px dark:bg-white/5", zoom > 1 ? "overflow-auto overscroll-contain" : "scroll-area")}
    >
      {pages === 0 ? (
        <div className="flex h-full items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> PDF wird geladen …
        </div>
      ) : (
        <>
          {marks && (
            <div className="sticky left-0 top-0 z-10 flex flex-wrap items-center gap-1 rounded-lg bg-white/90 p-1.5 text-xs shadow-sm backdrop-blur dark:bg-slate-900/90">
              <button className={cx("flex items-center gap-1 rounded px-2 py-1", onlyStars ? "bg-amber-400/20 text-amber-700 dark:text-amber-300" : "text-slate-700 dark:text-slate-300 hover:bg-slate-900/5 dark:hover:bg-white/5")} onClick={() => setOnlyStars((v) => !v)}>
                <Star className="h-3.5 w-3.5" /> Nur Kernfolien ({marks.stars.length})
              </button>
              <span className="ml-auto flex items-center">
                <button aria-label="Verkleinern" className="rounded p-1 hover:bg-slate-900/5 dark:hover:bg-white/10" onClick={() => setZoom(zoom - 0.25)}>
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button title="Auf Breite" className="min-w-11 rounded px-1 py-1 tabular-nums hover:bg-slate-900/5 dark:hover:bg-white/10" onClick={() => setZoom(1)}>
                  {Math.round(zoom * 100)} %
                </button>
                <button aria-label="Vergrößern" className="rounded p-1 hover:bg-slate-900/5 dark:hover:bg-white/10" onClick={() => setZoom(zoom + 0.25)}>
                  <ZoomIn className="h-4 w-4" />
                </button>
              </span>
              <span className="text-slate-500">Marker:</span>
              {COLORS.map((c) => (
                <button key={c} aria-label={`Marker ${c}`} onClick={() => setPen(pen === c ? null : c)} className={cx("h-5 w-5 rounded-full border-2", pen === c ? "border-white" : "border-transparent")} style={{ background: c }} />
              ))}
            </div>
          )}
          {onlyStars && shown.length === 0 && <p className="p-4 text-center text-sm text-slate-400">Noch keine Folie als klausurrelevant markiert.</p>}
          {shown.map((n) => (
            <div key={`${n}:${zoom}`} style={zoom === 1 ? undefined : { width: `${zoom * 100}%` }} className="mx-auto">
              <div
                className={cx("relative", pen && "cursor-crosshair touch-none")}
                onPointerDown={(e) => pen && marks && (e.currentTarget.setPointerCapture(e.pointerId), setDraft({ page: n, ...pos(e), w: 0, h: 0 }))}
                onPointerMove={(e) => draft?.page === n && setDraft((d) => d && { ...d, w: pos(e).x - d.x, h: pos(e).y - d.y })}
                onPointerUp={() => {
                  if (draft && marks && pen && Math.abs(draft.w) > 0.01) {
                    const r: [number, number, number, number, string] = [Math.min(draft.x, draft.x + draft.w), Math.min(draft.y, draft.y + draft.h), Math.abs(draft.w), Math.max(0.012, Math.abs(draft.h)), pen];
                    save({ ...marks, hl: { ...marks.hl, [n]: [...(marks.hl[n] ?? []), r] } });
                  }
                  setDraft(null);
                }}
              >
                <canvas data-page={n} className="mx-auto block min-h-40 w-full rounded bg-white shadow-sm" aria-label={`Seite ${n}`} />
                {[...(marks?.hl[n] ?? []), ...(draft?.page === n ? [[Math.min(draft.x, draft.x + draft.w), Math.min(draft.y, draft.y + draft.h), Math.abs(draft.w), Math.abs(draft.h), pen ?? COLORS[0]] as const] : [])].map(([x, y, w, h, c], i) => (
                  <div key={i} className="pointer-events-none absolute mix-blend-multiply" style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`, background: c, opacity: 0.45 }} />
                ))}
              </div>
              {marks && fileId && <PageTools fileId={fileId} page={n} marks={marks} save={save} color={pen ?? ""} />}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
