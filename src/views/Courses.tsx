import {
  ArrowLeft, BookOpen, CheckCircle2, ChevronDown, CircleDashed, Download, ExternalLink, FileText, FolderOpen, HardDriveDownload, Link2, Loader2, Lock, MessagesSquare, Search, Send, Upload, Users, Video, XCircle,
  Pin,
  MessageCircle,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import RichText from "../components/RichText";
import { Badge, Button, Card, EmptyState, Segmented, cx, inputClass } from "../components/ui";
import { cmidFromUrl } from "../core/scrapers/moodle";
import type { Assignment, BbbStatus, CourseModule, CourseSection, Discussion, ForumPost, Participant, SubmissionStatus } from "../core/moodleCourse";
import type { Course } from "../core/types";
import { api, errorMessage } from "../lib/api";
import { fmtDateTime, fmtRelative } from "../lib/format";
import { joinMeeting } from "../lib/meeting";
import { openDocument } from "../lib/nav";
import { openUrl } from "../lib/open";
import { useNow } from "../lib/platform";
import { parseResumeCourse, THIS_DEVICE } from "../lib/resume";
import { addVersion } from "../lib/submission";
import { SubmissionCheck, usePreflight, VersionList } from "../components/SubmissionCheck";
import { useData } from "../lib/store";
import { CHAT_EVENT, Messages, startChat, usePins } from "../components/MoodleChat";

/** "WiSe 26/27", "SoSe 2026" … from the course name; null if none. */
function semesterOf(c: Course): string | null {
  const m = /\b(WiSe|WS|SoSe|SS)\s?(\d{2,4}(?:\/\d{2,4})?)/i.exec(`${c.fullname} ${c.shortname}`);
  if (!m) return null;
  return `${/^w/i.test(m[1]) ? "WiSe" : "SoSe"} ${m[2]}`;
}

function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    load().then(
      (data) => alive && setState({ data, error: null, loading: false }),
      (e) => alive && setState({ data: null, error: errorMessage(e), loading: false }),
    );
    return () => {
      alive = false;
    };
  }, [...deps, n]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ...state, reload: () => setN((x) => x + 1) };
}

function Loading({ state, children }: { state: { loading: boolean; error: string | null }; children: ReactNode }) {
  if (state.loading) return <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>;
  if (state.error) return <Card className="p-4 text-sm text-red-600">{state.error}</Card>;
  return <>{children}</>;
}

