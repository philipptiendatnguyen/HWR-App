import { ArrowRight, Footprints, Loader2, RefreshCw, TrainFront } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Trip } from "../core/bvg";
import { CAMPUSES, roomInfo, type CampusId } from "../core/campus";
import { HOUSES, houseTrips, nextCommute, planCommute } from "../core/commute";
import { fmtDuration, fmtTime } from "../lib/format";
import { useNow } from "../lib/platform";
import { useData } from "../lib/store";
import { Card, SectionTitle, cx, inputClass } from "./ui";

const short = (c: CampusId) => CAMPUSES[c].name.replace("Campus ", "");

/** "Losgehen in 12 Min" with a tone that follows the urgency. */
function Leave({ ts, now }: { ts: number; now: number }) {
  const s = ts - now;
  return <span className={cx("font-semibold tabular-nums", s <= 60 ? "text-red-600 dark:text-red-400" : s <= 600 ? "text-amber-700 dark:text-amber-300" : "text-slate-900 dark:text-white")}>{s <= 60 ? "Jetzt losgehen" : `Losgehen in ${fmtDuration(Math.floor(s / 60) * 60)}`}</span>;
}

function Legs({ trip }: { trip: Trip }) {
  const lines = trip.legs.filter((l) => l.line);
  const ends = [trip.legs[0], trip.legs.at(-1)!].map((l) => (l.line ? null : Math.round((l.arriveTs - l.departTs) / 60)));
  return (
    <span className="flex flex-wrap items-center gap-1 text-xs">
      {ends[0] !== null && <span className="flex items-center text-slate-500"><Footprints className="h-3.5 w-3.5" aria-label="Fußweg" />{ends[0]}</span>}
      {lines.map((l, i) => (
        <span key={i} className="rounded-md bg-slate-900/5 px-1.5 py-0.5 font-semibold dark:bg-white/10" title={`${fmtTime(l.departTs)} ${l.from} → ${l.to}`}>
          {l.line}
          {l.delayMin > 0 && <span className="ml-0.5 text-red-600 dark:text-red-400">+{l.delayMin}</span>}
        </span>
      ))}
      {ends[1] !== null && trip.legs.length > 1 && <span className="flex items-center text-slate-500"><Footprints className="h-3.5 w-3.5" aria-label="Fußweg" />{ends[1]}</span>}
    </span>
  );
}

/** Dashboard: appears on days with lectures at both campuses. */
export default function CommuteCard() {
  const { lectures } = useData();
  const now = useNow(15_000);
  const c = useMemo(() => nextCommute(lectures, now), [lectures, now]);
  const key = c && `${c.from.uid}>${c.to.uid}:${c.from.endTs}:${c.to.startTs}:${c.fromHouse}:${c.toHouse}`;
  const [plan, setPlan] = useState<{ key: string; hit: Awaited<ReturnType<typeof planCommute>> | "error" } | null>(null);
  const hit = plan?.key === key ? plan?.hit : undefined;
  // Every minute in the last hour before leaving (delays), otherwise every ten minutes.
  const near = !!hit && hit !== "error" && hit.trip.departTs - now < 3600;

  useEffect(() => {
    if (!c || !key) return;
    let alive = true;
    const load = () => {
      if (document.visibilityState === "hidden") return;
      planCommute(c, Math.floor(Date.now() / 1000)).then(
        (h) => alive && setPlan({ key, hit: h }),
        () => alive && setPlan((p) => (p?.key === key && p.hit !== "error" ? p : { key, hit: "error" })),
      );
    };
    load();
    const id = window.setInterval(load, near ? 60_000 : 600_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", load);
    };
  }, [key, near]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!c) return null;
  return (
    <>
      <SectionTitle>Standortwechsel</SectionTitle>
      <Card className="space-y-1.5 p-4 text-sm">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <TrainFront className="h-4 w-4 shrink-0 text-blue-600" />
          <span className="font-medium">{short(c.a)} Haus {c.fromHouse}</span>
          <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-label="nach" />
          <span className="font-medium">{short(c.b)} Haus {c.toHouse}</span>
        </div>
        {hit === undefined ? (
          <div className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Verbindung wird gesucht …</div>
        ) : hit === null || hit === "error" ? (
          <div className="text-xs text-slate-500">{hit ? "Keine Verbindung zur VBB-Auskunft." : "Keine passende Verbindung gefunden."} Plane rund eine Stunde ein.</div>
        ) : (
          <>
            <div className="text-lg leading-snug" role="status"><Leave ts={hit.trip.departTs} now={now} /></div>
            <Legs trip={hit.trip} />
            <div className="text-xs text-slate-500 dark:text-neutral-400">
              {fmtTime(hit.trip.departTs)} – {fmtTime(hit.trip.arriveTs)} · {Math.round((hit.trip.arriveTs - hit.trip.departTs) / 60)} min Tür zu Tür · {c.to.title}, {fmtTime(c.to.startTs)}, {roomInfo(c.to.effectiveRoom || c.to.room).room}
            </div>
            {hit.late > 0 && <div className="text-xs font-semibold text-red-600 dark:text-red-400">Frühestens {hit.late} min nach Beginn da.</div>}
          </>
        )}
      </Card>
    </>
  );
}

