import type { ChangeEntry } from "../core/types";
import { openUrl } from "./open";
import { OPEN_COURSE_KEY, OPEN_EVENT, OPEN_FILE_KEY } from "../components/CommandPalette";

/** App-wide navigation from components without an onNavigate prop (handled in App.tsx). */
export const NAV_EVENT = "hwr-app:navigate";
export const LAST_FILE_KEY = (courseId: number) => `hwr-last-file:${courseId}`;

export function goTo(view: string): void {
  window.dispatchEvent(new CustomEvent(NAV_EVENT, { detail: view }));
}

/** Opens a course (or a file) in "Dokumente". */
export function openDocument(kind: "course" | "file", value: string): void {
  sessionStorage.setItem(kind === "course" ? OPEN_COURSE_KEY : OPEN_FILE_KEY, value);
  goTo("documents");
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export const OPEN_DAY_KEY = "hwr-open-day";
export const OPEN_DAY_EVENT = "hwr-app:open-day";

/** Opens the timetable at the day of a timestamp. */
export function openDay(ts: number): void {
  sessionStorage.setItem(OPEN_DAY_KEY, String(ts));
  goTo("timetable");
  window.dispatchEvent(new Event(OPEN_DAY_EVENT));
}

const AREA_VIEW: Record<string, string> = { Stundenplan: "timetable", "Online-Links": "timetable", Aufgaben: "tasks", Dokumente: "documents", "S.A.M.": "sam", Noten: "sam", Nachrichten: "courses", Einstellungen: "settings" };

/** One tap from a change (toast, digest) to the thing that changed. */
export function jumpTo(e: ChangeEntry): void {
  const [kind, value] = e.ref ? [e.ref.slice(0, e.ref.indexOf(":")), e.ref.slice(e.ref.indexOf(":") + 1)] : ["", ""];
  if (kind === "file") openDocument("file", value);
  else if (kind === "lecture") openDay(Number(value));
  else if (kind === "url" && /^https:/.test(value)) void openUrl(value);
  else goTo(AREA_VIEW[e.area] ?? "dashboard");
}

export const COPILOT_FILE_KEY = "hwr-copilot-file";

/** Opens the AI copilot ("Lernen") for one script. */
export function openCopilot(fileId: string): void {
  sessionStorage.setItem(COPILOT_FILE_KEY, fileId);
  goTo("learn");
}
