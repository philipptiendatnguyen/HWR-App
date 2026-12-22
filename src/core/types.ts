export interface Credentials {
  username: string;
  password: string;
}

export interface AuthStatus {
  loggedIn: boolean;
  username: string | null;
  mailOk: boolean | null;
}

export type OverrideKind = "cancelled" | "moved" | "room" | "online" | "link";
export type MeetingProvider = "bbb" | "teams" | "other";
export type MailSource = "ox" | "imap" | "moodle";

export interface Lecture {
  uid: string;
  title: string;
  lecturer: string;
  room: string;
  startTs: number;
  endTs: number;
  /** Online marker from the timetable itself. */
  online: boolean;
  /** Cancellation marker from the timetable itself. */
  cancelled: boolean;
  info: string;
  meetingUrl: string | null;
  /** Access code/PIN found next to the meeting link. */
  accessCode?: string | null;
}

export interface LectureOverride {
  id: string;
  lectureUid: string;
  kind: OverrideKind;
  newRoom: string | null;
  meetingUrl: string | null;
  accessCode?: string | null;
  mailId: string;
  snippet: string;
  receivedTs: number;
}

export interface OverrideInfo {
  kind: OverrideKind;
  label: string;
  mailId: string;
  subject: string;
  sender: string;
  source: MailSource;
  receivedTs: number;
  snippet: string;
  newRoom: string | null;
}

export interface LectureView extends Lecture {
  effectiveRoom: string;
  effectiveOnline: boolean;
  effectiveCancelled: boolean;
  moved: boolean;
  meetingLink: string | null;
  /** Room/start before the last timetable change (diff of the previous .ics state). */
  prevRoom?: string | null;
  prevStart?: number | null;
  meetingProvider: MeetingProvider | null;
  accessCode: string | null;
  overrideInfo: OverrideInfo | null;
  /** Manual edit applied to this lecture (timetable editor). */
  manualEdit?: { ids: string[]; series: boolean; lock: boolean; src: { startTs: number; endTs: number; room: string } };
}

export interface MailItem {
  id: string;
  source: MailSource;
  sender: string;
  senderAddr: string;
  subject: string;
  receivedTs: number;
  body: string;
  url: string | null;
  courseName: string | null;
}

export interface Course {
  id: number;
  fullname: string;
  shortname: string;
  url: string;
}

export interface Task {
  id: string;
  courseId: number;
  courseName: string;
  kind: string;
  name: string;
  dueTs: number | null;
  url: string;
  submitted: boolean;
  description: string;
}

export interface FileItem {
  id: string;
  courseId: number;
  courseName: string;
  section: string;
  moduleName: string;
  filename: string;
  mimetype: string;
  size: number;
  url: string;
  timeModified: number;
  /** Set when the file is cached offline (IndexedDB). */
  cachedTs: number | null;
  /** "ws" = web-service URL (token), "web" = session-cookie URL */
  access: "ws" | "web";
}

/** One concrete change taken over by a sync (shown in the "Änderungen übernommen" details). */
export interface ChangeEntry {
  kind: "neu" | "geändert" | "entfernt";
  area: string;
  title: string;
  before?: string | null;
  after?: string | null;
  source: string;
  at: number;
  /** Where a tap leads: "file:<id>", "lecture:<startTs>", "url:<https…>" (default: the view of `area`). */
  ref?: string;
}

export interface SyncReport {
  startedTs: number;
  finishedTs: number;
  lectureCount: number;
  mailCount: number;
  taskCount: number;
  fileCount: number;
  overrideCount: number;
  timetableSource: string | null;
  changes: string[];
  /** Structured version of `changes` (newer syncs only). */
  entries?: ChangeEntry[];
  warnings: string[];
  errors: string[];
}

export interface SyncProgress {
  stage: string;
  message: string;
}

export interface Exam {
  id?: number;
  module: string;
  ects: number;
  exam_date: string | null;
  exam_kind: string;
  grade: number | null;
  weight: number;
  semester: string;
  notes: string;
}

export type Settings = Record<string, string>;

/** Lecture created/changed by hand (e.g. "Im Stundenplan übernehmen" from a mail); synced as setting. */
export interface ManualLecture {
  uid: string;
  /** Timetable lecture this entry replaces (moved/changed), or null for an extra date. */
  replaces: string | null;
  title: string;
  lecturer: string;
  room: string;
  startTs: number;
  endTs: number;
  mailId: string | null;
}
