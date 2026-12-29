/** BVG/VBB live departures (free API v6.vbb.transport.rest, CORS enabled) and transit-aware alarms. */
const API = "https://v6.vbb.transport.rest";

export interface Stop {
  id: string;
  name: string;
}
export const CAMPUS_STOPS: Stop[] = [
  { id: "900160004", name: "S+U Lichtenberg" },
  { id: "900161512", name: "U Friedrichsfelde" },
  { id: "900055102", name: "U Bayerischer Platz" },
];

export interface BvgConfig {
  /** Stops shown on the dashboard. */
  stops: Stop[];
  /** Stop where the way to the lecture starts (for the dynamic alarm). */
  home: Stop | null;
  /** Only these lines count for the alarm (empty = all). */
  lines: string[];
  /** Minutes from departure at `home` to the lecture room. */
  travelMin: number;
  /** Move the alarm forward when the connection is delayed/cancelled. */
  dynamic: boolean;
}
export const BVG_DEFAULT: BvgConfig = { stops: CAMPUS_STOPS.slice(0, 2), home: null, lines: [], travelMin: 40, dynamic: false };

export function parseBvg(raw: string | null | undefined): BvgConfig {
  try {
    return { ...BVG_DEFAULT, ...(raw ? (JSON.parse(raw) as Partial<BvgConfig>) : {}) };
  } catch {
    return BVG_DEFAULT;
  }
}

export interface Departure {
  line: string;
  product: string;
  direction: string;
  plannedTs: number;
  /** Real-time departure (null if cancelled or unknown). */
  ts: number | null;
  delayMin: number;
  cancelled: boolean;
  platform: string | null;
}

async function get<T>(path: string, params: Record<string, string | number>): Promise<T> {
  const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${API}${path}?${q}`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`BVG-Abfrage fehlgeschlagen (${res.status})`);
  return (await res.json()) as T;
}

const secs = (iso: string | null | undefined) => (iso ? Math.floor(Date.parse(iso) / 1000) : null);

export async function departures(stopId: string, opts: { duration?: number; whenTs?: number; results?: number } = {}): Promise<Departure[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data = await get<any>(`/stops/${encodeURIComponent(stopId)}/departures`, {
    duration: opts.duration ?? 30,
    results: opts.results ?? 12,
    ...(opts.whenTs ? { when: new Date(opts.whenTs * 1000).toISOString() } : {}),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list: any[] = Array.isArray(data) ? data : (data?.departures ?? []);
  return list
    .map((d) => {
      const plannedTs = secs(d.plannedWhen) ?? secs(d.when) ?? 0;
      return {
        line: String(d.line?.name ?? "?"),
        product: String(d.line?.product ?? ""),
        direction: String(d.direction ?? ""),
        plannedTs,
        ts: secs(d.when),
        delayMin: Math.round((Number(d.delay) || 0) / 60),
        cancelled: !!d.cancelled,
        platform: d.platform ?? null,
      };
    })
    .filter((d) => d.plannedTs > 0)
    .sort((a, b) => (a.ts ?? a.plannedTs) - (b.ts ?? b.plannedTs));
}

export async function searchStops(query: string): Promise<Stop[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const list = await get<any[]>("/locations", { query, results: 8, poi: "false", addresses: "false" });
  return list.filter((s) => s.type === "stop" || s.type === "station").map((s) => ({ id: String(s.id), name: String(s.name).replace(/\s*\(Berlin\)$/, "") }));
}

/**
 * How many minutes earlier the alarm should ring: the connection that reaches the lecture in time
 * (departure ≤ start − travel) is delayed or cancelled → take the earlier one / add the delay.
 */
export function transitShift(deps: Departure[], cfg: BvgConfig, lectureStart: number): { min: number; note: string } | null {
  const latest = lectureStart - cfg.travelMin * 60;
  const relevant = deps.filter((d) => !cfg.lines.length || cfg.lines.includes(d.line)).sort((a, b) => a.plannedTs - b.plannedTs);
  const planned = [...relevant].reverse().find((d) => d.plannedTs <= latest);
  if (!planned) return null;
  if (planned.cancelled) {
    const earlier = [...relevant].reverse().find((d) => d.plannedTs < planned.plannedTs && !d.cancelled);
    const min = Math.min(30, Math.ceil((latest - (earlier ? (earlier.ts ?? earlier.plannedTs) : latest - 600)) / 60));
    return { min: Math.max(5, min), note: `${planned.line} ${fmtHm(planned.plannedTs)} fällt aus` };
  }
  if (planned.delayMin >= 3) return { min: Math.min(30, planned.delayMin), note: `${planned.line} +${planned.delayMin} min` };
  return null;
}

const fmtHm = (ts: number) => new Date(ts * 1000).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });

export interface TripLeg {
  /** null = on foot */
  line: string | null;
  from: string;
  to: string;
  departTs: number;
  arriveTs: number;
  delayMin: number;
  /** Walking distance. */
  meters: number;
}
export interface Trip {
  departTs: number;
  arriveTs: number;
  legs: TripLeg[];
}

/** VBB journeys → trips; cancelled ones and those with a missed connection are dropped. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function parseTrips(data: any): Trip[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const place = (p: any) => String(p?.name ?? p?.address ?? "").replace(/\s*\(Berlin\)$/, "");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data?.journeys ?? []) as Array<{ legs?: any[] }>)
    .filter((j) => j.legs?.length && j.legs.every((l) => !l.cancelled && l.reachable !== false))
    .map((j) => {
      const legs = j.legs!.map((l): TripLeg => ({
        line: l.walking ? null : String(l.line?.name ?? "?"),
        from: place(l.origin),
        to: place(l.destination),
        departTs: secs(l.departure) ?? secs(l.plannedDeparture) ?? 0,
        arriveTs: secs(l.arrival) ?? secs(l.plannedArrival) ?? 0,
        delayMin: Math.round((Number(l.departureDelay) || 0) / 60),
        meters: Number(l.distance) || 0,
      }));
      return { departTs: legs[0].departTs, arriveTs: legs.at(-1)!.arriveTs, legs };
    })
    .filter((t) => t.departTs > 0 && t.arriveTs > t.departTs);
}

export interface TripPlace {
  name: string;
  at: [number, number];
}

/** Door-to-door connections (VBB journeys) including the walks at both ends. */
export async function trips(from: TripPlace, to: TripPlace, when: { departure: number } | { arrival: number }): Promise<Trip[]> {
  const [mode, ts] = Object.entries(when)[0] as [string, number];
  const point = (k: string, p: TripPlace) => ({ [`${k}.latitude`]: p.at[0], [`${k}.longitude`]: p.at[1], [`${k}.address`]: p.name });
  return parseTrips(await get("/journeys", { ...point("from", from), ...point("to", to), [mode]: new Date(ts * 1000).toISOString(), results: 4, stopovers: "false", remarks: "false", language: "de" }));
}
