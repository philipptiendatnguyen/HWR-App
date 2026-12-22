import {
  Archive,
  CheckSquare,
  ChevronDown,
  CloudDownload,
  CloudOff,
  Download,
  Eye,
  File,
  FileImage,
  FileSearch,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  HardDriveDownload,
  Loader2,
  Pencil,
  Presentation,
  Search,
  Sparkles,
  Highlighter,
  Printer,
  Square,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import { Badge, Button, Card, EmptyState, Modal, Segmented, cx, inputClass, type BadgeTone } from "../components/ui";
import type { DocTextRow } from "../core/db";
import type { FileItem } from "../core/types";
import { api, errorMessage } from "../lib/api";
import PdfViewer from "../components/PdfViewer";
import { OPEN_COURSE_KEY, OPEN_EVENT, OPEN_FILE_KEY } from "../components/CommandPalette";
import { LAST_FILE_KEY, openCopilot } from "../lib/nav";
import { parsePdfMarks } from "../lib/pdfMarks";
import { printFile } from "../lib/printing";
import { analyzeFiles, extractKind, extractText, loadDocTexts, needsAnalysis, searchPages } from "../lib/docText";
import {
  autoTopics,
  createAiTopics,
  emptyOrg,
  newFolderId,
  orgFromTopics,
  parseAiTopics,
  parseDocOrg,
  topicsFromAi,
  type CourseOrg,
  type TopicGroup,
  type TopicSource,
} from "../lib/docTopics";
import { fileKind, fmtDate, fmtSize } from "../lib/format";
import { openUrl } from "../lib/open";
import { IS_IOS, IS_MOBILE, useCompactLayout } from "../lib/platform";
import { useData } from "../lib/store";

interface ExportProgress {
  done: number;
  total: number;
}

type DocsMode = "auto" | "manual";

const KIND_ICON = {
  pdf: FileText,
  image: FileImage,
  slides: Presentation,
  doc: FileText,
  sheet: FileSpreadsheet,
  archive: Archive,
  video: FileVideo,
  other: File,
} as const;

const KIND_COLOR = {
  pdf: "text-red-500",
  image: "text-pink-500",
  slides: "text-orange-500",
  doc: "text-blue-500",
  sheet: "text-green-600",
  archive: "text-amber-600",
  video: "text-purple-500",
  other: "text-slate-400",
} as const;

const SOURCE_LABEL: Record<TopicSource, { label: string; tone: BadgeTone }> = {
  ki: { label: "KI", tone: "purple" },
  abschnitt: { label: "Moodle-Abschnitt", tone: "slate" },
  reihe: { label: "Reihe", tone: "slate" },
  schlagwort: { label: "Schlagwort", tone: "slate" },
  sonstige: { label: "", tone: "slate" },
};

const DRAG_TYPE = "text/x-hwr-app-file";

const TEXT_EXT = /\.(txt|md|csv|json|xml|log|ics|tex|py|java|js|ts|c|cpp|h|sql|html?)$/i;

/** Text content for preview: plain text files directly, Office files via the local text extraction. */
function useTextPreview(file: FileItem | null, blob: Blob | null) {
  const [text, setText] = useState<{ title: string | null; headings: string[]; body: string } | null>(null);
  useEffect(() => {
    setText(null);
    if (!file || !blob) return;
    let cancelled = false;
    (async () => {
      if (TEXT_EXT.test(file.filename) || blob.type.startsWith("text/")) {
        const body = (await blob.text()).slice(0, 200_000);
        if (!cancelled) setText({ title: null, headings: [], body });
      } else if (extractKind(file)) {
        const x = await extractText(file, blob);
        if (!cancelled) setText({ title: x.title, headings: x.headings, body: x.text.slice(0, 20_000) });
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [file, blob]);
  return text;
}

function FilePreview({
  preview,
  onClose,
  onExport,
  onOpenExternal,
}: {
  preview: { file: FileItem; url: string; blob: Blob; page?: number } | null;
  onClose: () => void;
  onExport: (f: FileItem) => void;
  onOpenExternal: (f: FileItem) => void;
}) {
  const compact = useCompactLayout();
  const kind = preview ? fileKind(preview.file.filename, preview.file.mimetype) : "other";
  const wantsText = !!preview && kind !== "pdf" && kind !== "image" && kind !== "video";
  const text = useTextPreview(wantsText ? preview.file : null, wantsText ? preview.blob : null);
  // Own viewer by default (keeps page and zoom across devices, markers); the browser view stays available.
  const [browserView, setBrowserView] = useState(false);
  const { settings } = useData();
  if (!preview) return null;
  const { file, url: src, blob } = preview;
  // Inline PDF iframes stay blank on iOS and in Android WebViews → PDF.js canvas renderer there.
  const pdfViaCanvas = IS_MOBILE || IS_IOS || compact || !browserView;
  const stars = parsePdfMarks(settings.pdf_marks)[preview.file.id]?.stars ?? [];
  return (
    <Modal open wide onClose={onClose} title={<span className="truncate">{file.filename}</span>}>
      <div className="flex h-[calc(90dvh-9rem)] min-h-64 flex-col gap-3">
        <div className="min-h-0 flex-1">
          {kind === "pdf" ? (
            pdfViaCanvas ? (
              <PdfViewer blob={blob} page={preview.page} fileId={file.id} />
            ) : (
              <iframe key={preview.page} src={preview.page ? `${src}#page=${preview.page}` : src} title={file.filename} className="h-full w-full rounded-xl border-0 bg-white" />
            )
          ) : kind === "image" ? (
            <div className="flex h-full items-center justify-center overflow-auto">
              <img src={src} alt={file.filename} className="max-h-full max-w-full rounded-xl object-contain" />
            </div>
          ) : kind === "video" ? (
            <video src={src} controls playsInline className="h-full w-full rounded-xl bg-black" />
          ) : text ? (
            <div className="scroll-area h-full rounded-xl bg-white/60 p-4 dark:bg-white/5">
              {text.title && <div className="mb-1 font-semibold">{text.title}</div>}
              {text.headings.length > 0 && (
                <ul className="mb-3 list-disc pl-5 text-sm text-slate-600 dark:text-neutral-300">
                  {text.headings.slice(0, 30).map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              )}
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{text.body || "(kein Text gefunden)"}</pre>
            </div>
          ) : (
            <EmptyState
              icon={<Eye className="h-8 w-8" />}
              title="Keine integrierte Vorschau für dieses Format"
              text="Lade die Datei herunter oder öffne sie in einer passenden App."
            />
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {kind === "pdf" && !IS_MOBILE && !IS_IOS && !compact && (
            <Button onClick={() => setBrowserView((v) => !v)}>
              <Highlighter className="h-4 w-4" /> {browserView ? "Markieren" : "Browser-Ansicht"}
            </Button>
          )}
          {kind === "pdf" && (
            <Button onClick={() => (onClose(), openCopilot(file.id))}>
              <Sparkles className="h-4 w-4" /> KI-Copilot
            </Button>
          )}
          <Button onClick={() => printFile(file, blob, stars, settings.print_email)}>
            <Printer className="h-4 w-4" /> Drucken
          </Button>
          <Button onClick={() => onOpenExternal(file)}>
            <FolderOpen className="h-4 w-4" />
            {api.isNative ? "Extern öffnen" : "In neuem Tab öffnen"}
          </Button>
          <Button variant="primary" onClick={() => onExport(file)}>
            <Download className="h-4 w-4" />
            Herunterladen
          </Button>
        </div>
      </div>
    </Modal>
  );
}

interface RowActions {
  onToggle: (f: FileItem) => void;
  onPreview: (f: FileItem) => void;
  onOffline: (f: FileItem) => void;
  onRemoveOffline: (f: FileItem) => void;
  onExport: (f: FileItem) => void;
}

function FileRow({
  f,
  selected,
  busy,
  text,
  actions,
  draggable,
  children,
}: {
  f: FileItem;
  selected: boolean;
  busy: boolean;
  text?: DocTextRow;
  actions: RowActions;
  draggable?: boolean;
  children?: ReactNode;
}) {
  const kind = fileKind(f.filename, f.mimetype);
  const Icon = KIND_ICON[kind];
  const iconBtn = "rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10";
  return (
    <div
      draggable={draggable}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, f.id);
        e.dataTransfer.setData("text/plain", f.filename);
        e.dataTransfer.effectAllowed = "move";
      }}
      className={cx("flex items-start gap-3 px-4 py-2 hover:bg-slate-900/[0.03] dark:hover:bg-white/5", draggable && "cursor-grab active:cursor-grabbing")}
    >
      {draggable && <GripVertical className="mt-1 hidden h-4 w-4 shrink-0 text-slate-300 sm:block" />}
      <button onClick={() => actions.onToggle(f)} className="mt-0.5 text-slate-400" aria-label="Auswählen">
        {selected ? <CheckSquare className="h-4 w-4 text-blue-600" /> : <Square className="h-4 w-4" />}
      </button>
      <Icon className={cx("mt-0.5 h-5 w-5 shrink-0", KIND_COLOR[kind])} />
      <div className="min-w-0 flex-1">
        <button className="block w-full min-w-0 text-left" onClick={() => actions.onPreview(f)}>
          <div className="truncate text-sm font-medium">{f.filename}</div>
          <div className="flex items-center gap-2 truncate text-xs text-slate-500 dark:text-neutral-400">
            {text && !text.error && text.title && text.title !== f.filename.replace(/\.[^.]+$/, "") && <span className="truncate">„{text.title}“</span>}
            {text && !text.error && text.pages > 0 && <span className="shrink-0">{text.pages} S.</span>}
            {!text && f.moduleName !== f.filename && <span className="truncate">{f.moduleName}</span>}
            {f.size > 0 && <span className="shrink-0">{fmtSize(f.size)}</span>}
            {f.timeModified > 0 && <span className="shrink-0">{fmtDate(f.timeModified)}</span>}
            {f.cachedTs && (
              <span className="flex items-center gap-0.5 text-green-600">
                <HardDriveDownload className="h-3 w-3" /> offline
              </span>
            )}
          </div>
        </button>
        {children}
      </div>
      {busy ? (
        <Loader2 className="mt-1 h-4 w-4 animate-spin text-slate-400" />
      ) : (
        <div className="flex shrink-0 items-center">
          <button title="Vorschau" onClick={() => actions.onPreview(f)} className={iconBtn}>
            <Eye className="h-4 w-4" />
          </button>
          {f.cachedTs ? (
            <button title="Offline-Kopie entfernen" onClick={() => actions.onRemoveOffline(f)} className={cx(iconBtn, "text-green-600")}>
              <CloudOff className="h-4 w-4" />
            </button>
          ) : (
            <button title="Offline speichern" onClick={() => actions.onOffline(f)} className={iconBtn}>
              <CloudDownload className="h-4 w-4" />
            </button>
          )}
          <button title="Exportieren" onClick={() => actions.onExport(f)} className={iconBtn}>
            <Download className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function Documents() {
  const { files, replaceFile, showToast, settings, updateSetting } = useData();
  const compact = useCompactLayout();
  const mode: DocsMode = settings.docs_mode === "manual" ? "manual" : "auto";
  const aiOn = (settings.ai_mode ?? "off") !== "off";
  const aiTopics = useMemo(() => parseAiTopics(settings.doc_topics_ai), [settings.doc_topics_ai]);
  const org = useMemo(() => parseDocOrg(settings.doc_org), [settings.doc_org]);

  const [query, setQuery] = useState("");
  const [course, setCourse] = useState<number | "all">("all");
  // Command palette (Ctrl+K): open a course or a PDF directly.
  useEffect(() => {
    const take = () => {
      const c = sessionStorage.getItem(OPEN_COURSE_KEY);
      const f = sessionStorage.getItem(OPEN_FILE_KEY);
      sessionStorage.removeItem(OPEN_COURSE_KEY);
      sessionStorage.removeItem(OPEN_FILE_KEY);
      if (c) setCourse(Number(c));
      if (f) api.fileObjectUrl(f).then(setPreview, (e) => showToast(errorMessage(e)));
    };
    take();
    window.addEventListener(OPEN_EVENT, take);
    return () => window.removeEventListener(OPEN_EVENT, take);
  }, [showToast]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<{ file: FileItem; url: string; blob: Blob; page?: number } | null>(null);
  // Remember the last opened file per course (shown on the timetable cards).
  useEffect(() => {
    if (preview?.file) localStorage.setItem(LAST_FILE_KEY(preview.file.courseId), JSON.stringify({ id: preview.file.id, name: preview.file.filename }));
  }, [preview?.file]);
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [texts, setTexts] = useState<Map<string, DocTextRow>>(new Map());
  const [analysis, setAnalysis] = useState<{ courseId: number; done: number; total: number; name: string } | null>(null);
  const [aiBusy, setAiBusy] = useState<number | null>(null);
  const [tagFilter, setTagFilter] = useState<Record<number, string | null>>({});
  const [dragOver, setDragOver] = useState<string | null>(null);

  useEffect(() => {
    loadDocTexts().then(setTexts).catch(() => undefined);
  }, []);

  // Object URLs of previews must be released again.
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);

  const courses = useMemo(() => {
    const map = new Map<number, string>();
    for (const f of files) map.set(f.courseId, f.courseName);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "de"));
  }, [files]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return files.filter((f) => {
      if (course !== "all" && f.courseId !== course) return false;
      if (terms.length === 0) return true;
      const t = texts.get(f.id);
      const hay = `${f.filename} ${f.moduleName} ${f.section} ${f.courseName} ${t?.title ?? ""} ${t?.headings.join(" ") ?? ""}`.toLowerCase();
      return terms.every((x) => hay.includes(x));
    });
  }, [files, query, course, texts]);

  const byCourse = useMemo(() => {
    const map = new Map<number, { name: string; all: FileItem[]; shown: FileItem[] }>();
    for (const f of files) {
      if (course !== "all" && f.courseId !== course) continue;
      const c = map.get(f.courseId) ?? { name: f.courseName, all: [], shown: [] };
      c.all.push(f);
      map.set(f.courseId, c);
    }
    for (const f of filtered) map.get(f.courseId)?.shown.push(f);
    return [...map.entries()].filter(([, c]) => c.shown.length > 0).sort((a, b) => a[1].name.localeCompare(b[1].name, "de"));
  }, [files, filtered, course]);

  const setBusyFor = (id: string, on: boolean) =>
    setBusy((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /** Runs a file action with a spinner; caches the file first if needed and updates the list. */
  async function withFile<T>(f: FileItem, action: () => Promise<T>): Promise<T | undefined> {
    setBusyFor(f.id, true);
    try {
      return await action();
    } catch (e) {
      showToast(errorMessage(e));
      return undefined;
    } finally {
      setBusyFor(f.id, false);
      if (!f.cachedTs) api.files().then((all) => all.filter((x) => x.id === f.id).forEach(replaceFile));
    }
  }

  const actions: RowActions = {
    onToggle: (f) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(f.id)) next.delete(f.id);
        else next.add(f.id);
        return next;
      }),
    onPreview: (f) =>
      withFile(f, async () => {
        setPreview(await api.fileObjectUrl(f.id));
      }),
    onOffline: (f) =>
      withFile(f, async () => {
        replaceFile(await api.downloadFile(f.id));
        showToast(`„${f.filename}“ ist offline verfügbar`);
      }),
    onRemoveOffline: (f) =>
      withFile(f, async () => {
        await api.removeOffline(f.id);
        replaceFile({ ...f, cachedTs: null });
      }),
    onExport: (f) =>
      withFile(f, async () => {
        const result = await api.exportFile(f.id);
        if (result) showToast(result.message);
      }),
  };

  const openExternal = (f: FileItem) => withFile(f, () => api.openWithSystem(f.id));

  async function exportZip(ids: string[], name: string) {
    if (ids.length === 0) return;
    try {
      setExportProgress({ done: 0, total: ids.length });
      const { result, failed } = await api.exportZip(ids, name, (done, total) => setExportProgress({ done, total }));
      if (result) {
        showToast(result.message + (failed.length > 0 ? ` (${failed.length} Datei(en) übersprungen)` : ""));
        setSelected(new Set());
      }
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setExportProgress(null);
      api.files().then((all) => all.forEach(replaceFile));
    }
  }

  /** All files of a module as single files (no ZIP). */
  async function exportEach(ids: string[], name: string) {
    if (ids.length === 0) return;
    try {
      setExportProgress({ done: 0, total: ids.length });
      const r = await api.exportEach(ids, name, (done, total) => setExportProgress({ done, total }));
      if (r) showToast(`${r.saved} Datei(en) gespeichert – ${r.where}${r.failed.length ? ` (${r.failed.length} fehlgeschlagen)` : ""}`);
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setExportProgress(null);
      api.files().then((all) => all.forEach(replaceFile));
    }
  }

  /** Offline course package: every file kept locally + page text index for the full-text search. */
  async function offlineCourse(courseId: number, courseFiles: FileItem[]) {
    const missing = courseFiles.filter((f) => !f.cachedTs);
    const size = missing.reduce((s, f) => s + f.size, 0);
    if (missing.length && !window.confirm(`${missing.length} Datei(en)${size ? ` (${fmtSize(size)})` : ""} werden heruntergeladen und offline gespeichert. Fortfahren?`)) return;
    const index = courseFiles.filter((f) => extractKind(f) && !texts.get(f.id)?.pageTexts);
    const total = missing.length + index.length;
    setAnalysis({ courseId, done: 0, total, name: "" });
    try {
      for (const [i, f] of missing.entries()) {
        setAnalysis({ courseId, done: i, total, name: f.filename });
        try {
          replaceFile(await api.downloadFile(f.id));
        } catch {
          /* counted below */
        }
      }
      await analyzeFiles(index, (done, _t, name) => setAnalysis({ courseId, done: missing.length + done, total, name }));
      setTexts(await loadDocTexts());
      const all = await api.files();
      all.forEach(replaceFile);
      const left = all.filter((f) => f.courseId === courseId && !f.cachedTs).length;
      showToast(left ? `${left} Datei(en) konnten nicht gespeichert werden` : "Kurs ist offline verfügbar – Inhalte durchsuchbar");
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setAnalysis(null);
    }
  }

  const pageHits = useMemo(() => (query.trim().length >= 3 ? searchPages(texts, query.trim()) : []), [texts, query]);

  // ---------------------------------------------------------------- analysis & AI

  async function analyze(courseId: number, courseFiles: FileItem[]) {
    const todo = needsAnalysis(courseFiles, texts);
    if (todo.length === 0) return showToast("Alle Unterlagen dieses Kurses sind bereits analysiert.");
    const download = todo.filter((f) => !f.cachedTs);
    const size = download.reduce((s, f) => s + f.size, 0);
    if (
      download.length > 0 &&
      !window.confirm(
        `${todo.length} Datei(en) werden lokal analysiert. Dafür werden ${download.length} Datei(en)${size ? ` (${fmtSize(size)})` : ""} heruntergeladen und offline gespeichert. Fortfahren?`,
      )
    )
      return;
    setAnalysis({ courseId, done: 0, total: todo.length, name: "" });
    try {
      await analyzeFiles(todo, (done, total, name) => setAnalysis({ courseId, done, total, name }));
      setTexts(await loadDocTexts());
      api.files().then((all) => all.forEach(replaceFile));
      showToast(`${todo.length} Datei(en) analysiert – Themen wurden aktualisiert`);
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setAnalysis(null);
    }
  }

  async function makeAiTopics(courseId: number, name: string, courseFiles: FileItem[]) {
    setAiBusy(courseId);
    try {
      const entry = await createAiTopics(name, courseFiles, texts);
      await updateSetting("doc_topics_ai", JSON.stringify({ ...aiTopics, [courseId]: entry }));
      showToast(`${entry.topics.length} Themen von der KI erstellt`);
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setAiBusy(null);
    }
  }

  async function dropAiTopics(courseId: number) {
    const next = { ...aiTopics };
    delete next[courseId];
    await updateSetting("doc_topics_ai", JSON.stringify(next));
  }

  // ---------------------------------------------------------------- manual folders + tags

  async function saveOrg(courseId: number, next: CourseOrg) {
    try {
      await updateSetting("doc_org", JSON.stringify({ ...org, [courseId]: next }));
    } catch (e) {
      showToast(errorMessage(e));
    }
  }

  const orgOf = (courseId: number): CourseOrg => org[courseId] ?? emptyOrg();

  function addFolder(courseId: number) {
    const name = window.prompt("Name des neuen Ordners:")?.trim();
    if (!name) return;
    const o = orgOf(courseId);
    void saveOrg(courseId, { ...o, folders: [...o.folders, { id: newFolderId(), name }] });
  }

  function renameFolder(courseId: number, id: string) {
    const o = orgOf(courseId);
    const cur = o.folders.find((x) => x.id === id);
    const name = window.prompt("Ordner umbenennen:", cur?.name)?.trim();
    if (!name) return;
    void saveOrg(courseId, { ...o, folders: o.folders.map((x) => (x.id === id ? { ...x, name } : x)) });
  }

  function deleteFolder(courseId: number, id: string) {
    const o = orgOf(courseId);
    const name = o.folders.find((x) => x.id === id)?.name;
    if (!window.confirm(`Ordner „${name}“ löschen? Die Dateien landen wieder unter „Ohne Ordner“.`)) return;
    const assign = Object.fromEntries(Object.entries(o.assign).filter(([, fid]) => fid !== id));
    void saveOrg(courseId, { ...o, folders: o.folders.filter((x) => x.id !== id), assign });
  }

  function moveFile(courseId: number, fileId: string, folderId: string | null) {
    const o = orgOf(courseId);
    const assign = { ...o.assign };
    if (folderId) assign[fileId] = folderId;
    else delete assign[fileId];
    void saveOrg(courseId, { ...o, assign });
  }

  function addTag(courseId: number, fileId: string) {
    const tag = window.prompt("Tag hinzufügen (z. B. „Klausurrelevant“):")?.trim();
    if (!tag) return;
    const o = orgOf(courseId);
    const cur = o.tags[fileId] ?? [];
    if (cur.includes(tag)) return;
    void saveOrg(courseId, { ...o, tags: { ...o.tags, [fileId]: [...cur, tag] } });
  }

  function removeTag(courseId: number, fileId: string, tag: string) {
    const o = orgOf(courseId);
    const rest = (o.tags[fileId] ?? []).filter((t) => t !== tag);
    const tags = { ...o.tags };
    if (rest.length) tags[fileId] = rest;
    else delete tags[fileId];
    void saveOrg(courseId, { ...o, tags });
  }

  function onDrop(e: DragEvent, courseId: number, folderId: string | null) {
    e.preventDefault();
    setDragOver(null);
    const fileId = e.dataTransfer.getData(DRAG_TYPE);
    if (fileId) moveFile(courseId, fileId, folderId);
  }

  const dropProps = (courseId: number, folderId: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setDragOver(`${courseId}:${folderId ?? "none"}`);
    },
    onDragLeave: () => setDragOver(null),
    onDrop: (e: DragEvent) => onDrop(e, courseId, folderId),
  });

  if (files.length === 0) {
    return (
      <Card>
        <EmptyState
          icon={<FolderOpen className="h-8 w-8" />}
          title="Noch keine Dokumente"
          text="Nach der ersten Synchronisierung erscheinen hier alle Dateien deiner Moodle-Kurse."
        />
      </Card>
    );
  }

  const fileMapAll = new Map(files.map((f) => [f.id, f]));

  return (
    <div className="animate-fade-up">
      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        <Segmented<DocsMode>
          value={mode}
          onChange={(v) => updateSetting("docs_mode", v === "manual" ? "manual" : "")}
          options={[
            { value: "auto", label: "Themen (automatisch)" },
            { value: "manual", label: "Ordner (manuell)" },
          ]}
        />
        <div className="relative min-w-[14rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input className={cx(inputClass, "pl-9")} placeholder={`${files.length} Dateien durchsuchen`} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className={cx(inputClass, "lg:w-64")} value={course} onChange={(e) => setCourse(e.target.value === "all" ? "all" : Number(e.target.value))}>
          <option value="all">Alle Kurse</option>
          {courses.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </div>

      {(selected.size > 0 || exportProgress || analysis) && (
        <div className="glass-strong sticky top-0 z-20 mt-3 flex flex-wrap items-center gap-2 rounded-2xl px-4 py-2.5 shadow-sm">
          {analysis ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="min-w-0 truncate text-sm">
                Analysiere {analysis.done}/{analysis.total} {analysis.name && `· ${analysis.name}`}
              </span>
            </>
          ) : exportProgress ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span className="text-sm">
                Exportiere {exportProgress.done}/{exportProgress.total} …
              </span>
            </>
          ) : (
            <>
              <span className="text-sm font-medium">{selected.size} ausgewählt</span>
              <div className="flex-1" />
              <Button variant="ghost" onClick={() => setSelected(new Set())}>
                Auswahl aufheben
              </Button>
              <Button variant="primary" onClick={() => exportZip([...selected], "HWR-Dokumente")}>
                <Archive className="h-4 w-4" />
                Als ZIP exportieren
              </Button>
            </>
          )}
        </div>
      )}

      {pageHits.length > 0 && (
        <Card className="mt-3 divide-y divide-slate-900/5 dark:divide-white/5">
          <div className="px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Treffer im Text</div>
          {pageHits.map((h) => {
            const f = fileMapAll.get(h.fileId);
            if (!f) return null;
            return (
              <button
                key={`${h.fileId}:${h.page}`}
                className="block w-full px-4 py-2.5 text-left hover:bg-slate-900/[0.03] dark:hover:bg-white/5"
                onClick={() => withFile(f, async () => setPreview({ ...(await api.fileObjectUrl(f.id)), page: h.page }))}
              >
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span className="min-w-0 truncate">{f.filename}</span>
                  <Badge tone="blue">S. {h.page}</Badge>
                </div>
                <div className="line-clamp-2 text-xs text-slate-500 dark:text-neutral-400">{h.snippet}</div>
              </button>
            );
          })}
        </Card>
      )}

      {byCourse.length === 0 && (
        <Card className="mt-4">
          <EmptyState icon={<Search className="h-8 w-8" />} title="Keine Treffer" text="Versuche einen anderen Suchbegriff." />
        </Card>
      )}

      <div className="mt-4 space-y-4">
        {byCourse.map(([courseId, c]) => {
          const shownIds = new Set(c.shown.map((f) => f.id));
          const ids = c.shown.map((f) => f.id);
          const isCollapsed = collapsed.has(courseId);
          const allSelected = ids.every((id) => selected.has(id));
          const pending = needsAnalysis(c.all, texts).length;
          const aiEntry = aiTopics[courseId];
          const o = orgOf(courseId);
          const usedTags = [...new Set(Object.entries(o.tags).filter(([fid]) => shownIds.has(fid)).flatMap(([, t]) => t))].sort();
          const activeTag = tagFilter[courseId] ?? null;

          const autoGroups: TopicGroup[] = mode === "auto" ? (aiEntry ? topicsFromAi(aiEntry, c.all) : autoTopics(c.all, texts)) : [];

          const row = (f: FileItem, manual: boolean) => (
            <FileRow
              key={f.id}
              f={f}
              selected={selected.has(f.id)}
              busy={busy.has(f.id)}
              text={texts.get(f.id)}
              actions={actions}
              draggable={manual && !compact}
            >
              {manual && (
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  {(o.tags[f.id] ?? []).map((t) => (
                    <span key={t} className="inline-flex items-center gap-1 rounded-full bg-blue-600/10 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300">
                      <Tag className="h-3 w-3" />
                      {t}
                      <button onClick={() => removeTag(courseId, f.id, t)} aria-label={`Tag ${t} entfernen`}>
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                  <button onClick={() => addTag(courseId, f.id)} className="rounded-full px-2 py-0.5 text-[11px] text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10">
                    + Tag
                  </button>
                  {(compact || o.folders.length > 0) && (
                    <label className="ml-1 inline-flex items-center gap-1 text-[11px] text-slate-500">
                      <FolderInput className="h-3 w-3" />
                      <select
                        className="rounded-md border border-slate-900/10 bg-transparent px-1 py-0.5 text-[11px] dark:border-white/10"
                        value={o.assign[f.id] ?? ""}
                        onChange={(e) => moveFile(courseId, f.id, e.target.value || null)}
                      >
                        <option value="">Ohne Ordner</option>
                        {o.folders.map((fo) => (
                          <option key={fo.id} value={fo.id}>
                            {fo.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
              )}
            </FileRow>
          );

          return (
            <Card key={courseId} className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                <button
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() =>
                    setCollapsed((prev) => {
                      const next = new Set(prev);
                      if (next.has(courseId)) next.delete(courseId);
                      else next.add(courseId);
                      return next;
                    })
                  }
                >
                  <ChevronDown className={cx("h-4 w-4 shrink-0 transition", isCollapsed && "-rotate-90")} />
                  <span className="truncate font-semibold">{c.name}</span>
                  <Badge tone="slate">{ids.length}</Badge>
                </button>
                <button
                  title={allSelected ? "Auswahl aufheben" : "Alle auswählen"}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10"
                  onClick={() =>
                    setSelected((prev) => {
                      const next = new Set(prev);
                      ids.forEach((id) => (allSelected ? next.delete(id) : next.add(id)));
                      return next;
                    })
                  }
                >
                  {allSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                </button>
                <Button
                  variant="ghost"
                  onClick={() => offlineCourse(courseId, c.all)}
                  disabled={!!analysis}
                  title={c.all.every((f) => f.cachedTs) ? "Offline gespeichert – Inhalte aktualisieren" : "Ganzen Kurs offline speichern"}
                >
                  {c.all.every((f) => f.cachedTs) ? <HardDriveDownload className="h-4 w-4 text-green-600" /> : <CloudDownload className="h-4 w-4" />}
                </Button>
                <Button variant="ghost" onClick={() => exportEach(ids, c.name)} disabled={!!exportProgress} title="Alle Dateien einzeln herunterladen (ohne ZIP)">
                  <Download className="h-4 w-4" />
                </Button>
                <Button variant="ghost" onClick={() => exportZip(ids, c.name)} disabled={!!exportProgress} title="Kurs als ZIP">
                  <Archive className="h-4 w-4" />
                  <span className="hidden sm:inline">ZIP</span>
                </Button>
              </div>

              {!isCollapsed && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-900/5 px-4 py-2 dark:border-white/5">
                  {mode === "auto" ? (
                    <>
                      {pending > 0 && (
                        <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={() => analyze(courseId, c.all)} disabled={!!analysis}>
                          <FileSearch className="h-3.5 w-3.5" /> Inhalte analysieren ({pending})
                        </Button>
                      )}
                      {aiOn && (
                        <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={() => makeAiTopics(courseId, c.name, c.all)} disabled={aiBusy != null}>
                          {aiBusy === courseId ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                          {aiEntry ? "KI-Themen neu erstellen" : "Themen mit KI erstellen"}
                        </Button>
                      )}
                      {aiEntry && (
                        <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={() => dropAiTopics(courseId)}>
                          Ohne KI gruppieren
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        className="px-2 py-1.5 text-xs"
                        onClick={async () => {
                          if (o.folders.length > 0 && !window.confirm("Vorhandene Ordner dieses Kurses durch die Themen ersetzen?")) return;
                          await saveOrg(courseId, { ...orgFromTopics(autoGroups), tags: o.tags });
                          await updateSetting("docs_mode", "manual");
                          showToast("Themen als Ordner übernommen – jetzt frei anpassbar");
                        }}
                      >
                        <FolderInput className="h-3.5 w-3.5" /> Als Ordner übernehmen
                      </Button>
                      {pending > 0 && !aiEntry && <span className="text-[11px] text-slate-400">Analyse verbessert die Themen</span>}
                    </>
                  ) : (
                    <>
                      <Button variant="ghost" className="px-2 py-1.5 text-xs" onClick={() => addFolder(courseId)}>
                        <FolderPlus className="h-3.5 w-3.5" /> Ordner
                      </Button>
                      {o.folders.length === 0 && (
                        <Button
                          variant="ghost"
                          className="px-2 py-1.5 text-xs"
                          onClick={() => saveOrg(courseId, { ...orgFromTopics(aiEntry ? topicsFromAi(aiEntry, c.all) : autoTopics(c.all, texts)), tags: o.tags })}
                        >
                          <FolderInput className="h-3.5 w-3.5" /> Aus Themen vorbelegen
                        </Button>
                      )}
                      {usedTags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <Tag className="ml-1 h-3.5 w-3.5 text-slate-400" />
                          {usedTags.map((t) => (
                            <button
                              key={t}
                              onClick={() => setTagFilter((p) => ({ ...p, [courseId]: activeTag === t ? null : t }))}
                              className={cx(
                                "rounded-full px-2 py-0.5 text-[11px] font-medium",
                                activeTag === t ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-600 dark:bg-white/10 dark:text-neutral-300",
                              )}
                            >
                              {t}
                            </button>
                          ))}
                        </div>
                      )}
                      {!compact && <span className="text-[11px] text-slate-400">Dateien per Drag & Drop in Ordner ziehen</span>}
                    </>
                  )}
                </div>
              )}

              {!isCollapsed &&
                mode === "auto" &&
                autoGroups.map((g) => {
                  const shown = g.fileIds.filter((id) => shownIds.has(id));
                  if (shown.length === 0) return null;
                  const src = SOURCE_LABEL[g.source];
                  return (
                    <div key={g.id} className="border-t border-slate-900/5 dark:border-white/5">
                      <div className="px-4 pb-1 pt-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{g.title}</span>
                          <span className="text-xs text-slate-400">{shown.length}</span>
                          {src.label && <Badge tone={src.tone}>{g.source === "ki" && <Sparkles className="h-3 w-3" />}{src.label}</Badge>}
                        </div>
                        {g.summary && <div className="text-xs text-slate-500 dark:text-neutral-400">{g.summary}</div>}
                      </div>
                      {shown.map((id) => row(fileMapAll.get(id)!, false))}
                    </div>
                  );
                })}

              {!isCollapsed && mode === "manual" && (
                <>
                  {[...o.folders.map((fo) => ({ id: fo.id as string | null, name: fo.name })), { id: null, name: "Ohne Ordner" }].map((folder) => {
                    const fileIds = c.shown
                      .filter((f) => (folder.id ? o.assign[f.id] === folder.id : !o.assign[f.id] || !o.folders.some((x) => x.id === o.assign[f.id])))
                      .filter((f) => !activeTag || (o.tags[f.id] ?? []).includes(activeTag))
                      .map((f) => f.id);
                    if (folder.id == null && fileIds.length === 0 && o.folders.length > 0 && !dragOver) return null;
                    const key = `${courseId}:${folder.id ?? "none"}`;
                    return (
                      <div
                        key={key}
                        {...dropProps(courseId, folder.id)}
                        className={cx(
                          "border-t border-slate-900/5 transition dark:border-white/5",
                          dragOver === key && "bg-blue-600/10 outline-dashed outline-2 -outline-offset-4 outline-blue-500",
                        )}
                      >
                        <div className="flex items-center gap-2 px-4 pb-1 pt-2.5">
                          <FolderOpen className={cx("h-4 w-4", folder.id ? "text-amber-500" : "text-slate-400")} />
                          <span className="text-sm font-semibold">{folder.name}</span>
                          <span className="text-xs text-slate-400">{fileIds.length}</span>
                          {folder.id && (
                            <span className="ml-auto flex items-center">
                              <button onClick={() => renameFolder(courseId, folder.id!)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/10" title="Umbenennen">
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button onClick={() => deleteFolder(courseId, folder.id!)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/10" title="Löschen">
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </span>
                          )}
                        </div>
                        {fileIds.length === 0 ? (
                          <div className="px-4 pb-3 text-xs text-slate-400">{compact ? "Leer – Ordner über die Auswahl an der Datei zuweisen" : "Leer – Dateien hierher ziehen"}</div>
                        ) : (
                          fileIds.map((id) => row(fileMapAll.get(id)!, true))
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </Card>
          );
        })}
      </div>

      <FilePreview preview={preview} onClose={() => setPreview(null)} onExport={actions.onExport} onOpenExternal={openExternal} />
      <div className="mt-6 text-center text-xs text-slate-400">
        Dateien stammen aus Moodle. Analyse und Themen laufen lokal; mit KI werden Titel, Überschriften und Textauszüge an Claude gesendet.{" "}
        <button className="underline" onClick={() => openUrl("https://moodle.hwr-berlin.de/my/courses.php")}>
          Kursübersicht öffnen
        </button>
      </div>
    </div>
  );
}
