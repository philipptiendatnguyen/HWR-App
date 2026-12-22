import { Bell, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { DIGEST_EVENT, digestText, flushDigest, markDigestRead, nextSlot, parseDigest, readDigest, type DigestState } from "../core/digest";
import { fmtDateTime, fmtTime } from "../lib/format";
import { jumpTo } from "../lib/nav";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import ChangesSheet from "./ChangesSheet";
import { Card, SectionTitle, cx } from "./ui";

/** Morning/evening digest on the overview: every line leads straight to the change. */
export default function DigestCard() {
  const { settings, report } = useData();
  const cfg = parseDigest(settings.digest);
  const now = useNow();
  const [s, setS] = useState<DigestState | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const load = () => void readDigest().then(setS, () => undefined);
    load();
    window.addEventListener(DIGEST_EVENT, load);
    return () => window.removeEventListener(DIGEST_EVENT, load);
  }, [report]);
  if (!cfg.on || !s || (!s.last && !s.queue.length)) return null;
  const next = nextSlot(cfg, now);
  return (
    <>
      <SectionTitle
        right={
          s.last && (
            <button onClick={() => void markDigestRead()} className="text-xs font-medium text-blue-600">
              Gelesen
            </button>
          )
        }
      >
        {s.last ? `Digest · ${fmtDateTime(s.last.at)}` : "Digest"}
      </SectionTitle>
      <Card className="divide-y divide-slate-900/5 dark:divide-white/5">
        {s.last?.entries.slice(0, 5).map((e, i) => (
          <button key={i} onClick={() => jumpTo(e)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-slate-900/[0.03] dark:hover:bg-white/5">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{e.title}</div>
              <div className={cx("truncate text-xs text-slate-500 dark:text-neutral-400", e.area === "Noten" && "private")}>
                {e.area}
                {e.after ? ` · ${e.before ? `${e.before} → ` : ""}${e.after}` : ""}
              </div>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
          </button>
        ))}
        {s.last && s.last.entries.length > 5 && (
          <button onClick={() => setAll(true)} className="w-full px-4 py-2.5 text-left text-xs font-medium text-blue-600">
            Alle {s.last.entries.length} anzeigen
          </button>
        )}
        {s.queue.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-xs text-slate-500 dark:text-neutral-400">
            <Bell className="h-3.5 w-3.5" />
            <span className="min-w-0 flex-1">
              Gesammelt{next ? ` für ${fmtTime(next)} Uhr` : ""}: {digestText(s.queue)}
            </span>
            <button onClick={() => void flushDigest()} className="font-medium text-blue-600">
              Jetzt ansehen
            </button>
          </div>
        )}
      </Card>
      <ChangesSheet entries={all && s.last ? s.last.entries : null} onClose={() => setAll(false)} title="Digest" />
    </>
  );
}
