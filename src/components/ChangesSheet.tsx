import type { ChangeEntry } from "../core/types";
import { fmtDateTime } from "../lib/format";
import { jumpTo } from "../lib/nav";
import { Badge, Modal, type BadgeTone } from "./ui";

const KIND: Record<ChangeEntry["kind"], { label: string; tone: BadgeTone }> = {
  neu: { label: "Neu", tone: "green" },
  geändert: { label: "Geändert", tone: "amber" },
  entfernt: { label: "Entfernt", tone: "red" },
};

/** All changes of a sync, grouped by area, with before → after, source and time. */
export default function ChangesSheet({ entries, onClose, title }: { entries: ChangeEntry[] | null; onClose: () => void; title?: string }) {
  const groups = new Map<string, ChangeEntry[]>();
  for (const e of entries ?? []) groups.set(e.area, [...(groups.get(e.area) ?? []), e]);
  return (
    <Modal open={!!entries && entries.length > 0} onClose={onClose} title={title ?? `${entries?.length ?? 0} übernommene Änderung(en)`}>
      <div className="space-y-4">
        {[...groups].map(([area, list]) => (
          <section key={area}>
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-neutral-400">{area}</h3>
            <ul className="divide-y divide-slate-900/5 rounded-2xl border border-slate-900/10 dark:divide-white/5 dark:border-white/10">
              {list.map((e, i) => (
                <li key={i} className="px-3 py-2.5">
                  <div className="flex items-start gap-2">
                    <Badge tone={KIND[e.kind].tone}>{KIND[e.kind].label}</Badge>
                    <span className="min-w-0 text-sm font-medium">{e.title}</span>
                  </div>
                  {(e.before || e.after) && (
                    <div className={`mt-1 text-sm ${area === "Noten" ? "private" : ""}`}>
                      {e.kind === "geändert" ? (
                        <>
                          <span className="text-slate-400 line-through">{e.before ?? "–"}</span> <span className="text-slate-400">→</span>{" "}
                          <span className="font-medium">{e.after ?? "–"}</span>
                        </>
                      ) : (
                        <span className="text-slate-600 dark:text-neutral-300">{e.after ?? e.before}</span>
                      )}
                    </div>
                  )}
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-neutral-400">
                    {e.source} · {fmtDateTime(e.at)}
                    {e.ref && (
                      <button className="ml-2 font-medium text-blue-600" onClick={() => (onClose(), jumpTo(e))}>
                        Öffnen
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}