/** Campus map: connections to the other campus from now on. */
export function CommutePanel({ campus, house }: { campus: CampusId; house: string | null }) {
  const other: CampusId = campus === "lichtenberg" ? "schoeneberg" : "lichtenberg";
  const now = useNow(15_000);
  const [from, setFrom] = useState(house && HOUSES[campus][house] ? house : campus === "lichtenberg" ? "6B" : "B");
  const [to, setTo] = useState(other === "lichtenberg" ? "6B" : "B");
  const [list, setList] = useState<Trip[] | "error" | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (house && HOUSES[campus][house]) setFrom(house);
  }, [campus, house]);
  useEffect(() => {
    let alive = true;
    setList(null);
    houseTrips(campus, from, other, to, { departure: Math.floor(Date.now() / 1000) + 60 }).then(
      (t) => alive && setList(t),
      () => alive && setList("error"),
    );
    return () => {
      alive = false;
    };
  }, [campus, other, from, to, tick]);
  const open = Array.isArray(list) ? list.filter((t) => t.departTs > now - 60).slice(0, 3) : [];
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {([[campus, from, setFrom], [other, to, setTo]] as const).map(([c, value, set], i) => (
          <select key={c} aria-label={i ? "Ziel" : "Start"} className={cx(inputClass, "min-w-0 flex-1 basis-36 py-1.5 text-xs")} value={value} onChange={(e) => set(e.target.value)}>
            {Object.keys(HOUSES[c]).sort((a, b) => a.localeCompare(b, "de", { numeric: true })).map((h) => (
              <option key={h} value={h}>{i ? "Nach" : "Von"} {short(c)}, Haus {h}</option>
            ))}
          </select>
        ))}
        <button aria-label="Verbindungen neu laden" className="rounded-lg p-2 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10" onClick={() => setTick((n) => n + 1)}>
          <RefreshCw className={cx("h-4 w-4", list === null && "animate-spin")} />
        </button>
      </div>
      {list === "error" ? (
        <p className="text-xs text-slate-500">Keine Verbindung zur VBB-Auskunft.</p>
      ) : list && !open.length ? (
        <p className="text-xs text-slate-500">Keine Verbindung gefunden. Bitte neu laden.</p>
      ) : (
        <ul className="divide-y divide-slate-900/5 dark:divide-white/5">
          {open.map((t, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <Leave ts={t.departTs} now={now} />
              <span className="text-xs tabular-nums text-slate-500 dark:text-neutral-400">{fmtTime(t.departTs)} – {fmtTime(t.arriveTs)} · {Math.round((t.arriveTs - t.departTs) / 60)} min</span>
              <Legs trip={t} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