export default function Courses() {
  const { courses, settings, updateSetting } = useData();
  const [tab, setTab] = useState<"kurse" | "abgaben" | "chat">("kurse");
  const [query, setQuery] = useState("");
  const [sem, setSem] = useState("alle");
  // The course stays open across views and devices until "back" closes it.
  const [open, setOpenState] = useState<Course | null>(() => courses.find((c) => c.id === parseResumeCourse(settings.resume_course)?.id) ?? null);
  const setOpen = (c: Course | null) => {
    setOpenState(c);
    void updateSetting("resume_course", c ? JSON.stringify({ id: c.id, at: Date.now(), device: THIS_DEVICE }) : "");
  };
  useEffect(() => {
    const onChat = () => (setOpenState(null), setTab("chat"));
    window.addEventListener(CHAT_EVENT, onChat);
    return () => window.removeEventListener(CHAT_EVENT, onChat);
  }, []);
  const semesters = useMemo(() => [...new Set(courses.map(semesterOf).filter((s): s is string => !!s))].sort().reverse(), [courses]);
  const list = courses.filter((c) => (sem === "alle" || semesterOf(c) === sem) && `${c.fullname} ${c.shortname}`.toLowerCase().includes(query.toLowerCase()));

  if (open) return <CourseDetail course={open} onBack={() => setOpen(null)} />;
  return (
    <div className="animate-fade-up space-y-3">
      <Segmented value={tab} options={[{ value: "kurse", label: "Kurse", count: courses.length }, { value: "abgaben", label: "Abgaben" }, { value: "chat", label: "Nachrichten" }]} onChange={setTab} />
      {tab === "chat" ? (
        <Messages />
      ) : tab === "abgaben" ? (
        <Assignments courseIds={courses.map((c) => c.id)} />
      ) : (
        <>
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input className={cx(inputClass, "pl-9")} placeholder="Kurs suchen …" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {semesters.length > 1 && <Segmented value={sem} options={[{ value: "alle", label: "Alle" }, ...semesters.map((s) => ({ value: s, label: s }))]} onChange={setSem} />}
          {list.length === 0 ? (
            <Card><EmptyState icon={<BookOpen className="h-8 w-8" />} title="Keine Kurse" text="Synchronisiere, um deine Moodle-Kurse zu laden." /></Card>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {list.map((c) => (
                <Card key={c.id} onClick={() => setOpen(c)} className="p-4">
                  <div className="font-semibold leading-snug">{c.fullname}</div>
                  <div className="mt-1 text-xs text-slate-500">{c.shortname}{semesterOf(c) && ` · ${semesterOf(c)}`}</div>
                </Card>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function CourseDetail({ course, onBack }: { course: Course; onBack: () => void }) {
  const [tab, setTab] = useState<"inhalt" | "teilnehmer" | "abgaben">("inhalt");
  return (
    <div className="animate-fade-up space-y-3">
      <div className="flex items-start gap-2">
        <Button variant="ghost" onClick={onBack} aria-label="Zurück"><ArrowLeft className="h-4 w-4" /></Button>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold leading-snug">{course.fullname}</h2>
          <button className="text-xs text-blue-600 dark:text-blue-400" onClick={() => void openUrl(course.url)}>In Moodle öffnen</button>
        </div>
      </div>
      <Segmented value={tab} options={[{ value: "inhalt", label: "Inhalt" }, { value: "teilnehmer", label: "Teilnehmer" }, { value: "abgaben", label: "Abgaben" }]} onChange={setTab} />
      {tab === "inhalt" && <CourseContent course={course} />}
      {tab === "teilnehmer" && <ParticipantList courseId={course.id} />}
      {tab === "abgaben" && <Assignments courseIds={[course.id]} />}
    </div>
  );
}

const COMPLETION: Record<number, [string, "slate" | "green" | "red", ReactNode]> = {
  0: ["offen", "slate", <CircleDashed className="h-3 w-3" />],
  1: ["erledigt", "green", <CheckCircle2 className="h-3 w-3" />],
  2: ["bestanden", "green", <CheckCircle2 className="h-3 w-3" />],
  3: ["fehlgeschlagen", "red", <XCircle className="h-3 w-3" />],
};

function CourseContent({ course }: { course: Course }) {
  const state = useLoad(() => api.moodle.course(course), [course.id]);
  return (
    <Loading state={state}>
      <div className="space-y-3">
        {(state.data ?? []).filter((s) => s.modules.length || s.summary).map((s, i) => (
          <SectionCard key={i} course={course} section={s} />
        ))}
      </div>
    </Loading>
  );
}

function SectionCard({ course, section }: { course: Course; section: CourseSection }) {
  const { files, showToast } = useData();
  const [busy, setBusy] = useState(false);
  const fileIds = (m: CourseModule) =>
    files.filter((f) => f.courseId === course.id && f.moduleName === m.name && (!m.files.length || m.files.some((x) => x.filename === f.filename))).map((f) => f.id);
  const all = section.modules.flatMap(fileIds);
  async function bulk(kind: "save" | "offline") {
    setBusy(true);
    try {
      if (kind === "save") await api.exportEach(all, `${course.shortname || course.fullname}/${section.name}`, () => undefined);
      else for (const id of all) await api.downloadFile(id);
      showToast(kind === "save" ? `${all.length} Datei(en) gespeichert` : `${all.length} Datei(en) offline verfügbar`);
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="p-3">
      <div className="mb-1 flex items-center gap-2 px-1">
        <h3 className="min-w-0 flex-1 text-sm font-semibold">{section.name}</h3>
        {all.length > 1 && (
          <>
            <Button variant="ghost" disabled={busy} onClick={() => void bulk("save")} title="Alle Dateien einzeln speichern"><Download className="h-4 w-4" /></Button>
            <Button variant="ghost" disabled={busy} onClick={() => void bulk("offline")} title="Abschnitt offline verfügbar machen"><HardDriveDownload className="h-4 w-4" /></Button>
          </>
        )}
      </div>
      {section.summary && <p className="mb-2 whitespace-pre-wrap px-1 text-xs text-slate-500">{section.summary.slice(0, 600)}</p>}
      <div className="divide-y divide-slate-900/5 dark:divide-white/5">
        {section.modules.map((m) => <ModuleRow key={m.cmid} course={course} mod={m} fileIds={fileIds(m)} />)}
      </div>
    </Card>
  );
}

const MOD_ICON: Record<string, ReactNode> = {
  resource: <FileText className="h-4 w-4" />,
  folder: <FolderOpen className="h-4 w-4" />,
  bigbluebuttonbn: <Video className="h-4 w-4" />,
  forum: <MessagesSquare className="h-4 w-4" />,
  url: <Link2 className="h-4 w-4" />,
  assign: <Upload className="h-4 w-4" />,
};

function ModuleRow({ course, mod, fileIds }: { course: Course; mod: CourseModule; fileIds: string[] }) {
  const { files, showToast } = useData();
  const [open, setOpen] = useState(false);
  const c = mod.completion != null ? COMPLETION[mod.completion] : null;
  const expandable = ["forum", "page", "resource", "folder", "label", "bigbluebuttonbn", "quiz"].includes(mod.modname) || !!mod.description;
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) showToast(done);
    } catch (e) {
      showToast(errorMessage(e));
    }
  };
  return (
    <div className="py-2">
      <div className="flex items-center gap-2 px-1">
        <span className="text-slate-500">{MOD_ICON[mod.modname] ?? <BookOpen className="h-4 w-4" />}</span>
        <button className="min-w-0 flex-1 text-left text-sm" onClick={() => (expandable ? setOpen((v) => !v) : void openUrl(mod.externalUrl ?? mod.url))} disabled={!!mod.locked}>
          <span className={cx(mod.locked && "text-slate-400")}>{mod.name}</span>
        </button>
        {mod.locked && <span title={mod.locked}><Lock className="h-3.5 w-3.5 text-slate-400" /></span>}
        {c && <Badge tone={c[1]}>{c[2]} {c[0]}</Badge>}
        {mod.modname === "url" && <Button variant="ghost" onClick={() => void openUrl(mod.externalUrl ?? mod.url)}><ExternalLink className="h-4 w-4" /></Button>}
        {expandable && <ChevronDown className={cx("h-4 w-4 text-slate-400 transition", open && "rotate-180")} />}
      </div>
      {mod.locked && <p className="px-7 text-xs text-slate-400">{mod.locked}</p>}
      {open && (
        <div className="mt-2 space-y-2 pl-7 text-sm">
          {mod.description && <p className="whitespace-pre-wrap text-xs text-slate-600 dark:text-neutral-400">{mod.description.slice(0, 2000)}</p>}
          {mod.dates.map((d) => <div key={d.label} className="text-xs text-slate-500">{d.label}: {fmtDateTime(d.ts)}</div>)}
          {(mod.modname === "resource" || mod.modname === "folder") &&
            fileIds.map((id) => {
              const f = files.find((x) => x.id === id)!;
              return (
                <div key={id} className="flex items-center gap-1">
                  <span className="min-w-0 flex-1 truncate text-xs">{f.filename}{f.cachedTs ? " · offline" : ""}</span>
                  <Button variant="ghost" onClick={() => openDocument("file", id)} title="Vorschau"><FileText className="h-4 w-4" /></Button>
                  <Button variant="ghost" onClick={() => void act(() => api.exportFile(id))} title="Herunterladen"><Download className="h-4 w-4" /></Button>
                  <Button variant="ghost" onClick={() => void act(() => api.downloadFile(id), "Offline verfügbar")} title="Offline anpinnen"><HardDriveDownload className="h-4 w-4" /></Button>
                </div>
              );
            })}
          {(mod.modname === "resource" || mod.modname === "folder") && !fileIds.length && <Button variant="ghost" onClick={() => void openUrl(mod.url)}>In Moodle öffnen</Button>}
          {mod.modname === "bigbluebuttonbn" && <BbbPanel mod={mod} />}
          {mod.modname === "forum" && mod.instance != null && <ForumPanel forumId={mod.instance} />}
          {mod.modname === "page" && <PagePanel courseId={course.id} mod={mod} />}
          {(mod.modname === "quiz" || mod.modname === "forum" && mod.instance == null) && <Button variant="ghost" onClick={() => void openUrl(mod.url)}>In Moodle öffnen</Button>}
        </div>
      )}
    </div>
  );
}

function BbbPanel({ mod }: { mod: CourseModule }) {
  const [st, setSt] = useState<BbbStatus | null>(null);
  useEffect(() => {
    if (mod.instance != null) api.moodle.bbbStatus(mod.instance).then(setSt, () => setSt(null));
  }, [mod.instance]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {st && <Badge tone={st.running ? "green" : st.open ? "blue" : "slate"}>{st.running ? `Läuft · ${st.participants} Teilnehmende` : st.open ? "Raum offen" : "Raum geschlossen"}</Badge>}
      <Button variant="primary" onClick={() => void joinMeeting(mod.url, null, mod.name)}><Video className="h-4 w-4" /> Beitreten</Button>
    </div>
  );
}

function PagePanel({ courseId, mod }: { courseId: number; mod: CourseModule }) {
  const state = useLoad(() => api.moodle.pageContent(courseId, mod.cmid), [mod.cmid]);
  return (
    <Loading state={state}>
      {state.data ? <RichText html={state.data} className="text-sm" /> : <Button variant="ghost" onClick={() => void openUrl(mod.url)}>In Moodle öffnen</Button>}
    </Loading>
  );
}

function ForumPanel({ forumId }: { forumId: number }) {
  const { showToast } = useData();
  const state = useLoad(() => api.moodle.discussions(forumId), [forumId]);
  const [open, setOpen] = useState<Discussion | null>(null);
  const [draft, setDraft] = useState<{ subject: string; text: string } | null>(null);
  if (open) return <DiscussionView d={open} onBack={() => setOpen(null)} />;
  return (
    <Loading state={state}>
      <div className="space-y-1">
        {(state.data ?? []).map((d) => (
          <button key={d.id} className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-slate-900/5 dark:hover:bg-white/5" onClick={() => setOpen(d)}>
            <div className="text-sm font-medium">{d.subject}</div>
            <div className="text-xs text-slate-500">{d.author} · {fmtDateTime(d.ts)} · {d.replies} Antwort(en)</div>
          </button>
        ))}
        {!state.data?.length && <p className="text-xs text-slate-500">Noch keine Beiträge.</p>}
        {draft ? (
          <div className="space-y-2 pt-2">
            <input className={inputClass} placeholder="Betreff" value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
            <textarea className={cx(inputClass, "min-h-24")} placeholder="Beitrag …" value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
            <Button
              variant="primary"
              disabled={!draft.subject.trim() || !draft.text.trim()}
              onClick={async () => {
                try {
                  await api.moodle.newDiscussion(forumId, draft.subject.trim(), draft.text.trim());
                  setDraft(null);
                  state.reload();
                  showToast("Beitrag veröffentlicht");
                } catch (e) {
                  showToast(errorMessage(e));
                }
              }}
            >
              <Send className="h-4 w-4" /> Veröffentlichen
            </Button>
          </div>
        ) : (
          <Button variant="ghost" onClick={() => setDraft({ subject: "", text: "" })}>Neues Thema</Button>
        )}
      </div>
    </Loading>
  );
}

function DiscussionView({ d, onBack }: { d: Discussion; onBack: () => void }) {
  const { showToast } = useData();
  const state = useLoad(() => api.moodle.posts(d.id), [d.id]);
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const posts: ForumPost[] = state.data ?? [];
  return (
    <div className="space-y-2">
      <Button variant="ghost" onClick={onBack}><ArrowLeft className="h-4 w-4" /> {d.subject}</Button>
      <Loading state={state}>
        {posts.map((p) => (
          <div key={p.id} className={cx("rounded-xl bg-slate-900/5 p-3 dark:bg-white/5", p.parentId > 0 && "ml-4")}>
            <div className="mb-1 text-xs text-slate-500">{p.author} · {fmtDateTime(p.ts)}</div>
            <RichText html={p.html} className="text-sm" />
          </div>
        ))}
      </Loading>
      <textarea className={cx(inputClass, "min-h-20")} placeholder="Antworten …" value={reply} onChange={(e) => setReply(e.target.value)} />
      <Button
        variant="primary"
        disabled={!reply.trim() || sending}
        onClick={async () => {
          setSending(true);
          try {
            await api.moodle.reply(d.firstPostId, `Re: ${d.subject}`, reply.trim());
            setReply("");
            state.reload();
            showToast("Antwort gesendet");
          } catch (e) {
            showToast(errorMessage(e));
          } finally {
            setSending(false);
          }
        }}
      >
        <Send className="h-4 w-4" /> Antworten
      </Button>
    </div>
  );
}

function ParticipantList({ courseId }: { courseId: number }) {
  const state = useLoad(() => api.moodle.participants(courseId), [courseId]);
  const [q, setQ] = useState("");
  const [role, setRole] = useState("alle");
  const [group, setGroup] = useState("");
  const list: Participant[] = state.data ?? [];
  const roles = [...new Set(list.flatMap((p) => p.roles))];
  const { isPinned, togglePin } = usePins();
  const groups = [...new Set(list.flatMap((p) => p.groups))].sort();
  const shown = list.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()) && (role === "alle" || p.roles.includes(role)) && (!group || p.groups.includes(group)));
  return (
    <Loading state={state}>
      <div className="space-y-2">
        <input className={inputClass} placeholder="Name suchen …" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <Segmented value={role} options={[{ value: "alle", label: "Alle", count: list.length }, ...roles.map((r) => ({ value: r, label: r, count: list.filter((p) => p.roles.includes(r)).length }))]} onChange={setRole} />
          {groups.length > 0 && (
            <select className={cx(inputClass, "w-auto")} value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Alle Gruppen</option>
              {groups.map((g) => <option key={g}>{g}</option>)}
            </select>
          )}
        </div>
        <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
          {shown.map((p) => (
            <div key={p.id} className="flex items-center gap-3 px-4 py-2 text-sm">
              <Users className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="private min-w-0 flex-1 truncate">{p.name}</span>
              <span className="text-xs text-slate-500">{[...p.roles, ...p.groups].join(" · ")}</span>
              <button aria-label={isPinned(p.id) ? "Lernpartner lösen" : "Als Lernpartner anpinnen"} title="Lernpartner anpinnen" onClick={() => togglePin({ id: p.id, name: p.name, courseId })}>
                <Pin className={cx("h-4 w-4", isPinned(p.id) ? "fill-current text-amber-500 dark:text-amber-300" : "text-slate-500")} />
              </button>
              <button aria-label={`Nachricht an ${p.name}`} title="Moodle-Nachricht" onClick={() => startChat({ userId: p.id, name: p.name })}>
                <MessageCircle className="h-4 w-4 text-slate-400" />
              </button>
            </div>
          ))}
          {!shown.length && <p className="p-4 text-sm text-slate-500">Keine Treffer.</p>}
        </Card>
      </div>
    </Loading>
  );
}

function countdown(ts: number, now: number): string {
  const s = ts - now;
  if (s < 0) return "überfällig";
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  return d > 0 ? `noch ${d} T ${h} h` : `noch ${h} h ${Math.floor((s % 3600) / 60)} min`;
}

/** Cross-course or per-course assignments with status and in-app submission. */
function Assignments({ courseIds }: { courseIds: number[] }) {
  const { tasks, courses } = useData();
  const now = useNow();
  const state = useLoad<Assignment[]>(
    () =>
      api.moodle.assignments(courseIds).catch(() =>
        // Session fallback (no token): assignments from the synced Moodle tasks.
        tasks
          .filter((t) => courseIds.includes(t.courseId) && /assign/.test(t.kind + t.url))
          .map((t) => ({ id: 0, cmid: cmidFromUrl(t.url)?.cmid ?? 0, courseId: t.courseId, name: t.name, intro: t.description, dueTs: t.dueTs, cutoffTs: null, allowFromTs: null, onlineText: true, files: true, maxFiles: 5, fileTypes: "", drafts: false, maxBytes: null, team: false })),
      ),
    [courseIds.join(",")],
  );
  const list = [...(state.data ?? [])].sort((a, b) => (a.dueTs ?? 9e12) - (b.dueTs ?? 9e12)).filter((a) => !a.dueTs || a.dueTs > now - 30 * 86_400);
  return (
    <Loading state={state}>
      <div className="space-y-2">
        {list.map((a) => <AssignmentCard key={`${a.courseId}:${a.cmid}`} a={a} courseName={courses.find((c) => c.id === a.courseId)?.fullname ?? ""} now={now} showCourse={courseIds.length > 1} />)}
        {!list.length && <Card className="p-4 text-sm text-slate-500">Keine offenen Abgaben.</Card>}
      </div>
    </Loading>
  );
}

function AssignmentCard({ a, courseName, now, showCourse }: { a: Assignment; courseName: string; now: number; showCourse: boolean }) {
  const { showToast, settings, updateSetting } = useData();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<SubmissionStatus | null>(null);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<File[]>([]);
  const [grading, setGrading] = useState(false);
  const [final, setFinal] = useState(false);
  const [busy, setBusy] = useState(false);
  const checks = usePreflight(a, picked, status, now);
  const blocked = checks.some((c) => c.state === "fail");
  const keep = async (sent: boolean) => updateSetting("submission_versions", await addVersion(settings.submission_versions, a.cmid, picked, text.trim() || null, final || (sent && grading), sent));
  useEffect(() => {
    if (open && a.id) api.moodle.submissionStatus(a.id).then(setStatus, () => setStatus(null));
  }, [open, a.id]);
  async function submit() {
    setBusy(true);
    try {
      const files = await Promise.all(picked.map(async (f) => ({ name: f.name, type: f.type || "application/octet-stream", data: new Uint8Array(await f.arrayBuffer()) })));
      await api.moodle.submit(a, a.onlineText && text.trim() ? text.trim() : null, files, grading);
      await keep(true).catch((e) => showToast(`Abgegeben, aber lokale Version fehlt: ${errorMessage(e)}`));
      showToast(grading ? "Abgegeben" : "Abgabe gespeichert");
      setPicked([]);
      setText("");
      if (a.id) setStatus(await api.moodle.submissionStatus(a.id).catch(() => null));
    } catch (e) {
      showToast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const due = a.dueTs;
  return (
    <Card className="p-4">
      <button className="w-full text-left" onClick={() => setOpen((v) => !v)}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="font-semibold leading-snug">{a.name}</div>
            {showCourse && <div className="text-xs text-slate-500">{courseName}</div>}
          </div>
          {due && <Badge tone={due < now ? "red" : due - now < 3 * 86_400 ? "amber" : "slate"}>{countdown(due, now)}</Badge>}
        </div>
        {due && <div className="mt-1 text-xs text-slate-500">Fällig {fmtDateTime(due)} ({fmtRelative(due, now)})</div>}
      </button>
      {open && (
        <div className="mt-3 space-y-3 text-sm">
          {a.intro && <p className="whitespace-pre-wrap text-xs text-slate-600 dark:text-neutral-400">{a.intro.slice(0, 3000)}</p>}
          {status && (
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={status.status === "Abgegeben" ? "green" : "slate"}>{status.status}</Badge>
              <Badge tone="blue">{status.grading}</Badge>
              {status.grade && <Badge tone="purple" className="private">Note: {status.grade}</Badge>}
            </div>
          )}
          {a.onlineText && <textarea className={cx(inputClass, "min-h-24")} placeholder="Online-Text (optional)" value={text} onChange={(e) => setText(e.target.value)} />}
          {a.files && (
            <label className="block text-xs">
              <span className="mb-1 block text-slate-500">Dateien (max. {a.maxFiles}{a.fileTypes ? `, ${a.fileTypes}` : ""})</span>
              <input type="file" multiple={a.maxFiles > 1} accept={a.fileTypes ? a.fileTypes.split(/[\s,;]+/).filter((x) => x.startsWith(".")).join(",") || undefined : undefined} onChange={(e) => setPicked([...(e.target.files ?? [])].slice(0, a.maxFiles))} />
            </label>
          )}
          {a.drafts && (
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={grading} onChange={(e) => setGrading(e.target.checked)} /> Zur Bewertung abgeben (danach keine Änderungen mehr)
            </label>
          )}
          {(picked.length > 0 || text.trim()) && (
            <>
              <SubmissionCheck a={a} checks={checks} />
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={final} onChange={(e) => setFinal(e.target.checked)} /> Als „final“ ablegen
              </label>
            </>
          )}
          <VersionList cmid={a.cmid} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy || blocked || (!picked.length && !text.trim())} onClick={() => void submit()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Einreichen
            </Button>
            {(picked.length > 0 || text.trim()) && (
              <Button disabled={busy} onClick={() => void keep(false).then(() => showToast("Entwurf auf diesem Gerät gesichert"), (e) => showToast(errorMessage(e)))}>
                <HardDriveDownload className="h-4 w-4" /> Nur lokal sichern
              </Button>
            )}
            <Button variant="ghost" onClick={() => void openUrl(`https://moodle.hwr-berlin.de/mod/assign/view.php?id=${a.cmid}`)}>In Moodle öffnen</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
