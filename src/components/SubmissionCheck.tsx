import { AlertTriangle, CheckCircle2, Download, Trash2, XCircle } from "lucide-react";
import { useMemo } from "react";
import { db } from "../core/db";
import type { Assignment, SubmissionStatus } from "../core/moodleCourse";
import { api, errorMessage } from "../lib/api";
import { fmtDateTime, fmtSize } from "../lib/format";
import { parseJsonMap } from "../core/lectureEdits";
import { useData } from "../lib/store";
import { nameHint, parseVersions, preflight, removeVersion } from "../lib/submission";
import { Badge, cx, inputClass } from "./ui";

const ICON = {
  ok: <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" />,
  warn: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />,
  fail: <XCircle className="h-4 w-4 shrink-0 text-red-600" />,
};

export function usePreflight(a: Assignment, files: File[], status: SubmissionStatus | null, now: number) {
  const { settings } = useData();
  const scheme = parseJsonMap<string>(settings.name_schemes)[a.courseId] ?? "";
  return useMemo(() => preflight(a, files, scheme, status, now), [a, files, scheme, status, now]);
}

/** Checklist shown before the upload to Moodle. */
export function SubmissionCheck({ a, checks }: { a: Assignment; checks: ReturnType<typeof preflight> }) {
  const { settings, updateSetting } = useData();
  const schemes = parseJsonMap<string>(settings.name_schemes);
  const hint = nameHint(a.intro);
  return (
    <div className="space-y-2 rounded-xl bg-slate-900/[0.03] p-3 text-xs dark:bg-white/5">
      <div className="font-semibold">Vor der Abgabe</div>
      <ul className="space-y-1">
        {checks.map((c) => (
          <li key={c.label} className="flex items-start gap-2">
            {ICON[c.state]}
            <span>
              <b className="font-medium">{c.label}:</b> {c.detail}
            </span>
          </li>
        ))}
      </ul>
      {hint && <p className="text-slate-500 dark:text-neutral-400">Aus der Aufgabe: „{hint}“</p>}
      <label className="block">
        <span className="mb-1 block text-slate-500 dark:text-neutral-400">Namensschema für diesen Kurs (* = beliebig)</span>
        <input
          className={inputClass}
          placeholder="Nachname_Modul_*.pdf"
          defaultValue={schemes[a.courseId] ?? ""}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v !== (schemes[a.courseId] ?? "")) void updateSetting("name_schemes", JSON.stringify({ ...schemes, [a.courseId]: v }));
          }}
        />
      </label>
    </div>
  );
}

/** Submitted and saved drafts of one assignment (stored on this device). */
export function VersionList({ cmid }: { cmid: number }) {
  const { settings, updateSetting, showToast } = useData();
  const list = parseVersions(settings.submission_versions)[cmid] ?? [];
  if (!list.length) return null;
  async function save(blob: string, name: string) {
    try {
      const row = await db.blobs.get(blob);
      if (!row) throw new Error("Datei liegt nicht mehr auf diesem Gerät");
      const r = await api.saveBlobFile(row.data, name);
      if (r) showToast(r.message);
    } catch (e) {
      showToast(errorMessage(e));
    }
  }
  return (
    <div className="text-xs">
      <div className="mb-1 font-semibold">Versionen auf diesem Gerät</div>
      <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
        {[...list].reverse().map((v) => (
          <li key={v.at} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
            <Badge tone={v.label === "final" ? "green" : "slate"}>{v.label}</Badge>
            <span className="text-slate-500 dark:text-neutral-400">
              {fmtDateTime(v.at)} · {v.sent ? "eingereicht" : "nur lokal"}
            </span>
            {v.files.map((f) => (
              <button key={f.blob} onClick={() => void save(f.blob, f.name)} className="flex min-w-0 items-center gap-1 text-blue-600 hover:underline">
                <Download className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">{f.name}</span> ({fmtSize(f.size)})
              </button>
            ))}
            {v.text && <span className="min-w-0 truncate text-slate-500">Text: {v.text.slice(0, 60)}</span>}
            <button
              aria-label={`Version ${v.label} löschen`}
              className={cx("ml-auto rounded p-1 text-slate-400 hover:bg-slate-900/5 dark:hover:bg-white/10")}
              onClick={() => window.confirm(`Lokale Version „${v.label}“ löschen? Die Abgabe in Moodle bleibt.`) && void removeVersion(settings.submission_versions, cmid, v.at).then((s) => updateSetting("submission_versions", s))}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
