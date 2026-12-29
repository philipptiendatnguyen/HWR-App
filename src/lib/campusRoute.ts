// Real campus geometry and walking routes on it. Metres, x = east, z = south.
// Footprints, paths, trees: © OpenStreetMap contributors (ODbL); Schöneberg houses: ALKIS, Geoportal Berlin (dl-de/zero-2-0).
// House letters/numbers, wheelchair entrances and stop walking times: HWR site plans; courtyards of Schöneberg: landscape plan.

import type { CampusId } from "../core/campus";
import lichtenberg from "./campusGeo.json";
import schoeneberg from "./campusGeoCS.json";

export type XZ = [number, number];
/** p = footprint, l = storeys, b = open ground floor (bridge, porch) with columns c, r = roof only, t = hipped roof above l storeys (ridge outline). */
export interface GeoPart {
  p: XZ[];
  l: number;
  b?: number;
  c?: XZ[];
  r?: number;
  t?: XZ[];
}
interface Geo {
  hwr: Record<string, GeoPart[]>;
  ctx: GeoPart[];
  /** [0 street · 1 service road · 2 path · 3 platform, width, x/z list] */
  streets: Array<[number, number, number[]]>;
  /** g = green, p = parking, w = water, k = paved courtyard */
  areas: Array<["g" | "p" | "w" | "k", number[]]>;
  trees: number[];
  nodes: number[];
  /** [from, to, metres, 0 normal · 1 steps · 2 passage through a house, bends] */
  edges: Array<[number, number, number, number, number[]?]>;
  /** [house, node, 1 step-free · 0 steps · null unknown, label] */
  ent: Array<[string, number, 0 | 1 | null, string]>;
  /** [id, name, node, minutes on the HWR plan, lines] */
  stops: Array<[string, string, number, number | null, string]>;
  /** [x, z, capacity] */
  bikes: Array<[number, number, number]>;
  /** Rows of car spaces: [x1, z1, x2, z2, spaces, depth] */
  cars?: Array<[number, number, number, number, number, number]>;
}

/** Pairs from a flat x/z list. */
export const pairs = (a: number[]): XZ[] => Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2], a[i * 2 + 1]]);

/** 80 m/min reproduces the walking times printed on the HWR plan (7, 12 and 14 min). */
const M_PER_MIN = 80;

export interface Place {
  /** "h:6B" or "s:u5" */
  id: string;
  label: string;
  nodes: Array<{ node: number; access: 0 | 1 | null; name: string }>;
}

function site(data: unknown, walks: Array<[string, string]>) {
  const geo = data as Geo;
  const nodes = pairs(geo.nodes);
  const adj: Array<Array<{ to: number; edge: number }>> = nodes.map(() => []);
  geo.edges.forEach((e, i) => {
    adj[e[0]].push({ to: e[1], edge: i });
    adj[e[1]].push({ to: e[0], edge: i });
  });
  const places: Place[] = [
    ...geo.stops.map((s): Place => ({ id: `s:${s[0]}`, label: s[1], nodes: [{ node: s[2], access: 1, name: s[1] }] })),
    ...Object.keys(geo.hwr)
      .sort((a, b) => a.localeCompare(b, "de", { numeric: true }))
      .map((h): Place => ({ id: `h:${h}`, label: `Haus ${h}`, nodes: geo.ent.filter((e) => e[0] === h).map((e) => ({ node: e[1], access: e[2], name: e[3] })) })),
  ];
  return { geo, nodes, adj, places, walks };
}

/** Geometry, places and the dotted main walkways of the HWR plans. */
export const SITES: Record<CampusId, ReturnType<typeof site>> = {
  lichtenberg: site(lichtenberg, [["s:af60", "h:3"], ["h:3", "h:5"], ["h:3", "h:6A"], ["h:5", "h:6C"], ["h:6C", "h:6B"], ["h:6B", "h:1"], ["h:1", "h:14"], ["h:14", "s:gensinger"]]),
  schoeneberg: site(schoeneberg, [["s:bayer", "h:A"], ["s:bayer", "h:B"], ["s:rathaus", "h:A"], ["s:berliner", "h:E"]]),
};

export interface CampusRoute {
  points: XZ[];
  meters: number;
  minutes: number;
  /** Entrance names used at start and destination. */
  from: string;
  to: string;
  /** Steps on the way (only without the step-free filter). */
  steps: boolean;
  passage: boolean;
  /** Houses without a confirmed step-free entrance (step-free filter on). */
  unconfirmed: string[];
}

/** Shortest walk between two places; `stepFree` avoids steps, house passages and entrances with stairs. */
export function campusRoute(fromId: string, toId: string, stepFree = false, campus: CampusId = "lichtenberg"): CampusRoute | null {
  const { geo: GEO, nodes: NODES, adj: ADJ, places: PLACES } = SITES[campus];
  const a = PLACES.find((p) => p.id === fromId);
  const b = PLACES.find((p) => p.id === toId);
  if (!a || !b || a === b) return null;
  const unconfirmed: string[] = [];
  const usable = (p: Place) => {
    if (!stepFree) return p.nodes;
    const ok = p.nodes.filter((n) => n.access === 1);
    if (!ok.length) unconfirmed.push(p.label);
    return ok.length ? ok : p.nodes.filter((n) => n.access !== 0);
  };
  const src = usable(a);
  const dst = usable(b);
  const dist = NODES.map(() => Infinity);
  const prev: Array<{ node: number; edge: number } | null> = NODES.map(() => null);
  for (const s of src) dist[s.node] = 0;
  const open = new Set(src.map((s) => s.node));
  while (open.size) {
    let cur = -1;
    for (const n of open) if (cur < 0 || dist[n] < dist[cur]) cur = n;
    open.delete(cur);
    for (const { to, edge } of ADJ[cur]) {
      const [, , m, kind] = GEO.edges[edge];
      if (stepFree && kind) continue;
      if (dist[cur] + m < dist[to]) {
        dist[to] = dist[cur] + m;
        prev[to] = { node: cur, edge };
        open.add(to);
      }
    }
  }
  const end = [...dst].sort((x, y) => dist[x.node] - dist[y.node])[0];
  if (!end || !Number.isFinite(dist[end.node])) return null;
  const points: XZ[] = [NODES[end.node]];
  let node = end.node;
  let steps = false;
  let passage = false;
  while (prev[node]) {
    const p = prev[node]!;
    const e = GEO.edges[p.edge];
    steps ||= e[3] === 1;
    passage ||= e[3] === 2;
    const mid = pairs(e[4] ?? []);
    points.push(...(e[1] === node ? mid.reverse() : mid), NODES[p.node]);
    node = p.node;
  }
  const meters = Math.round(dist[end.node]);
  return {
    points: points.reverse(),
    meters,
    minutes: Math.max(1, Math.round(meters / M_PER_MIN)),
    from: src.find((s) => s.node === node)!.name,
    to: end.name,
    steps,
    passage,
    unconfirmed,
  };
}
