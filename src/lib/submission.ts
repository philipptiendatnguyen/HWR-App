// Pre-flight check and local versions of assignment submissions.
import { db } from "../core/db";
import type { Assignment, SubmissionStatus } from "../core/moodleCourse";
import { fmtSize } from "./format";

export interface Check {
  label: string;
  state: "ok" | "warn" | "fail";
  detail: string;
}

const ext = (name: string) => (/\.[^.]+$/.exec(name)?.[0] ?? "").toLowerCase();
/** "Nachname_*.pdf" → matches with * and ? as placeholders, ignoring upper/lower case. */
export function matchesScheme(name: string, scheme: string): boolean {
  const re = scheme.trim().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".+").replace(/\?/g, ".");
  const target = ext(scheme) ? name : name.replace(/\.[^.]+$/, "");
  return new RegExp(`^${re}$`, "i").test(target);
}

/** Line of the task text that talks about file names. */
export function nameHint(intro: string): string | null {
  return intro.replace(/([.!?])\s+/g, "$1\n").split("\n").map((l) => l.trim()).find((l) => /datei(name|benennung)|benenn|namensschema|file ?name|\w_\w+\.(pdf|docx?|pptx?|xlsx?|zip)/i.test(l))?.slice(0, 220) ?? null;
}

export function preflight(a: Assignment, files: Array<{ name: string; size: number }>, scheme: string, status: SubmissionStatus | null, now: number): Check[] {
  const out: Check[] = [];
  if (files.length) {
    const tokens = a.fileTypes.toLowerCase().split(/[\s,;]+/).filter(Boolean);
    const exts = tokens.filter((t) => t.startsWith("."));
    const wrong = files.filter((f) => !exts.includes(ext(f.name)));
    out.push(
      !tokens.length
        ? { label: "Dateiformat", state: "ok", detail: "keine Vorgabe in Moodle" }
        : !wrong.length
          ? { label: "Dateiformat", state: "ok", detail: exts.join(", ") }
          : tokens.length > exts.length
            ? { label: "Dateiformat", state: "warn", detail: `Moodle erlaubt: ${tokens.join(", ")}. Bitte selbst prüfen.` }
            : { label: "Dateiformat", state: "fail", detail: `${wrong.map((f) => f.name).join(", ")} – erlaubt: ${exts.join(", ")}` },
    );
    const odd = files.filter((f) => /[^\w.\-äöüÄÖÜß ()]/.test(f.name));
    const off = scheme.trim() ? files.filter((f) => !matchesScheme(f.name, scheme)) : [];
    out.push(
      off.length
        ? { label: "Namensschema", state: "warn", detail: `${off.map((f) => f.name).join(", ")} passt nicht zu „${scheme.trim()}“` }
        : odd.length
          ? { label: "Namensschema", state: "warn", detail: `Sonderzeichen in ${odd.map((f) => f.name).join(", ")}` }
          : { label: "Namensschema", state: "ok", detail: scheme.trim() || "kein Schema hinterlegt" },
    );
    const empty = files.filter((f) => f.size === 0);
    const big = a.maxBytes ? files.filter((f) => f.size > a.maxBytes!) : [];
    out.push(
      empty.length
        ? { label: "Größe", state: "fail", detail: `${empty.map((f) => f.name).join(", ")} ist leer` }
        : big.length
          ? { label: "Größe", state: "fail", detail: `${big.map((f) => `${f.name} (${fmtSize(f.size)})`).join(", ")} – max. ${fmtSize(a.maxBytes!)}` }
          : { label: "Größe", state: "ok", detail: `${fmtSize(files.reduce((n, f) => n + f.size, 0))}${a.maxBytes ? `, max. ${fmtSize(a.maxBytes)} je Datei` : ", Grenze nicht bekannt"}` },
    );
  }
  if (a.team)
    out.push(
      status?.group === ""
        ? { label: "Gruppe", state: "warn", detail: "Gruppenabgabe, aber Moodle führt dich in keiner Gruppe" }
        : { label: "Gruppe", state: "warn", detail: `Gilt für die ganze Gruppe${status?.group ? ` „${status.group}“` : ""}${status?.waiting ? ` · ${status.waiting} Mitglied(er) müssen noch bestätigen` : ""}` },
    );
  else out.push({ label: "Gruppe", state: "ok", detail: "Einzelabgabe" });
  if (a.cutoffTs && now > a.cutoffTs) out.push({ label: "Frist", state: "fail", detail: "Abgabe in Moodle geschlossen" });
  else if (a.dueTs && now > a.dueTs) out.push({ label: "Frist", state: "warn", detail: "Fälligkeit ist vorbei, wird als verspätet markiert" });
  return out;
}

// ------------------------------------------------------------------ local versions

export interface SubmissionVersion {
  /** "v1", "v2", … or "final". */
  label: string;
  at: number;
  sent: boolean;
  text: string | null;
  files: Array<{ name: string; size: number; blob: string }>;
}
/** Per course module id. The files stay on this device (db.blobs), so this setting is not synced. */
export type Versions = Record<string, SubmissionVersion[]>;

export function parseVersions(raw: string | null | undefined): Versions {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? (v as Versions) : {};
  } catch {
    return {};
  }
}

export function nextLabel(list: SubmissionVersion[], final: boolean): string {
  if (final) return "final";
  return `v${Math.max(0, ...list.map((v) => Number(/^v(\d+)$/.exec(v.label)?.[1] ?? 0))) + 1}`;
}

/** Stores copies of the files; an earlier "final" becomes a numbered version again. */
export async function addVersion(raw: string | null | undefined, cmid: number, files: File[], text: string | null, final: boolean, sent: boolean): Promise<string> {
  const all = parseVersions(raw);
  let list = all[cmid] ?? [];
  if (final) list = list.map((v) => (v.label === "final" ? { ...v, label: nextLabel(list, false) } : v));
  const at = Date.now();
  const stored = await Promise.all(
    files.map(async (f, i) => {
      const blob = `draft:${cmid}:${at}:${i}`;
      await db.blobs.put({ id: blob, data: new Blob([await f.arrayBuffer()], { type: f.type }), savedTs: at / 1000 });
      return { name: f.name, size: f.size, blob };
    }),
  );
  return JSON.stringify({ ...all, [cmid]: [...list, { label: nextLabel(list, final), at: Math.floor(at / 1000), sent, text, files: stored }] });
}

export async function removeVersion(raw: string | null | undefined, cmid: number, at: number): Promise<string> {
  const all = parseVersions(raw);
  const gone = (all[cmid] ?? []).filter((v) => v.at === at);
  await db.blobs.bulkDelete(gone.flatMap((v) => v.files.map((f) => f.blob)));
  return JSON.stringify({ ...all, [cmid]: (all[cmid] ?? []).filter((v) => v.at !== at) });
}
