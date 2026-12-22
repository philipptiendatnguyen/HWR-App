// Moodle course detail ("Kurse" tab): sections/activities, BigBlueButton, forums, participants,
// assignments incl. in-app submission, and the live meeting-link check before a lecture.
// Token web service first; session AJAX / HTML pages as fallback.

import { attr, parseHtml, selectSafe, textOf } from "./html";
import { moodleAccess, moodleCall, moodleWsToken, parseCoursePage } from "./scrapers/moodle";
import { MOODLE_BASE, session } from "./session";
import { transport } from "./transport";
import type { Course } from "./types";
import { parseReviewQuestion, type Question } from "../lib/quiz";
import { collapse, extractSesskey, findMeeting, htmlToText, meetingProvider } from "./util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export interface ModFile {
  filename: string;
  url: string;
  size: number;
  mimetype: string;
}

export interface CourseModule {
  cmid: number;
  instance: number | null;
  modname: string;
  name: string;
  url: string;
  description: string;
  /** 0 open, 1 done, 2 passed, 3 failed; null = no completion tracking. */
  completion: number | null;
  /** Access restriction (lock) – null if accessible. */
  locked: string | null;
  files: ModFile[];
  externalUrl: string | null;
  dates: Array<{ label: string; ts: number }>;
}

export interface CourseSection {
  name: string;
  summary: string;
  modules: CourseModule[];
}

const str = (v: Json): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const num = (v: Json): number | null => (typeof v === "number" ? v : typeof v === "string" && v.trim() && !Number.isNaN(+v) ? +v : null);
const plain = (s: string) => collapse(htmlToText(s));

export async function courseDetail(course: Course): Promise<CourseSection[]> {
  if ((await moodleAccess()) === "ws") {
    const sections: Json[] = (await moodleCall("core_course_get_contents", { courseid: course.id })) ?? [];
    return sections.map((s) => ({
      name: plain(str(s.name)) || "Allgemein",
      summary: htmlToText(str(s.summary)),
      modules: ((s.modules as Json[]) ?? [])
        .filter((m) => m.visible !== 0 || m.uservisible)
        .map((m) => {
          const contents: Json[] = m.contents ?? [];
          const restricted = m.uservisible === false || (!!m.availabilityinfo && m.uservisible === false);
          return {
            cmid: num(m.id) ?? 0,
            instance: num(m.instance),
            modname: str(m.modname),
            name: plain(str(m.name)),
            url: str(m.url) || `${MOODLE_BASE}/mod/${str(m.modname)}/view.php?id=${str(m.id)}`,
            description: htmlToText(str(m.description)),
            completion: m.completion > 0 ? (num(m.completiondata?.state) ?? 0) : null,
            locked: restricted ? plain(str(m.availabilityinfo)) || "Eingeschränkt" : null,
            files: contents.filter((c) => str(c.type) === "file" && !(str(m.modname) === "page" && str(c.filename) === "index.html")).map((c) => ({ filename: str(c.filename), url: str(c.fileurl), size: num(c.filesize) ?? 0, mimetype: str(c.mimetype) })),
            externalUrl: str(m.modname) === "url" ? str(contents[0]?.fileurl) || null : null,
            dates: ((m.dates as Json[]) ?? []).map((d) => ({ label: plain(str(d.label)), ts: num(d.timestamp) ?? 0 })).filter((d) => d.ts > 0),
          };
        }),
    }));
  }
  const page = await session.get(course.url);
  const acts = parseCoursePage(page.body, page.url);
  const out: CourseSection[] = [];
  for (const a of acts) {
    let sec = out.find((s) => s.name === a.section);
    if (!sec) out.push((sec = { name: a.section, summary: "", modules: [] }));
    sec.modules.push({
      cmid: a.cmid,
      instance: null,
      modname: a.modname,
      name: a.name,
      url: a.url,
      description: "",
      completion: a.completion ?? (a.completed ? 1 : null),
      locked: a.locked ?? null,
      files: [],
      externalUrl: null,
      dates: a.dueTs ? [{ label: "Fällig", ts: a.dueTs }] : [],
    });
  }
  return out;
}

// ------------------------------------------------------------------ BigBlueButton

