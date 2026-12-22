import { Calculator } from "lucide-react";
import { useMemo, useState } from "react";
import type { SamTable } from "../core/scrapers/sam";
import { gradeRows, neededAverage, summarize } from "../lib/grades";
import { useData } from "../lib/store";
import { Card, cx, inputClass } from "./ui";

const fmt = (n: number) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const parse = (s: string) => Number(s.replace(",", "."));

/** ECTS-weighted average, ECTS progress and "what if" target simulator for the S.A.M. grade table. */
export default function GradeCalculator({ tables }: { tables: SamTable[] }) {
  const { settings, updateSetting } = useData();
  const rows = useMemo(() => tables.flatMap((t) => gradeRows(t) ?? []), [tables]);
  const s = useMemo(() => summarize(rows), [rows]);
  const total = Number(settings.sam_total_ects) || 210;
  const [target, setTarget] = useState("2,0");
  const [remaining, setRemaining] = useState<string | null>(null);
  if (!rows.length) return null;
  const rest = remaining != null ? parse(remaining) : Math.max(0, total - s.earnedEcts);
  const need = neededAverage(s, parse(target), rest);
  const pct = Math.min(100, (s.earnedEcts / total) * 100);
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center gap-2 font-semibold">
        <Calculator className="h-4 w-4 text-blue-600" /> Notenspiegel
      </div>
      <div className="flex flex-wrap items-end gap-6">
        <div>
          <div className="private text-3xl font-bold tabular-nums">{s.average != null ? fmt(s.average) : "–"}</div>
          <div className="text-xs text-slate-500">Schnitt (nach ECTS gewichtet, {s.gradedEcts} ECTS benotet)</div>
        </div>
        <div className="min-w-48 flex-1">
          <div className="mb-1 flex justify-between text-xs text-slate-500">
            <span>{s.earnedEcts} ECTS erreicht</span>
            <span>
              von{" "}
              <input
                className="w-12 rounded border border-slate-900/10 bg-transparent px-1 text-right dark:border-white/15"
                defaultValue={total}
                onBlur={(e) => void updateSetting("sam_total_ects", String(Math.max(1, Number(e.target.value) || 210)))}
              />
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/10">
            <div className="h-full rounded-full bg-green-500" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-900/5 pt-3 text-sm dark:border-white/5">
        Wunschschnitt
        <input className={cx(inputClass, "w-20")} value={target} onChange={(e) => setTarget(e.target.value)} inputMode="decimal" />
        bei noch
        <input className={cx(inputClass, "w-20")} value={remaining ?? String(rest)} onChange={(e) => setRemaining(e.target.value)} inputMode="numeric" />
        benoteten ECTS →
        <b
          className={cx(
            "private",
            need == null ? "" : need < 1 ? "text-red-600" : need > 4 ? "text-green-600" : "text-blue-700 dark:text-blue-300",
          )}
        >
          {need == null || !Number.isFinite(need)
            ? "–"
            : need < 1
              ? `nicht mehr erreichbar (bräuchte ${fmt(need)})`
              : need > 4
                ? "sicher – Bestehen reicht"
                : `nötig: Ø ${fmt(need)}`}
        </b>
      </div>
    </Card>
  );
}
