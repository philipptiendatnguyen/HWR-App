import { Accessibility, ArrowLeftRight, Bike, Building2, Clock, DoorOpen, Footprints, Loader2, MapPin, Navigation, Navigation2, Printer, Radar, RefreshCw, Search, SquareParking, TrainFront, Trees, X, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { CAMPUSES, mapsLinks, roomInfo, type CampusId } from "../core/campus";
import { hm } from "../core/lectureEdits";
import type { RoomSlot } from "../core/samWatch";
import type { LectureView } from "../core/types";
import { berlinDateKey, weekdayOfKey } from "../core/util";
import {
  computeCampusState,
  floorLabel,
  formatMinutes,
  type BuildingSummary,
  type CourtyardDef,
  type Room3D,
  type RoomStatus,
} from "../lib/campus3d";
import { campusRoute, SITES } from "../lib/campusRoute";
import type { CampusScene, Layer } from "../lib/campusScene";
import { fmtDateTime } from "../lib/format";
import { openUrl } from "../lib/open";
import { IS_IOS, reducedMotion, useNow, useThemeKey } from "../lib/platform";
import { useData } from "../lib/store";
import { CommutePanel } from "./CommuteCard";
import { Badge, Button, Card, Segmented, cx, inputClass } from "./ui";

type Selection =
  | { kind: "room"; id: string }
  | { kind: "building"; id: string }
  | { kind: "courtyard"; id: string }
  | null;

const WEEKDAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa"] as const;

const STATUS_META: Record<RoomStatus, { label: string; tone: "green" | "amber" | "red" | "blue" | "slate"; fill: string; top: string }> = {
  free: { label: "Frei", tone: "green", fill: "#16a34a", top: "#22c55e" },
  soon: { label: "Gleich belegt", tone: "amber", fill: "#d97706", top: "#f59e0b" },
  occupied: { label: "Belegt", tone: "red", fill: "#dc2626", top: "#ef4444" },
  mine: { label: "Deine Vorlesung", tone: "blue", fill: "#2563eb", top: "#3b82f6" },
  facility: { label: "Einrichtung", tone: "slate", fill: "#64748b", top: "#94a3b8" },
  unknown: { label: "Keine VVZ-Daten", tone: "slate", fill: "#64748b", top: "#94a3b8" },
};

const CHIP = (on: boolean) => cx("flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium", on ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-700 dark:bg-white/10 dark:text-neutral-200");
/** Suggested start and destination of the walking route. */
const WALK: Record<CampusId, [string, string]> = { lichtenberg: ["s:u5", "h:6B"], schoeneberg: ["s:bayer", "h:B"] };
const LAYERS: Array<[Layer, string, typeof Bike]> = [["bike", "Fahrrad", Bike], ["access", "Barrierefrei", Accessibility], ["car", "Parken", SquareParking]];
const LAYER_KEY = "hwr-campus-layers";
function savedLayers(): Record<Layer, boolean> {
  const all = { bike: true, access: true, car: true };
  try {
    return { ...all, ...(JSON.parse(localStorage.getItem(LAYER_KEY) ?? "{}") as object) };
  } catch {
    return all;
  }
}

interface CampusMap3DProps {
  campus: CampusId;
  onCampusChange: (c: CampusId) => void;
  slots: RoomSlot[];
  lectures: LectureView[];
  /** Time of the loaded S.A.M. course directory; without it nothing counts as "free". */
  cacheTs: number | null;
  busy: boolean;
  onLoadVvz: () => void;
  initialRoomCode?: string | null;
}

export default function CampusMap3D({
  campus,
  onCampusChange,
  slots,
  lectures,
  cacheTs,
  busy,
  onLoadVvz,
  initialRoomCode,
}: CampusMap3DProps) {
  const now = useNow(60_000);
  const [liveH, liveM] = hm(now).split(":").map(Number);
  const liveWeekday = weekdayOfKey(berlinDateKey(now));
  const liveMinute = liveH * 60 + liveM;

  const [useLiveTime, setUseLiveTime] = useState(true);
  const [customWeekday, setCustomWeekday] = useState(() => Math.min(5, Math.max(0, liveWeekday)));
  const [customMinute, setCustomMinute] = useState(() => Math.min(20 * 60, Math.max(8 * 60, Math.round(liveMinute / 15) * 15)));
  const [selectedFloor, setSelectedFloor] = useState<number | "all">("all");
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Selection>(null);

  const { settings } = useData();
  const themeKey = useThemeKey();
  const [hover, setHover] = useState<{ x: number; y: number; kind: "room" | "building" | "courtyard"; id: string } | null>(null);
  const [radar, setRadar] = useState(false);
  const [routing, setRouting] = useState(false);
  const [commuting, setCommuting] = useState(false);
  const [layers, setLayers] = useState(savedLayers);
  const [from, setFrom] = useState(WALK[campus][0]);
  const [to, setTo] = useState(WALK[campus][1]);
  const site = SITES[campus];
  useEffect(() => {
    try {
      localStorage.setItem(LAYER_KEY, JSON.stringify(layers));
    } catch {
      /* storage blocked: applies until reload */
    }
  }, [layers]);
  const [stepFree, setStepFree] = useState(false);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [ready, setReady] = useState(0);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const needleRef = useRef<HTMLSpanElement | null>(null);
  const sceneRef = useRef<CampusScene | null>(null);

  const activeWeekday = useLiveTime ? liveWeekday : customWeekday;
  const activeMinute = useLiveTime ? liveMinute : customMinute;

  const state = useMemo(
    () => computeCampusState(campus, slots, lectures, activeWeekday, activeMinute, !!cacheTs),
    [campus, slots, lectures, activeWeekday, activeMinute, cacheTs],
  );

  // Reset floor/selection when switching campus.
  useEffect(() => {
    setSelectedFloor("all");
    setSelection(null);
    setRouting(false);
    [setFrom, setTo].forEach((set, i) => set(WALK[campus][i]));
  }, [campus]);

  // Focus room passed from "Freie Räume" list.
  useEffect(() => {
    if (!initialRoomCode) return;
    const hit = state.rooms.find((r) => r.code.toLowerCase() === initialRoomCode.toLowerCase());
    if (hit) {
      setSelection({ kind: "room", id: hit.id });
      setSelectedFloor(hit.floor);
    }
  }, [initialRoomCode, state.rooms]);

  const searchHits = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{ kind: "room" | "building" | "courtyard"; id: string; title: string; sub: string; floor?: number }> = [];
    for (const r of state.rooms) {
      if (r.code.toLowerCase().includes(q) || (r.note ?? "").toLowerCase().includes(q)) {
        const b = state.buildings.find((x) => x.building.id === r.buildingId)?.building;
        results.push({
          kind: "room",
          id: r.id,
          title: r.code,
          sub: `${b?.name ?? ""} · ${floorLabel(r.floor)} · ${STATUS_META[r.status].label}`,
          floor: r.floor,
        });
      }
    }
    for (const s of state.buildings) {
      if (s.building.name.toLowerCase().includes(q) || s.building.house.toLowerCase().includes(q)) {
        results.push({
          kind: "building",
          id: s.building.id,
          title: s.building.name,
          sub: `${s.freeCount} frei · ${s.occupiedCount + s.mineCount} belegt`,
        });
      }
    }
    for (const c of state.layout.courtyards) {
      if (c.name.toLowerCase().includes(q) || c.subtitle.toLowerCase().includes(q)) {
        results.push({
          kind: "courtyard",
          id: c.id,
          title: c.name,
          sub: c.subtitle,
        });
      }
    }
    return results.slice(0, 8);
  }, [query, state]);

  // Next own lecture per house; the earliest one gets the radar pin.
  const nextByHouse = useMemo(() => {
    const out = new Map<string, LectureView>();
    const list = lectures.filter((l) => l.effectiveRoom && !l.effectiveOnline && !l.effectiveCancelled && l.endTs > now).sort((a, b) => a.startTs - b.startTs);
    for (const l of list) {
      const id = state.rooms.find((r) => r.code === roomInfo(l.effectiveRoom).room)?.buildingId;
      if (id && !out.has(id)) out.set(id, l);
    }
    return out;
  }, [lectures, now, state]);
  const next = useMemo(() => {
    const hit = [...nextByHouse].sort((a, b) => a[1].startTs - b[1].startTs)[0];
    return hit ? { buildingId: hit[0], label: `${hm(hit[1].startTs)} · ${roomInfo(hit[1].effectiveRoom).room}` } : null;
  }, [nextByHouse]);

  const route = useMemo(() => (routing ? campusRoute(from, to, stepFree, campus) : null), [routing, campus, from, to, stepFree]);
  const accent = settings.accent === "blue" ? "#2563eb" : "#d50c2f";

  // three.js is loaded with the first visit of the map.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let gone = false;
    setSceneError(null);
    import("../lib/campusScene")
      .then(({ createCampusScene }) => {
        if (gone) return;
        sceneRef.current = createCampusScene(host, campus, {
          theme: themeKey,
          accent,
          reducedMotion: reducedMotion(),
          onPick: (hit) => setSelection(hit),
          onHover: setHover,
          onYaw: (yaw) => needleRef.current?.style.setProperty("transform", `rotate(${yaw}rad)`),
        });
        setReady((n) => n + 1);
      })
      .catch((e) => !gone && setSceneError(e instanceof Error ? e.message : String(e)));
    return () => {
      gone = true;
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, [campus, themeKey, accent]);

  useEffect(() => {
    sceneRef.current?.update({ state, floor: selectedFloor, selected: selection, radar, next, route, layers });
  }, [ready, state, selectedFloor, selection, radar, next, route, layers]);

  const selectedRoom: Room3D | null = selection?.kind === "room" ? state.rooms.find((r) => r.id === selection.id) ?? null : null;
  const selectedBuilding: BuildingSummary | null =
    selection?.kind === "building"
      ? state.buildings.find((b) => b.building.id === selection.id) ?? null
      : selectedRoom
        ? state.buildings.find((b) => b.building.id === selectedRoom.buildingId) ?? null
        : null;
  const selectedCourtyard: CourtyardDef | null =
    selection?.kind === "courtyard" ? state.layout.courtyards.find((c) => c.id === selection.id) ?? null : null;

  const totalFreeNow = state.buildings.reduce((s, b) => s + b.freeCount, 0);
  const totalOccupiedNow = state.buildings.reduce((s, b) => s + b.occupiedCount + b.mineCount, 0);
  const maps = mapsLinks(campus);
  const hoverText = (() => {
    if (!hover) return null;
    if (hover.kind === "room") {
      const r = state.rooms.find((x) => x.id === hover.id);
      return r && { a: `Raum ${r.code}`, b: `${floorLabel(r.floor)} · ${STATUS_META[r.status].label}` };
    }
    if (hover.kind === "courtyard") {
      const c = state.layout.courtyards.find((x) => x.id === hover.id);
      return c && { a: c.name, b: c.subtitle };
    }
    const b = state.buildings.find((x) => x.building.id === hover.id);
    return b && { a: b.building.name, b: b.building.subtitle };
  })();
  const routeTo = (house: string, end: "from" | "to") => {
    const id = `h:${house}`;
    if (end === "to") {
      setTo(id);
      if (from === id) setFrom(WALK[campus][0]);
    } else {
      setFrom(id);
      if (to === id) setTo(id === WALK[campus][1] ? site.places.at(-1)!.id : WALK[campus][1]);
    }
    setRouting(true);
  };

  return (
    <div className="space-y-3">
      {/* Top controls */}
      <Card className="space-y-3 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Segmented<CampusId>
            value={campus}
            onChange={onCampusChange}
            options={(Object.keys(CAMPUSES) as CampusId[]).map((c) => ({ value: c, label: CAMPUSES[c].name.replace("Campus ", "") }))}
          />
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-slate-500 sm:inline">
              {cacheTs ? `VVZ vom ${fmtDateTime(cacheTs)}` : "VVZ noch nicht geladen"}
            </span>
            <Button variant="ghost" className="px-2.5 py-1.5 text-xs" onClick={onLoadVvz} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} VVZ laden
            </Button>
          </div>
        </div>

        {/* Search + Floor Slicer */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              className={cx(inputClass, "pl-9")}
              placeholder="Raum, Haus oder Hof suchen …"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {searchHits.length > 0 && (
              <div className="absolute right-0 left-0 z-20 mt-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-white/10 dark:bg-neutral-900">
                {searchHits.map((h) => (
                  <button
                    key={`${h.kind}:${h.id}`}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-white/10"
                    onClick={() => {
                      setSelection({ kind: h.kind, id: h.id });
                      if (h.floor !== undefined) setSelectedFloor(h.floor);
                      setQuery("");
                    }}
                  >
                    <span className="font-medium">{h.title}</span>
                    <span className="text-xs text-slate-500 dark:text-neutral-400">{h.sub}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-1">
            <button
              onClick={() => setSelectedFloor("all")}
              className={cx(
                "rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                selectedFloor === "all"
                  ? "bg-blue-600 text-white"
                  : "bg-slate-900/5 text-slate-600 hover:bg-slate-900/10 dark:bg-white/10 dark:text-neutral-300",
              )}
            >
              Alle Etagen
            </button>
            {Array.from({ length: state.maxFloors }, (_, fl) => (
              <button
                key={fl}
                onClick={() => setSelectedFloor(fl)}
                className={cx(
                  "rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                  selectedFloor === fl
                    ? "bg-blue-600 text-white"
                    : "bg-slate-900/5 text-slate-600 hover:bg-slate-900/10 dark:bg-white/10 dark:text-neutral-300",
                )}
              >
                {floorLabel(fl)}
              </button>
            ))}
          </div>
        </div>

        {/* Time scrubber */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-900/5 pt-2.5 text-xs dark:border-white/5">
          <button
            onClick={() => setUseLiveTime(true)}
            className={cx(
              "flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium",
              useLiveTime ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-600 dark:bg-white/10 dark:text-neutral-300",
            )}
          >
            <Clock className="h-3.5 w-3.5" /> Jetzt ({formatMinutes(liveMinute)})
          </button>
          <select
            className={cx(inputClass, "!w-auto py-1 text-xs")}
            value={activeWeekday}
            onChange={(e) => {
              setUseLiveTime(false);
              setCustomWeekday(Number(e.target.value));
            }}
          >
            {WEEKDAYS.map((d, i) => (
              <option key={d} value={i}>
                {d}
              </option>
            ))}
          </select>
          <input
            type="range"
            min={8 * 60}
            max={20 * 60}
            step={15}
            value={Math.min(20 * 60, Math.max(8 * 60, activeMinute))}
            onChange={(e) => {
              setUseLiveTime(false);
              setCustomMinute(Number(e.target.value));
            }}
            className="h-11 min-w-[140px] flex-1 accent-blue-600"
          />
          <span className="w-12 text-right font-mono font-medium">{formatMinutes(activeMinute)}</span>
        </div>
      </Card>

      {/* Radar + route */}
      <Card className="space-y-2.5 p-3 sm:px-4">
        <div className="flex flex-wrap gap-2">
          <button aria-pressed={radar} onClick={() => (!radar && !cacheTs ? onLoadVvz() : undefined, setRadar((v) => !v))} className={CHIP(radar)}>
            <Radar className="h-3.5 w-3.5" /> Raum-Radar
          </button>
          <button aria-pressed={routing} onClick={() => setRouting((v) => !v)} className={CHIP(routing)}>
            <Footprints className="h-3.5 w-3.5" /> Fußweg
          </button>
          <button aria-pressed={commuting} onClick={() => setCommuting((v) => !v)} className={CHIP(commuting)}>
            <TrainFront className="h-3.5 w-3.5" /> Nach {campus === "lichtenberg" ? "Schöneberg" : "Lichtenberg"}
          </button>
          {radar && (
            <p className="min-w-0 flex-1 basis-48 self-center text-xs text-slate-500">
              {cacheTs ? `${totalFreeNow} freie Räume laut S.A.M.` : "Freie Räume erscheinen, sobald das S.A.M.-Vorlesungsverzeichnis geladen ist."}
              {next ? ` Nächste Vorlesung: ${next.label}.` : ""}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Ebenen der Karte">
          <span className="text-xs text-slate-500">Ebenen</span>
          {LAYERS.map(([k, label, Icon]) => (
            <button
              key={k}
              aria-pressed={layers[k]}
              className={cx("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium", layers[k] ? "border-blue-600 text-blue-700 dark:border-blue-400 dark:text-blue-300" : "border-slate-900/15 text-slate-500 dark:border-white/15 dark:text-neutral-400")}
              onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}
            >
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
        {commuting && <CommutePanel key={campus} campus={campus} house={selectedBuilding?.building.house ?? null} />}
        {routing && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {([["Start", from, setFrom], ["Ziel", to, setTo]] as const).map(([label, value, set], i) => (
                <div key={label} className="flex min-w-0 flex-1 basis-40 items-center gap-2">
                  {i === 1 && (
                    <button aria-label="Start und Ziel tauschen" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-900/5 dark:hover:bg-white/10" onClick={() => (setFrom(to), setTo(from))}>
                      <ArrowLeftRight className="h-4 w-4" />
                    </button>
                  )}
                  <select aria-label={label} className={cx(inputClass, "min-w-0 flex-1 py-1.5 text-xs")} value={value} onChange={(e) => set(e.target.value)}>
                    {site.places.map((p) => (
                      <option key={p.id} value={p.id}>
                        {label}: {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
              <label className="flex items-center gap-1.5 text-xs font-medium">
                <input type="checkbox" className="h-4 w-4 accent-blue-600" checked={stepFree} onChange={(e) => setStepFree(e.target.checked)} />
                <Accessibility className="h-4 w-4 text-blue-600" /> Stufenlos
              </label>
            </div>
            {route ? (
              <div className="text-xs text-slate-600 dark:text-neutral-300" role="status">
                <b className="text-sm text-slate-900 dark:text-white">{route.minutes} min</b> · {route.meters.toLocaleString("de-DE")} m
                {from.startsWith("h:") && ` · ab Eingang ${route.from}`}
                {to.startsWith("h:") && ` · bis Eingang ${route.to}`}
                {route.steps && " · mit Stufen"}
                {route.passage && " · Durchgang durch Haus 3 (nur wenn geöffnet)"}
                {route.unconfirmed.length > 0 && <div className="mt-1 text-amber-700 dark:text-amber-300">Stufenloser Eingang nicht bestätigt: {route.unconfirmed.join(", ")}. Bitte vorher erfragen.</div>}
                {stepFree && <div className="mt-1 text-slate-500">Aufzüge sind nicht erfasst.</div>}
              </div>
            ) : (
              <p className="text-xs text-slate-500">Bitte zwei verschiedene Orte wählen.</p>
            )}
          </div>
        )}
      </Card>

      {/* 3D viewport */}
      <Card className="relative overflow-hidden p-0">
        <div className="relative h-[400px] w-full select-none sm:h-[520px]">
          <div ref={hostRef} className="absolute inset-0" />
          {!ready && !sceneError && (
            <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> 3D-Karte wird geladen …
            </div>
          )}
          {sceneError && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-500">3D-Ansicht nicht möglich ({sceneError}). Häuser und Räume kannst du unten auswählen.</div>}

          {hover && hoverText && (
            <div
              className="pointer-events-none absolute z-10 max-w-44 rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-xs text-white shadow-md"
              style={{ left: Math.max(4, Math.min(hover.x + 12, (hostRef.current?.clientWidth ?? 300) - 180)), top: Math.max(8, hover.y - 56) }}
            >
              <div className="font-semibold">{hoverText.a}</div>
              <div className="text-[11px] text-slate-300">{hoverText.b}</div>
            </div>
          )}

          <div className="absolute right-3 bottom-3 flex flex-col gap-1.5">
            {(
              [
                ["Nach Norden ausrichten", () => sceneRef.current?.reset(), <span ref={needleRef} className="block"><Navigation2 className="h-4 w-4 fill-red-600 text-red-600" /></span>],
                ["Hineinzoomen", () => sceneRef.current?.zoom(0.75), <ZoomIn className="h-4 w-4" />],
                ["Herauszoomen", () => sceneRef.current?.zoom(1.33), <ZoomOut className="h-4 w-4" />],
              ] as const
            ).map(([label, run, icon]) => (
              <button key={label} aria-label={label} title={label} onClick={run} className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/90 text-slate-700 shadow hover:bg-white dark:bg-neutral-900/90 dark:text-neutral-200">
                {icon}
              </button>
            ))}
          </div>

        </div>
        {(radar || selectedFloor !== "all") && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 pt-2 text-[11px] font-medium">
            {(selectedFloor !== "all"
              ? [["bg-green-500", "Frei"], ["bg-amber-500", "Gleich belegt"], ["bg-red-500", "Belegt"], ["bg-blue-500", "Deine VL"]]
              : [["bg-green-600", "Freie Räume"], ["bg-amber-700", "Nichts frei"], ["bg-slate-400", "Keine Daten"], ["bg-blue-600", "Nächste Vorlesung"]]
            ).map(([dot, text]) => (
              <span key={text} className="flex items-center gap-1">
                <span className={cx("h-2.5 w-2.5 rounded-full", dot)} /> {text}
              </span>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-1.5 text-[11px] text-slate-500">
          <span>{window.matchMedia("(pointer: coarse)").matches ? "Ein Finger dreht, zwei Finger verschieben und zoomen." : "Ziehen dreht, Umschalt + Ziehen verschiebt, nach einem Klick zoomt das Mausrad."}</span>
          <button className="hover:underline" onClick={() => void openUrl("https://www.openstreetmap.org/copyright")}>
            Kartendaten © OpenStreetMap-Mitwirkende{campus === "schoeneberg" && ", Geoportal Berlin"}
          </button>
        </div>
      </Card>

      {/* Detail Inspector */}
      {selectedRoom ? (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <DoorOpen className="h-5 w-5 text-blue-600" />
                <h3 className="text-base font-semibold">Raum {selectedRoom.code}</h3>
                <Badge tone={STATUS_META[selectedRoom.status].tone}>
                  {selectedRoom.status === "free"
                    ? selectedRoom.freeMin === null
                      ? "Heute frei"
                      : `Frei · noch ${selectedRoom.freeMin} min`
                    : selectedRoom.status === "soon"
                      ? `Gleich belegt (in ${selectedRoom.freeMin} min)`
                      : STATUS_META[selectedRoom.status].label}
                </Badge>
                {selectedRoom.isPrinter && (
                  <Badge tone="teal">
                    <Printer className="mr-1 inline h-3 w-3" /> FollowMe
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {selectedBuilding?.building.name} · {floorLabel(selectedRoom.floor)}
                {selectedRoom.note ? ` · ${selectedRoom.note}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedFloor !== selectedRoom.floor && (
                <Button variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => setSelectedFloor(selectedRoom.floor)}>
                  Etage {floorLabel(selectedRoom.floor)} zeigen
                </Button>
              )}
              <Button
                variant="ghost"
                className="px-2.5 py-1 text-xs"
                onClick={() => void openUrl(IS_IOS ? maps.apple : maps.google)}
              >
                <Navigation className="h-3.5 w-3.5" /> Route
              </Button>
            </div>
          </div>

          {selectedRoom.activeBooking && (
            <div className="rounded-xl bg-slate-900/[0.04] p-3 text-sm dark:bg-white/5">
              <div className="text-xs font-medium text-slate-500">Läuft gerade ({formatMinutes(selectedRoom.activeBooking.from)}–{formatMinutes(selectedRoom.activeBooking.to)})</div>
              <div className="font-medium">
                {selectedRoom.activeBooking.title ?? "Belegt laut S.A.M.-Vorlesungsverzeichnis"}
                {selectedRoom.activeBooking.lecturer ? ` · ${selectedRoom.activeBooking.lecturer}` : ""}
              </div>
            </div>
          )}

          {/* 08:00 - 20:00 Timeline */}
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>08:00</span>
              <span>Tagesbelegung ({WEEKDAYS[activeWeekday] ?? "Tag"})</span>
              <span>20:00</span>
            </div>
            <div className="relative h-5 overflow-hidden rounded-lg bg-green-500/20 dark:bg-green-500/15">
              {selectedRoom.bookings.map((bk, idx) => {
                const startPct = Math.max(0, ((bk.from - 8 * 60) / (12 * 60)) * 100);
                const endPct = Math.min(100, ((bk.to - 8 * 60) / (12 * 60)) * 100);
                if (endPct <= 0 || startPct >= 100) return null;
                return (
                  <div
                    key={idx}
                    title={`${formatMinutes(bk.from)}–${formatMinutes(bk.to)}${bk.title ? ` ${bk.title}` : ""}`}
                    className={cx("absolute top-0 bottom-0", bk.isMine ? "bg-blue-600" : "bg-red-500/80")}
                    style={{ left: `${startPct}%`, width: `${Math.max(1.5, endPct - startPct)}%` }}
                  />
                );
              })}
              {activeMinute >= 8 * 60 && activeMinute <= 20 * 60 && (
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-slate-900 dark:bg-white"
                  style={{ left: `${((activeMinute - 8 * 60) / (12 * 60)) * 100}%` }}
                />
              )}
            </div>
          </div>

          {selectedRoom.bookings.length > 0 ? (
            <ul className="divide-y divide-slate-900/5 text-xs dark:divide-white/5">
              {selectedRoom.bookings.map((bk, i) => (
                <li key={i} className="flex items-center justify-between py-1.5">
                  <span className="font-mono font-medium">
                    {formatMinutes(bk.from)} – {formatMinutes(bk.to)}
                  </span>
                  <span className="truncate pl-3 text-slate-600 dark:text-neutral-300">
                    {bk.title ?? "Belegt (VVZ)"}
                    {bk.lecturer ? ` · ${bk.lecturer}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-slate-500">
              {state.hasOccupancyData ? "Für diesen Wochentag keine Belegung eingetragen." : "Noch keine VVZ-Daten geladen – oben „VVZ laden“ drücken."}
            </p>
          )}
        </Card>
      ) : selectedBuilding ? (
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Building2 className="h-5 w-5 text-blue-600" />
                <h3 className="text-base font-semibold">{selectedBuilding.building.name}</h3>
                {cacheTs && <Badge tone="green">{selectedBuilding.freeCount} frei</Badge>}
                {selectedBuilding.occupiedCount + selectedBuilding.mineCount > 0 && <Badge tone="red">{selectedBuilding.occupiedCount + selectedBuilding.mineCount} belegt</Badge>}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {selectedBuilding.building.subtitle} · {selectedBuilding.building.floors} Geschosse
              </p>
            </div>
            {selectedBuilding.building.printers.length > 0 && (
              <Badge tone="teal">
                <Printer className="mr-1 inline h-3 w-3" /> {selectedBuilding.building.printers.join(", ")}
              </Badge>
            )}
          </div>

          <div className="space-y-1 text-sm">
            <div>
              <span className="text-slate-500">Nächste Vorlesung hier: </span>
              {(() => {
                const l = nextByHouse.get(selectedBuilding.building.id);
                return l ? <b className="font-medium">{l.title} · {fmtDateTime(l.startTs)} · {l.effectiveRoom}</b> : "keine eingetragen";
              })()}
            </div>
            <div>
              <span className="text-slate-500">Freie Lernräume jetzt: </span>
              {cacheTs
                ? state.rooms.filter((r) => r.buildingId === selectedBuilding.building.id && r.status === "free").slice(0, 6).map((r) => r.code).join(", ") || "keine bekannt"
                : "erst „VVZ laden“"}
            </div>
            <div className="flex items-start gap-1.5 text-xs text-slate-500">
              <Accessibility className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {(() => {
                const e = site.geo.ent.filter((x) => x[0] === selectedBuilding.building.house && x[2] === 1).map((x) => x[3]);
                return e.length ? `Stufenloser Eingang: ${e.join("; ")}` : "Stufenloser Eingang nicht bestätigt";
              })()}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button className="px-2.5 py-1 text-xs" onClick={() => routeTo(selectedBuilding.building.house, "to")}>
              <Footprints className="h-3.5 w-3.5" /> Fußweg hierher
            </Button>
            <Button variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => routeTo(selectedBuilding.building.house, "from")}>
              Von hier starten
            </Button>
            <Button variant="ghost" className="px-2.5 py-1 text-xs" aria-label="Auswahl schließen" onClick={() => setSelection(null)}>
              <X className="h-3.5 w-3.5" /> Schließen
            </Button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: selectedBuilding.building.floors }, (_, fl) => (
              <button
                key={fl}
                onClick={() => setSelectedFloor(fl)}
                className={cx(
                  "rounded-lg px-2.5 py-1 text-xs font-medium",
                  selectedFloor === fl ? "bg-blue-600 text-white" : "bg-slate-900/5 text-slate-600 dark:bg-white/10 dark:text-neutral-300",
                )}
              >
                {floorLabel(fl)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {state.rooms
              .filter((r) => r.buildingId === selectedBuilding.building.id && (selectedFloor === "all" || r.floor === selectedFloor))
              .sort((a, z) => a.floor - z.floor || a.code.localeCompare(z.code, "de", { numeric: true }))
              .map((r) => (
                <button
                  key={r.id}
                  onClick={() => {
                    setSelection({ kind: "room", id: r.id });
                    setSelectedFloor(r.floor);
                  }}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-900/10 px-2.5 py-1 text-xs font-medium hover:bg-slate-900/5 dark:border-white/10 dark:hover:bg-white/10"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: STATUS_META[r.status].top }}
                  />
                  {r.code}
                </button>
              ))}
          </div>
        </Card>
      ) : selectedCourtyard ? (
        <Card className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Trees className="h-5 w-5 text-green-600" />
                <h3 className="text-base font-semibold">{selectedCourtyard.name}</h3>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">{selectedCourtyard.subtitle}</p>
            </div>
            <Button variant="ghost" className="px-2.5 py-1 text-xs" onClick={() => void openUrl(IS_IOS ? maps.apple : maps.google)}>
              <MapPin className="h-3.5 w-3.5" /> Karte
            </Button>
          </div>
          <p className="text-sm text-slate-600 dark:text-neutral-300">{selectedCourtyard.description}</p>
          <div className="flex flex-wrap gap-1.5">
            {selectedCourtyard.amenities.map((a) => (
              <Badge key={a} tone="green">
                {a}
              </Badge>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
            <span>Angrenzend:</span>
            {selectedCourtyard.neighbors.map((nid) => {
              const b = state.buildings.find((x) => x.building.id === nid)?.building;
              if (!b) return null;
              return (
                <button
                  key={nid}
                  onClick={() => setSelection({ kind: "building", id: nid })}
                  className="rounded-lg bg-slate-900/5 px-2 py-1 font-medium text-slate-700 hover:bg-slate-900/10 dark:bg-white/10 dark:text-neutral-200"
                >
                  {b.name}
                </button>
              );
            })}
          </div>
        </Card>
      ) : (
        <Card className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
          <div>
            <div className="font-medium">
              {state.layout.name} · {formatMinutes(activeMinute)}
            </div>
            <div className="text-xs text-slate-500">
              {cacheTs
                ? `${totalFreeNow} freie Räume · ${totalOccupiedNow} belegte Räume. Tippe auf ein Haus, einen Raum oder einen Hof.`
                : "Tippe auf „VVZ laden“, um die Raumbelegung aller Häuser zu sehen, oder klicke direkt auf Gebäude und Höfe."}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {state.buildings.map((s) => (
              <button
                key={s.building.id}
                onClick={() => setSelection({ kind: "building", id: s.building.id })}
                className="rounded-lg bg-slate-900/5 px-2.5 py-1 text-xs font-medium hover:bg-slate-900/10 dark:bg-white/10 dark:hover:bg-white/15"
              >
                {s.building.house}
              </button>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