export interface BbbStatus {
  open: boolean;
  running: boolean;
  canJoin: boolean;
  participants: number;
}

export async function bbbStatus(instance: number): Promise<BbbStatus> {
  const r: Json = await moodleCall("mod_bigbluebuttonbn_meeting_info", { bigbluebuttonbnid: instance, groupid: 0 });
  return { open: !!r?.statusopen || !!r?.statusrunning, running: !!r?.statusrunning, canJoin: !!r?.canjoin, participants: num(r?.participantcount) ?? 0 };
}

/** Moodle BBB activity (…/mod/bigbluebuttonbn/view.php?id=…) → direct join URL of the BBB server. */
export async function bbbJoinUrl(url: string): Promise<string | null> {
  const cmid = /mod\/bigbluebuttonbn\/view\.php\?(?:[^#]*&)?id=(\d+)/.exec(url)?.[1];
  if (!cmid) return null;
  const r: Json = await moodleCall("mod_bigbluebuttonbn_get_join_url", { cmid: +cmid, groupid: 0 });
  return str(r?.join_url) || null;
}

export async function pageContent(courseId: number, cmid: number): Promise<string | null> {
  const r: Json = await moodleCall("mod_page_get_pages_by_courses", { courseids: [courseId] });
  const p = ((r?.pages as Json[]) ?? []).find((x) => num(x.coursemodule) === cmid);
  return p ? str(p.content) : null;
}

// ------------------------------------------------------------------ forums

export interface Discussion {
  id: number;
  firstPostId: number;
  subject: string;
  author: string;
  ts: number;
  replies: number;
  message: string;
}

export interface ForumPost {
  id: number;
  subject: string;
  author: string;
  ts: number;
  html: string;
  parentId: number;
}

export async function forumDiscussions(forumId: number): Promise<Discussion[]> {
  const r: Json = await moodleCall("mod_forum_get_forum_discussions", { forumid: forumId, sortorder: -1, page: 0, perpage: 30 });
  return ((r?.discussions as Json[]) ?? []).map((d) => ({
    id: num(d.discussion) ?? 0,
    firstPostId: num(d.id) ?? 0,
    subject: plain(str(d.subject || d.name)),
    author: str(d.userfullname),
    ts: num(d.timemodified) ?? num(d.created) ?? 0,
    replies: num(d.numreplies) ?? 0,
    message: htmlToText(str(d.message)),
  }));
}

export async function discussionPosts(discussionId: number): Promise<ForumPost[]> {
  const r: Json = await moodleCall("mod_forum_get_discussion_posts", { discussionid: discussionId, sortby: "created", sortdirection: "ASC" });
  return ((r?.posts as Json[]) ?? []).map((p) => ({
    id: num(p.id) ?? 0,
    subject: plain(str(p.subject)),
    author: str(p.author?.fullname),
    ts: num(p.timecreated) ?? 0,
    html: str(p.message),
    parentId: num(p.parentid) ?? 0,
  }));
}

const asHtml = (text: string) => `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`;

export async function replyToPost(postId: number, subject: string, text: string): Promise<void> {
  await moodleCall("mod_forum_add_discussion_post", { postid: postId, subject, message: asHtml(text) });
}

export async function newDiscussion(forumId: number, subject: string, text: string): Promise<void> {
  await moodleCall("mod_forum_add_discussion", { forumid: forumId, subject, message: asHtml(text) });
}

// ------------------------------------------------------------------ participants

export interface Participant {
  id: number;
  name: string;
  roles: string[];
  groups: string[];
}

export async function participants(courseId: number): Promise<Participant[]> {
  if ((await moodleAccess()) === "ws") {
    const list: Json[] = (await moodleCall("core_enrol_get_enrolled_users", { courseid: courseId })) ?? [];
    return list.map((u) => ({
      id: num(u.id) ?? 0,
      name: str(u.fullname),
      roles: ((u.roles as Json[]) ?? []).map((r) => roleName(str(r.shortname), str(r.name))),
      groups: ((u.groups as Json[]) ?? []).map((g) => str(g.name)),
    }));
  }
  // Session fallback: participants table (user/index.php).
  const page = await session.get(`${MOODLE_BASE}/user/index.php?id=${courseId}&perpage=5000`);
  const doc = parseHtml(page.body);
  const heads = selectSafe(doc, "table#participants thead th, table.generaltable thead th").map((th) => textOf(th).toLowerCase());
  const col = (re: RegExp) => heads.findIndex((h) => re.test(h));
  const rc = col(/roll|role/);
  const gc = col(/grupp|group/);
  const out: Participant[] = [];
  for (const tr of selectSafe(doc, "table#participants tbody tr, table.generaltable tbody tr")) {
    const link = selectSafe(tr, 'a[href*="/user/view.php"]')[0];
    if (!link) continue;
    const cells = selectSafe(tr, "th, td");
    const split = (i: number) => (i >= 0 && cells[i] ? textOf(cells[i]).split(/,\s*/).filter((x) => x && !/^keine|^no /i.test(x)) : []);
    out.push({ id: num(/id=(\d+)/.exec(attr(link, "href") ?? "")?.[1]) ?? out.length, name: textOf(link), roles: split(rc), groups: split(gc) });
  }
  return out;
}

function roleName(short: string, name: string): string {
  if (/teacher|editingteacher|lehr/.test(short)) return "Dozent/in";
  if (short === "student") return "Student/in";
  return name || short;
}

// ------------------------------------------------------------------ assignments

export interface Assignment {
  id: number;
  cmid: number;
  courseId: number;
  name: string;
  intro: string;
  dueTs: number | null;
  cutoffTs: number | null;
  allowFromTs: number | null;
  onlineText: boolean;
  files: boolean;
  maxFiles: number;
  fileTypes: string;
  drafts: boolean;
  /** Upload limit per file; null = unknown (course limit applies). */
  maxBytes: number | null;
  team: boolean;
}

export interface SubmissionStatus {
  status: string;
  grading: string;
  grade: string | null;
  canSubmit: boolean;
  timeModified: number | null;
  /** Group submissions: group name, "" = in no group, null = unknown / no group submission. */
  group: string | null;
  /** Members who still have to confirm. */
  waiting: number;
}

export async function assignments(courseIds: number[]): Promise<Assignment[]> {
  const r: Json = await moodleCall("mod_assign_get_assignments", { courseids: courseIds });
  const out: Assignment[] = [];
  for (const c of (r?.courses as Json[]) ?? []) {
    for (const a of (c.assignments as Json[]) ?? []) {
      const cfg = (plugin: string, name: string) => ((a.configs as Json[]) ?? []).find((x) => x.plugin === plugin && x.name === name && x.subtype === "assignsubmission")?.value;
      out.push({
        id: num(a.id) ?? 0,
        cmid: num(a.cmid) ?? 0,
        courseId: num(c.id) ?? 0,
        name: plain(str(a.name)),
        intro: htmlToText(str(a.intro)),
        dueTs: num(a.duedate) || null,
        cutoffTs: num(a.cutoffdate) || null,
        allowFromTs: num(a.allowsubmissionsfromdate) || null,
        onlineText: cfg("onlinetext", "enabled") === "1",
        files: cfg("file", "enabled") === "1",
        maxFiles: num(cfg("file", "maxfilesubmissions")) ?? 1,
        fileTypes: str(cfg("file", "filetypeslist")),
        drafts: num(a.submissiondrafts) === 1,
        maxBytes: num(cfg("file", "maxsubmissionsizebytes")) || null,
        team: num(a.teamsubmission) === 1,
      });
    }
  }
  return out;
}

const STATUS_DE: Record<string, string> = { new: "Keine Abgabe", draft: "Entwurf", submitted: "Abgegeben", reopened: "Wieder geöffnet" };
const GRADING_DE: Record<string, string> = { notgraded: "Nicht bewertet", graded: "Bewertet", released: "Bewertet" };

/** Name of one of the user's groups; falls back to its number. */
async function groupName(id: number): Promise<string> {
  const r: Json = await moodleCall("core_group_get_course_user_groups", {}).catch(() => null);
  return str(((r?.groups as Json[]) ?? []).find((g) => num(g.id) === id)?.name) || `Nr. ${id}`;
}

export async function submissionStatus(assignId: number): Promise<SubmissionStatus> {
  const r: Json = await moodleCall("mod_assign_get_submission_status", { assignid: assignId });
  const sub = r?.lastattempt?.submission ?? r?.lastattempt?.teamsubmission;
  return {
    status: STATUS_DE[str(sub?.status)] ?? (str(sub?.status) || "Keine Abgabe"),
    grading: GRADING_DE[str(r?.lastattempt?.gradingstatus)] ?? str(r?.lastattempt?.gradingstatus),
    grade: str(r?.feedback?.gradefordisplay) ? plain(str(r.feedback.gradefordisplay)) : null,
    canSubmit: !!(r?.lastattempt?.cansubmit || r?.lastattempt?.canedit),
    timeModified: num(sub?.timemodified),
    group: r?.lastattempt?.teamsubmission || r?.lastattempt?.submissiongroup != null ? (num(r?.lastattempt?.submissiongroup) ? await groupName(num(r.lastattempt.submissiongroup)!) : "") : null,
    waiting: ((r?.lastattempt?.submissiongroupmemberswhoneedtosubmit as Json[]) ?? []).length,
  };
}

export interface UploadFile {
  name: string;
  type: string;
  data: Uint8Array;
}

/** Saves (and optionally submits) an assignment: token web service, else the Moodle form with sesskey. */
export async function submitAssignment(a: Pick<Assignment, "id" | "cmid">, text: string | null, files: UploadFile[], forGrading: boolean): Promise<void> {
  const token = await moodleWsToken();
  if (token) {
    let draft = 0;
    for (const f of files) {
      const res = await transport().request({
        method: "POST",
        url: `${MOODLE_BASE}/webservice/upload.php`,
        multipart: [
          { name: "token", value: token },
          { name: "filearea", value: "draft" },
          { name: "itemid", value: String(draft) },
          { name: "file_1", filename: f.name, type: f.type, data: f.data },
        ],
      });
      const j: Json = JSON.parse(res.body || "null");
      if (!Array.isArray(j) || !j[0]?.itemid) throw new Error(`Upload fehlgeschlagen: ${str(j?.error) || res.status}`);
      draft = num(j[0].itemid) ?? 0;
    }
    const plugindata: Json = {};
    if (files.length) plugindata.files_filemanager = draft;
    if (text != null) {
      const unused: Json = await moodleCall("core_files_get_unused_draft_itemid", {}).catch(() => null);
      plugindata.onlinetext_editor = { text: asHtml(text), format: 1, itemid: num(unused?.itemid) ?? 0 };
    }
    const warn: Json = await moodleCall("mod_assign_save_submission", { assignmentid: a.id, plugindata });
    if (Array.isArray(warn) && warn.length) throw new Error(str(warn[0]?.item) || str(warn[0]?.message) || "Abgabe abgelehnt");
    if (forGrading) await moodleCall("mod_assign_submit_for_grading", { assignmentid: a.id, acceptsubmissionstatement: 1 });
    return;
  }
  // Session path: edit form (sesskey + draft area) like the browser does.
  const editUrl = `${MOODLE_BASE}/mod/assign/view.php?id=${a.cmid}&action=editsubmission`;
  const page = await session.get(editUrl);
  const doc = parseHtml(page.body);
  const form = selectSafe(doc, "form").find((f) => selectSafe(f, 'input[name="_qf__mod_assign_submission_form"]').length);
  if (!form) throw new Error("Abgabeformular nicht gefunden – in Moodle öffnen");
  const fields: Array<[string, string]> = selectSafe(form, 'input[type="hidden"]').map((i) => [attr(i, "name") ?? "", attr(i, "value") ?? ""]).filter(([n]) => !!n) as Array<[string, string]>;
  const sesskey = extractSesskey(page.body) ?? fields.find(([n]) => n === "sesskey")?.[1];
  if (!sesskey) throw new Error("Moodle-Sitzung abgelaufen");
  if (files.length) {
    const itemid = fields.find(([n]) => n === "files_filemanager")?.[1];
    const repo = /\{"id":"?(\d+)"?,[^{}]*?"type":"upload"/.exec(page.body)?.[1];
    const ctx = /"contextid":(\d+)/.exec(page.body)?.[1];
    if (!itemid || !repo || !ctx) throw new Error("Datei-Upload hier nicht möglich – bitte Moodle-Token hinterlegen oder in Moodle abgeben");
    for (const f of files) {
      const res = await transport().request({
        method: "POST",
        url: `${MOODLE_BASE}/repository/repository_ajax.php?action=upload`,
        multipart: [
          { name: "repo_upload_file", filename: f.name, type: f.type, data: f.data },
          { name: "sesskey", value: sesskey },
          { name: "repo_id", value: repo },
          { name: "itemid", value: itemid },
          { name: "ctx_id", value: ctx },
          { name: "savepath", value: "/" },
          { name: "title", value: f.name },
          { name: "author", value: "" },
          { name: "license", value: "allrightsreserved" },
        ],
      });
      const j: Json = JSON.parse(res.body || "null");
      if (!j || j.error) throw new Error(`Upload fehlgeschlagen: ${str(j?.error) || res.status}`);
    }
  }
  const body = fields.filter(([n]) => !n.startsWith("onlinetext_editor[text]"));
  if (text != null) body.push(["onlinetext_editor[text]", asHtml(text)], ["onlinetext_editor[format]", "1"]);
  body.push(["submitbutton", "Änderungen sichern"]);
  const res = await transport().request({ method: "POST", url: `${MOODLE_BASE}/mod/assign/view.php`, form: body });
  if (res.status >= 400 || /class="[^"]*\berror\b/.test(res.body.slice(0, 20000)) && /action=editsubmission/.test(res.url)) throw new Error("Moodle hat die Abgabe nicht angenommen");
  if (forGrading) throw new Error("Gespeichert. „Zur Bewertung abgeben“ bitte in Moodle bestätigen (ohne Moodle-Token nicht möglich).");
}

// ------------------------------------------------------------------ live meeting link (B1)

export interface LiveCandidate {
  url: string;
  accessCode: string | null;
  title: string;
}

/** Meeting links currently visible in a course: activities, URLs, descriptions, recent forum posts. */
export async function liveCandidates(course: Course, sinceTs: number): Promise<LiveCandidate[]> {
  const out: LiveCandidate[] = [];
  const push = (text: string, title: string, fallback?: string) => {
    const m = findMeeting(text);
    if (m) out.push({ url: m.url, accessCode: m.accessCode, title });
    else if (fallback) out.push({ url: fallback, accessCode: null, title });
  };
  if ((await moodleAccess()) === "ws") {
    for (const s of await courseDetail(course)) {
      for (const m of s.modules) {
        if (m.locked) continue;
        push(`${m.description}\n${m.externalUrl ?? ""}`, m.name, m.modname === "bigbluebuttonbn" ? m.url : undefined);
      }
    }
  } else {
    const page = await session.get(course.url);
    push(htmlToText(page.body), course.fullname);
    for (const a of parseCoursePage(page.body, page.url)) if (a.modname === "bigbluebuttonbn" && !a.locked) out.push({ url: a.url, accessCode: null, title: a.name });
  }
  try {
    const forums: Json[] = (await moodleCall("mod_forum_get_forums_by_courses", { courseids: [course.id] })) ?? [];
    for (const f of forums.filter((x) => x.type === "news" || x.type === "general").slice(0, 3)) {
      for (const d of (await forumDiscussions(num(f.id) ?? 0)).filter((x) => x.ts >= sinceTs)) push(d.message, d.subject);
    }
  } catch {
    /* forums optional */
  }
  // Direct BBB/Teams links before Moodle activity pages.
  const rank = (c: LiveCandidate) => (c.url.includes("moodle") ? 1 : meetingProvider(c.url) === "other" ? 2 : 0);
  return out.sort((a, b) => rank(a) - rank(b));
}

// ------------------------------------------------------------------ quizzes (read-only: finished attempts)

/** Questions with solutions from the user's finished attempts – starts no new attempt. */
export async function quizQuestions(course: Course): Promise<{ questions: Question[]; quizzes: number; attempts: number }> {
  const res: Json = await moodleCall("mod_quiz_get_quizzes_by_courses", { courseids: [course.id] });
  const quizzes: Json[] = res?.quizzes ?? [];
  let attempts = 0;
  const questions: Question[] = [];
  for (const q of quizzes) {
    const list: Json = await moodleCall("mod_quiz_get_user_attempts", { quizid: q.id, status: "finished", includepreviews: false }).catch(() => null);
    for (const a of ((list?.attempts as Json[]) ?? []).slice(-3)) {
      const review: Json = await moodleCall("mod_quiz_get_attempt_review", { attemptid: a.id, page: -1 }).catch(() => null);
      if (!review) continue;
      attempts++;
      for (const item of (review.questions as Json[]) ?? []) {
        const parsed = parseReviewQuestion({ type: String(item.type), html: String(item.html ?? ""), slot: Number(item.slot) }, course.fullname, String(q.name ?? q.id), q.timelimit ? Math.round(Number(q.timelimit) / 60) : undefined);
        if (parsed) questions.push(parsed);
      }
    }
  }
  return { questions, quizzes: quizzes.length, attempts };
}

// ------------------------------------------------------------------ messages (Moodle Direktnachrichten)

let myId: number | null = null;
export async function moodleUserId(): Promise<number> {
  if (myId) return myId;
  const info: Json = await moodleCall("core_webservice_get_site_info", {}).catch(() => null);
  myId = Number(info?.userid) || null;
  if (!myId) {
    const html = (await session.get(`${MOODLE_BASE}/my/`)).body;
    myId = Number(/data-user-?id="(\d+)"|"userId":\s*(\d+)/i.exec(html)?.slice(1).find(Boolean)) || null;
  }
  if (!myId) throw new Error("Moodle-Benutzer nicht ermittelbar");
  return myId;
}

export interface Conversation {
  id: number;
  name: string;
  userId: number | null;
  last: string;
  lastTs: number;
  unread: number;
}

export async function conversations(): Promise<Conversation[]> {
  const uid = await moodleUserId();
  const res: Json = await moodleCall("core_message_get_conversations", { userid: uid, limitfrom: 0, limitnum: 50 });
  return ((res?.conversations as Json[]) ?? []).map((c) => {
    const other = ((c.members as Json[]) ?? []).find((m) => m.id !== uid);
    const last = ((c.messages as Json[]) ?? [])[0];
    return { id: Number(c.id), name: String(c.name || other?.fullname || "Unterhaltung"), userId: other ? Number(other.id) : null, last: last ? plain(String(last.text ?? "")) : "", lastTs: Number(last?.timecreated ?? 0), unread: Number(c.unreadcount ?? 0) };
  });
}

export async function conversationMessages(convId: number): Promise<Array<{ id: number; mine: boolean; text: string; ts: number }>> {
  const uid = await moodleUserId();
  const res: Json = await moodleCall("core_message_get_conversation_messages", { currentuserid: uid, convid: convId, limitnum: 100, newest: true });
  await moodleCall("core_message_mark_all_conversation_messages_as_read", { userid: uid, conversationid: convId }).catch(() => null);
  return ((res?.messages as Json[]) ?? []).map((m) => ({ id: Number(m.id), mine: Number(m.useridfrom) === uid, text: plain(String(m.text ?? "")), ts: Number(m.timecreated ?? 0) })).reverse();
}

export async function sendMessage(to: { convId?: number; userId?: number }, text: string): Promise<void> {
  if (to.convId) await moodleCall("core_message_send_messages_to_conversation", { conversationid: to.convId, messages: [{ text, textformat: 2 }] });
  else if (to.userId) {
    const res: Json = await moodleCall("core_message_send_instant_messages", { messages: [{ touserid: to.userId, text, textformat: 2 }] });
    const err = Array.isArray(res) ? res.find((r: Json) => r.errormessage)?.errormessage : null;
    if (err) throw new Error(String(err));
  }
}

export async function unreadMessages(): Promise<number> {
  const uid = await moodleUserId();
  const res: Json = await moodleCall("core_message_get_unread_conversations_count", { useridto: uid });
  return Number(res) || 0;
}
