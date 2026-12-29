// WebGL campus model (three.js, own lazy chunk). Units: metres, x = east, z = south, y = up.
// Renders on demand; a running route or radar pin keeps the loop alive while the map is visible.

import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, ExtrudeGeometry, Fog, GridHelper, Group,
  HemisphereLight, IcosahedronGeometry, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial,
  PCFShadowMap, PerspectiveCamera, PlaneGeometry, Quaternion, Raycaster, RingGeometry, Scene, Shape, ShapeGeometry, SphereGeometry, Vector2, Vector3,
  WebGLRenderer, type Material, type Object3D,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { CampusId } from "../core/campus";
import { turn, type CampusState3D, type RoomStatus } from "./campus3d";
import { campusRoute, pairs, SITES, type CampusRoute, type XZ } from "./campusRoute";

export type PickKind = "room" | "building" | "courtyard";
/** Switchable map layers: bike racks, step-free entrances, car parks. */
export type Layer = "bike" | "access" | "car";
export interface SceneView {
  state: CampusState3D;
  floor: number | "all";
  selected: { kind: PickKind; id: string } | null;
  radar: boolean;
  /** House of the next own lecture, with the label of its pin. */
  next: { buildingId: string; label: string } | null;
  route: CampusRoute | null;
  layers: Record<Layer, boolean>;
}
export interface SceneOptions {
  theme: "light" | "dark" | "oled";
  accent: string;
  reducedMotion: boolean;
  onPick: (hit: { kind: PickKind; id: string } | null) => void;
  onHover: (hit: { x: number; y: number; kind: PickKind; id: string } | null) => void;
  /** Bearing in radians for the compass needle. */
  onYaw: (yaw: number) => void;
}
export interface CampusScene {
  update: (v: SceneView) => void;
  zoom: (factor: number) => void;
  /** North up, whole campus. */
  reset: () => void;
  dispose: () => void;
}

const FLOOR = 3.5;
const ROOF = 4.4;
const FOV = 35;
const STATUS_COLOR: Record<RoomStatus, string> = { free: "#22c55e", soon: "#f59e0b", occupied: "#ef4444", mine: "#3b82f6", facility: "#94a3b8", unknown: "#94a3b8" };
const THEMES = {
  light: { bg: "#e8edf5", ground: "#ecebe6", green: "#c5dfb4", road: "#ffffff", service: "#dedbd2", path: "#ead9b8", platform: "#c9ced8", parking: "#cfd4dd", water: "#9ccbe8", ctx: "#aeb5c1", grid: "#d9d8d2", crown: ["#5fa35a", "#77b56c"], trunk: "#7c5a3c", line: "#ffffff", hemi: 2.1, sun: 2.3 },
  dark: { bg: "#0d1320", ground: "#182030", green: "#1c3a2c", road: "#33405a", service: "#273248", path: "#4a4638", platform: "#3b465c", parking: "#253046", water: "#1f4a68", ctx: "#4a5468", grid: "#202a3d", crown: ["#2f6b45", "#3a7d50"], trunk: "#4b3a2c", line: "#ffffff", hemi: 1.5, sun: 1.5 },
  oled: { bg: "#000000", ground: "#07090d", green: "#0f2618", road: "#1f2735", service: "#161c27", path: "#2e2b22", platform: "#2a3242", parking: "#141a25", water: "#12324a", ctx: "#343b4a", grid: "#11151d", crown: ["#245537", "#2d6541"], trunk: "#3a2d22", line: "#ffffff", hemi: 1.4, sun: 1.4 },
};

interface SiteView {
  /** Corners of the start view. */
  home: [XZ, XZ];
  /** Green areas missing in OpenStreetMap (fill) and evenly planted ones, with their number of trees. */
  greens: Array<{ p: XZ[]; n: number; fill: boolean }>;
  /** Names on the ground; the third entry marks green areas. */
  names: Array<[XZ, string, 1?]>;
  /** Where the stop pins stand (the stops themselves are off the map). */
  pins: Record<string, XZ>;
  parking: Array<[XZ, string]>;
  /** Heading of steps and bike racks, radians. */
  rot: number;
}
const VIEWS: Record<CampusId, SiteView> = {
  lichtenberg: {
    home: [[-112, -160], [272, 150]],
    greens: [
      { p: [[-90, -136], [-66, -104], [-54, -76], [-54, -16], [-64, 44], [-80, 88], [-93, 88], [-93, -60]], n: 26, fill: true },
      { p: [[-46, 113], [0, 99], [46, 91], [86, 77], [200, 55], [345, 31], [345, 196], [-58, 196], [-48, 130]], n: 230, fill: true },
      { p: [[-60, -168], [60, -178], [190, -186], [262, -190], [262, -166], [60, -150], [-50, -140]], n: 80, fill: false },
      { p: [[26, 26], [72, 26], [72, 66], [26, 78]], n: 12, fill: false },
      { p: [[262, -100], [330, -96], [340, -66], [325, 20], [318, 20], [318, -58], [262, -72]], n: 46, fill: true },
      { p: [[126, 0], [176, 0], [176, 30], [126, 30]], n: 10, fill: true },
    ],
    names: [
      [[70, -172], "Alt-Friedrichsfelde · Bus 108 · 194 · N5"],
      [[318, -120], "Gensinger Straße · Bus 192 · 194"],
      [[-128, 124], "Alfred-Kowalke-Straße"],
      [[130, 140], "Tierpark Berlin", 1],
      [[49, 58], "Grüner Hof", 1],
      [[-16, -190], "Neue Fuß-/Radbrücke (Planung)"],
    ],
    pins: { gensinger: [281, -120], af60: [-65, -176], tierpark: [-150, 132], u5: [-182, 160], sost: [-110, -226] },
    parking: [[[155, -132], ""], [[155, -111], ""]],
    rot: 0,
  },
  schoeneberg: {
    home: [[-186, -112], [212, 118]],
    greens: [
      { p: [[13, 330], [13, 297], [93, 247], [160, 223], [240, 190], [313, 163], [350, 110], [460, 107], [460, 243], [353, 257], [220, 330]], n: 170, fill: false },
      { p: [[-97, 117], [0, 210], [0, 290], [-97, 330]], n: 46, fill: false },
      { p: [[-400, 187], [-253, 330], [-400, 330]], n: 34, fill: false },
    ],
    names: [
      [[186, -84], "Badensche Straße"],
      [[9, 62], "Kufsteiner Straße"],
      [[110, 44], "Meraner Straße"],
      [[-108, -30], "Babelsberger Straße"],
      [[52, 31], "Ehrwalder Straße"],
      [[186, -18], "Am Mühlenberg"],
      [[302, -30], "Innsbrucker Straße"],
      [[-150, 101], "Waghäuseler Straße"],
      [[150, 226], "Rudolph-Wilde-Park", 1],
      [[-52, 190], "Volkspark Wilmersdorf", 1],
      [[-28, 34], "Kleingärten", 1],
    ],
    pins: { bayer: [126, -132], rathaus: [196, 34], berliner: [-172, -124], kufstein: [-20, -106] },
    parking: [[[74, -8], "13"], [[90, -8], "19"]],
    rot: -0.08,
  },
};

const ICON = (d: string) => `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const BIKE = ICON('<circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/>');
const WHEELCHAIR = ICON('<circle cx="16" cy="4" r="1"/><path d="m18 19 1-7-6 1"/><path d="m5 8 3-3 5.5 3-2.36 3.5"/><path d="M4.24 14.5a5 5 0 0 0 6.88 6"/><path d="M13.76 17.5a5 5 0 0 0-6.88-6"/>');

const shapeOf = (p: XZ[]) => new Shape(p.map(([x, z]) => new Vector2(x, -z)));
const flat = (p: XZ[], y: number) => new ShapeGeometry(shapeOf(p)).rotateX(-Math.PI / 2).translate(0, y, 0);
const block = (p: XZ[], y: number, h: number) => new ExtrudeGeometry(shapeOf(p), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y, 0);
const inside = ([x, z]: XZ, p: XZ[]) => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  return c;
};
const segDist = ([x, z]: XZ, a: XZ, b: XZ) => {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
};

/** Flat band of constant width along a line (streets, routes). */
function ribbon(pts: XZ[], width: number, y: number): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const dir = (a: XZ, b: XZ): XZ => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  pts.forEach((p, i) => {
    const d0 = dir(pts[Math.max(0, i - 1)], pts[Math.max(1, i)]);
    const d1 = dir(pts[Math.min(pts.length - 2, i)], pts[Math.min(pts.length - 1, i + 1)]);
    const n: XZ = [-(d0[1] + d1[1]), d0[0] + d1[0]];
    const l = Math.hypot(n[0], n[1]) || 1;
    const k = Math.min(1.6, 2 / l) / l;
    for (const s of [1, -1]) pos.push(p[0] + (n[0] * k * s * width) / 2, y, p[1] + (n[1] * k * s * width) / 2);
    if (i) idx.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2, i * 2 + 1, i * 2 - 1);
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(pos.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3));
  g.setIndex(idx);
  return g;
}

/** Hipped roof between the eaves `p` and the smaller outline `t`, which has the same number of corners. */
function hip(p: XZ[], t: XZ[], y: number, h: number): BufferGeometry {
  const pos = p.flatMap((a, i) => {
    const k = (i + 1) % p.length;
    const [b, c, d] = [p[k], t[k], t[i]];
    return [a[0], y, a[1], b[0], y, b[1], c[0], y + h, c[1], a[0], y, a[1], c[0], y + h, c[1], d[0], y + h, d[1]];
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  const top = flat(t, y + h).toNonIndexed();
  top.deleteAttribute("uv");
  top.deleteAttribute("normal");
  const out = mergeGeometries([g, top]);
  out.computeVertexNormals();
  return out;
}

/** Points every `step` metres with their heading. */
function along(pts: XZ[], step: number, offset = 0): Array<{ p: XZ; a: number }> {
  const out: Array<{ p: XZ; a: number }> = [];
  let rest = offset;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (; rest < l; rest += step) out.push({ p: [a[0] + ((b[0] - a[0]) * rest) / l, a[1] + ((b[1] - a[1]) * rest) / l], a: Math.atan2(b[0] - a[0], b[1] - a[1]) });
    rest -= l;
  }
  return out;
}

const UP = new Vector3(0, 1, 0);
const place = (m: Matrix4, x: number, y: number, z: number, angle = 0, sx = 1, sy = sx, sz = sx) => m.compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, angle), new Vector3(sx, sy, sz));

interface Label {
  el: HTMLElement;
  at: Vector3;
  prio: number;
  w: number;
  h: number;
  layer?: Layer;
}

export function createCampusScene(host: HTMLElement, campus: CampusId, o: SceneOptions): CampusScene {
  if (!document.createElement("canvas").getContext("webgl2")) throw new Error("WebGL 2 nicht verfügbar");
  const T = THEMES[o.theme];
  const { geo: GEO, adj, nodes, walks } = SITES[campus];
  const SITE = VIEWS[campus];
  const HOME = SITE.home;
  const mid: XZ = [(HOME[0][0] + HOME[1][0]) / 2, (HOME[0][1] + HOME[1][1]) / 2];
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: "low-power" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const canvas = renderer.domElement;
  canvas.className = "block h-full w-full touch-none cursor-grab outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset";
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "application");
  canvas.setAttribute("aria-label", "3D-Campuskarte. Pfeiltasten drehen und neigen, Plus und Minus zoomen, 0 richtet nach Norden aus.");
  const labelBox = document.createElement("div");
  labelBox.className = "pointer-events-none absolute inset-0 overflow-hidden";
  host.append(canvas, labelBox);

  const scene = new Scene();
  scene.background = new Color(T.bg);
  scene.fog = new Fog(T.bg, 900, 3200);
  const camera = new PerspectiveCamera(FOV, 1, 5, 6000);
  scene.add(new HemisphereLight("#ffffff", o.theme === "light" ? "#b9b6a8" : "#1b2233", T.hemi));
  const sun = new DirectionalLight("#fffaf3", T.sun);
  sun.position.set(mid[0] - 260, 300, mid[1] + 195);
  sun.target.position.set(mid[0], 0, mid[1]);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -330, right: 330, top: 300, bottom: -300, near: 50, far: 900 });
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.6;
  scene.add(sun, sun.target);

  const lambert = (color: string, extra: object = {}) => new MeshLambertMaterial({ color, ...extra });
  const addFlat = (gs: BufferGeometry[], color: string) => {
    if (!gs.length) return;
    const m = new Mesh(mergeGeometries(gs), lambert(color));
    m.receiveShadow = true;
    scene.add(m);
    gs.forEach((g) => g.dispose());
  };

  // ---------------------------------------------------------------- terrain
  const ground = new Mesh(new PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), lambert(T.ground));
  ground.receiveShadow = true;
  scene.add(ground);
  const grid = new GridHelper(1200, 48, T.grid, T.grid);
  grid.position.y = 0.05;
  scene.add(grid);

  const labels: Label[] = [];
  const addLabel = (at: [number, number, number], prio: number, cls: string, html: string, onClick?: () => void): Label => {
    const el = document.createElement(onClick ? "button" : "div");
    el.className = `absolute top-0 left-0 whitespace-nowrap will-change-transform ${onClick ? "pointer-events-auto cursor-pointer" : ""} ${cls}`;
    el.innerHTML = html;
    if (onClick) el.addEventListener("click", onClick);
    labelBox.append(el);
    const l = { el, at: new Vector3(...at), prio, w: 0, h: 0 };
    labels.push(l);
    labels.sort((a, b) => a.prio - b.prio);
    return l;
  };
  const STREET = "text-[10px] font-semibold text-slate-600 dark:text-slate-300";
  const SIGN = (bg: string) => `flex h-4.5 min-w-4.5 items-center justify-center rounded px-0.5 text-[10px] font-bold text-white shadow ${bg}`;
  const PIN = "rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-slate-800 shadow dark:bg-neutral-900/95 dark:text-neutral-100";

  const treesAt: Array<{ p: XZ; s: number }> = [];
  addFlat(SITE.greens.filter((g) => g.fill).map((g) => flat(g.p, 0.1)).concat(GEO.areas.filter((a) => a[0] === "g").map((a) => flat(pairs(a[1]), 0.16))), T.green);
  addFlat(GEO.areas.filter((a) => a[0] === "w").map((a) => flat(pairs(a[1]), 0.24)), T.water);
  addFlat(GEO.areas.filter((a) => a[0] === "p").map((a) => flat(pairs(a[1]), 0.24)), T.parking);
  addFlat(GEO.areas.filter((a) => a[0] === "k").map((a) => flat(pairs(a[1]), 0.12)), T.service);
  ([[2, T.path, 0.32], [1, T.service, 0.4], [0, T.road, 0.48], [3, T.platform, 0.56]] as const).forEach(([kind, color, y]) => addFlat(GEO.streets.filter((s) => s[0] === kind).map((s) => ribbon(pairs(s[2]), s[1], y)), color));

  // Real trees plus evenly scattered ones in the green belts; never on roads or in houses.
  const solid = [...Object.values(GEO.hwr).flat(), ...GEO.ctx].map((b) => b.p);
  const paved = GEO.areas.filter((a) => a[0] !== "g").map((a) => pairs(a[1]));
  const lines = GEO.streets.map((s) => ({ p: pairs(s[2]), w: s[1] / 2 + 2.5 }));
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  pairs(GEO.trees).forEach((p) => treesAt.push({ p, s: 0.8 + rnd() * 0.5 }));
  for (const g of SITE.greens) {
    const xs = g.p.map((p) => p[0]);
    const zs = g.p.map((p) => p[1]);
    const [x0, z0, dx, dz] = [Math.min(...xs), Math.min(...zs), Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)];
    for (let tries = 0, n = 0; n < g.n && tries < g.n * 8; tries++) {
      const p: XZ = [x0 + rnd() * dx, z0 + rnd() * dz];
      if (!inside(p, g.p) || paved.some((a) => inside(p, a)) || solid.some((b) => inside(p, b) || b.some((c, i) => segDist(p, c, b[(i + 1) % b.length]) < 3.5))) continue;
      if (lines.some((l) => l.p.some((c, i) => i > 0 && segDist(p, l.p[i - 1], c) < l.w)) || treesAt.some((t) => Math.hypot(t.p[0] - p[0], t.p[1] - p[1]) < 5)) continue;
      treesAt.push({ p, s: 0.75 + rnd() * 0.75 });
      n++;
    }
  }

  // Surroundings: muted grey, no labels.
  const ctx = new Mesh(mergeGeometries(GEO.ctx.map((c) => block(c.p, 0, (c.r ? 1.4 : c.l) * FLOOR))), lambert(T.ctx, { transparent: true, opacity: 0.78 }));
  ctx.castShadow = ctx.receiveShadow = true;
  scene.add(ctx);

  const decor: BufferGeometry[] = [];
  if (campus === "lichtenberg") {
    // Planned foot/cycle bridge over Alt-Friedrichsfelde: deck, ramps, piers.
    decor.push(new BoxGeometry(4, 0.6, 84).translate(-16.4, 5.3, -162));
    for (const [z, k] of [[-109, 1], [-215, -1]] as const) decor.push(new BoxGeometry(4, 0.6, 22.6).rotateX(k * 0.24).translate(-16.4, 2.6, z));
    for (const z of [-200, -176, -148, -124]) decor.push(new BoxGeometry(1.2, 5, 1.2).translate(-16.4, 2.5, z));
  } else {
    // Portal of Haus A: steps under the open corner at Badensche Straße.
    for (const k of [0, 1, 2]) decor.push(new BoxGeometry(6.6 - k * 1.6, 0.35, 8.4 - k * 1.6).rotateY(SITE.rot).translate(133.3 + k * 0.6, 0.35 * k + 0.4, -74.6 + k * 0.6));
  }
  const dm = new Mesh(mergeGeometries(decor), lambert(T.platform));
  dm.castShadow = dm.receiveShadow = true;
  scene.add(dm);

  // Dotted main walkways as on the HWR plan.
  const seen = new Set<string>();
  const dashes = walks.flatMap(([a, b]) => {
    const pts = campusRoute(a, b, false, campus)?.points ?? [];
    return pts.slice(1).flatMap((q, i) => {
      const key = [pts[i].join(), q.join()].sort().join("|");
      if (seen.has(key)) return [];
      seen.add(key);
      return along([pts[i], q], 4.6, 1.2);
    });
  });
  const dash = new InstancedMesh(new BoxGeometry(1.1, 0.2, 2.4), new MeshBasicMaterial({ color: o.accent }), dashes.length);
  dashes.forEach((d, i) => dash.setMatrixAt(i, place(new Matrix4(), d.p[0], 0.75, d.p[1], d.a)));
  scene.add(dash);

  // Entrances: arrow towards the door (disc where several paths meet), wheelchair sign at step-free ones.
  const head = GEO.ent.map(([, n]): XZ | null => {
    if (adj[n].length !== 1) return null;
    const e = GEO.edges[adj[n][0].edge];
    const bends = pairs(e[4] ?? []);
    return (e[0] === n ? bends[0] : bends.at(-1)) ?? nodes[adj[n][0].to];
  });
  const arrow = new InstancedMesh(new CylinderGeometry(2, 2, 0.5, 3), new MeshBasicMaterial({ color: o.accent }), head.length);
  const disc = new InstancedMesh(new CylinderGeometry(1.5, 1.5, 0.5, 16), lambert("#ffffff"), head.length);
  GEO.ent.forEach(([house, n, access, name], i) => {
    const [x, z] = nodes[n];
    const a = head[i] ? Math.atan2(x - head[i]![0], z - head[i]![1]) : 0;
    const back = head[i] ? 2.4 : 0;
    const [px, pz] = [x - Math.sin(a) * back, z - Math.cos(a) * back];
    arrow.setMatrixAt(i, place(new Matrix4(), px, 0.95, pz, a, head[i] ? 1 : 0));
    disc.setMatrixAt(i, place(new Matrix4(), px, 0.7, pz, 0, head[i] ? 0 : 1));
    if (access === 1) addLabel([px, 3, pz], 14 + i, SIGN("bg-blue-600"), `${WHEELCHAIR}<span class="sr-only">Haus ${house}: stufenloser Eingang ${name}</span>`).layer = "access";
  });
  scene.add(arrow, disc);

  // Bike racks and car parks.
  const layerGroups = { bike: new Group(), car: new Group() };
  const racks = GEO.bikes.flatMap(([x, z, cap]) => {
    const n = Math.min(14, Math.ceil(cap / 2));
    return Array.from({ length: n }, (_, i) => turn({ x, z, rot: (-SITE.rot * 180) / Math.PI }, (i - (n - 1) / 2) * 0.9, 0));
  });
  const rack = new InstancedMesh(new BoxGeometry(0.16, 1, 1.7), lambert("#0ea5e9"), racks.length);
  racks.forEach(([x, z], i) => rack.setMatrixAt(i, place(new Matrix4(), x, 0.8, z, SITE.rot)));
  layerGroups.bike.add(rack);
  for (const [x, z, cap] of GEO.bikes) addLabel([x, 2.6, z], 40 - Math.min(20, cap / 5), `${SIGN("bg-sky-700")} gap-0.5`, `${BIKE}${cap}<span class="sr-only"> Fahrradplätze</span>`).layer = "bike";
  const lots: BufferGeometry[] = GEO.areas.filter((a) => a[0] === "p" && SITE.parking.some(([at]) => inside(at, pairs(a[1])))).map((a) => flat(pairs(a[1]), 0.62));
  const marks: BufferGeometry[] = [];
  for (const [x1, z1, x2, z2, n, deep] of GEO.cars ?? []) {
    lots.push(ribbon([[x1, z1], [x2, z2]], deep, 0.62));
    const a = Math.atan2(x2 - x1, z2 - z1);
    for (let i = 0; i <= n; i++) marks.push(new BoxGeometry(deep, 0.06, 0.16).rotateY(a).translate(x1 + ((x2 - x1) * i) / n, 0.66, z1 + ((z2 - z1) * i) / n));
  }
  if (lots.length) layerGroups.car.add(new Mesh(mergeGeometries(lots.map((g) => (g.deleteAttribute("uv"), g.toNonIndexed()))), new MeshBasicMaterial({ color: "#2563eb", transparent: true, opacity: 0.38, depthWrite: false })));
  if (marks.length) scene.add(new Mesh(mergeGeometries(marks), new MeshBasicMaterial({ color: "#ffffff" })));
  for (const [[x, z], n] of SITE.parking) addLabel([x, 1, z], 30, `${SIGN("bg-blue-800")} text-[11px]`, `P${n && ` ${n}`}<span class="sr-only"> Parkplatz</span>`).layer = "car";
  scene.add(layerGroups.bike, layerGroups.car);

  SITE.names.forEach(([[x, z], text, green], i) => addLabel([x, 1, z], 41 + i, green ? `${STREET} !text-green-800 dark:!text-green-300` : STREET, text));
  GEO.stops.forEach(([id, name, , min, lines2], i) =>
    addLabel([SITE.pins[id][0], 2, SITE.pins[id][1]], 6 + i, PIN, `${/^U/.test(name) ? '<b class="rounded-sm bg-blue-700 px-1 text-white">U</b>' : '<b class="text-green-700 dark:text-green-400">H</b>'} ${name}${min ? ` · ${min} min` : ""}<span class="sr-only"> (${lines2})</span>`),
  );

  // ---------------------------------------------------------------- houses, rooms, labels (dynamic)
  const dyn = new Group();
  const routeGroup = new Group();
  scene.add(dyn, routeGroup);
  let pickables: Object3D[] = [];
  let dynLabels: Label[] = [];
  let pulse: Mesh | null = null;
  let pinMesh: Mesh | null = null;
  let flow: { mesh: InstancedMesh; pts: XZ[]; line: Mesh; count: number; t0: number } | null = null;
  let view: SceneView | null = null;

  const clear = (g: Group) => {
    g.traverse((c) => {
      const m = c as Mesh;
      m.geometry?.dispose();
      for (const x of ([] as Material[]).concat(m.material ?? [])) x.dispose();
      if (c instanceof InstancedMesh) c.dispose();
    });
    g.clear();
  };
  const drop = (list: Label[]) => {
    for (const l of list) {
      l.el.remove();
      labels.splice(labels.indexOf(l), 1);
    }
  };

  function buildHouses(v: SceneView) {
    clear(dyn);
    drop(dynLabels);
    dynLabels = [];
    pickables = [];
    pulse = pinMesh = null;
    const { layout, buildings, rooms } = v.state;
    const cut = v.floor === "all" ? Infinity : v.floor;

    // Invisible pick areas for courtyards and the car park.
    for (const c of layout.courtyards) {
      const m = new Mesh(flat(rect(c), 0.7), new MeshBasicMaterial({ color: o.accent, transparent: true, opacity: v.selected?.id === c.id ? 0.18 : 0, depthWrite: false }));
      m.userData = { kind: "courtyard", id: c.id };
      dyn.add(m);
      pickables.push(m);
    }

    for (const s of buildings) {
      const b = s.building;
      const parts = GEO.hwr[b.house];
      const sel = v.selected?.id === b.id || (v.selected?.kind === "room" && v.selected.id.startsWith(`${b.id}:`));
      const color = new Color(v.radar ? (s.freeCount > 0 ? "#16a34a" : s.occupiedCount + s.soonCount + s.mineCount > 0 ? "#b45309" : T.ctx) : o.accent);
      if (b.tint && !v.radar) color.lerp(new Color(b.tint[0]), b.tint[1]);
      if (sel) color.lerp(new Color("#ffffff"), 0.28);
      const gs: BufferGeometry[] = [];
      const roofs: BufferGeometry[] = [];
      const seg: number[] = [];
      let top = 0;
      for (const p of parts) {
        if (p.t) {
          if (v.floor !== "all") continue;
          const y = p.l * FLOOR;
          roofs.push(hip(p.p, p.t, y, ROOF));
          p.t.forEach(([x, z], i) => {
            const [x2, z2] = p.t![(i + 1) % p.t!.length];
            seg.push(p.p[i][0], y, p.p[i][1], x, y + ROOF, z, x, y + ROOF, z, x2, y + ROOF, z2);
          });
          top = Math.max(top, y + ROOF);
          continue;
        }
        const y0 = p.b ? FLOOR : 0;
        const levels = Math.min(p.l, cut);
        const h = Math.max(0.4, levels * FLOOR - y0);
        if (p.b && levels * FLOOR <= y0) continue;
        gs.push(block(p.p, y0, h));
        top = Math.max(top, y0 + h);
        p.p.forEach(([x, z], i) => {
          const [x2, z2] = p.p[(i + 1) % p.p.length];
          for (let y = y0 + h; y > y0 + 0.5; y -= b.brick ? FLOOR / 3 : FLOOR) seg.push(x, y, z, x2, y, z2);
          seg.push(x, y0, z, x, y0 + h, z);
        });
        if (p.b) for (const [x, z] of p.c ?? [0.3, 0.7].map((t): XZ => [(p.p[0][0] + p.p[2][0]) / 2, p.p[0][1] + (p.p[2][1] - p.p[0][1]) * t])) gs.push(new BoxGeometry(0.8, y0, 0.8).translate(x, y0 / 2, z));
      }
      const mesh = new Mesh(mergeGeometries(gs.map((g) => (g.index ? g.toNonIndexed() : g))), new MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData = { kind: "building", id: b.id };
      const lg = new BufferGeometry();
      lg.setAttribute("position", new BufferAttribute(new Float32Array(seg), 3));
      dyn.add(mesh, new LineSegments(lg, new LineBasicMaterial({ color: T.line, transparent: true, opacity: o.theme === "light" ? 0.42 : 0.26 })));
      pickables.push(mesh);
      if (roofs.length) {
        const roof = new Mesh(mergeGeometries(roofs), new MeshLambertMaterial({ color: color.clone().lerp(new Color(o.theme === "light" ? "#ffffff" : "#000000"), 0.16), side: DoubleSide }));
        roof.castShadow = roof.receiveShadow = true;
        roof.userData = mesh.userData;
        dyn.add(roof);
        pickables.push(roof);
      }

      const cx = b.x;
      const cz = b.z;
      const free = v.radar && v.state.hasOccupancyData ? `<span class="ml-1 font-semibold opacity-90">${s.freeCount} frei</span>` : "";
      const l = addLabel([cx, top + 5, cz], sel ? 0 : 5, `rounded-md px-1.5 py-0.5 text-[11px] leading-4 font-bold shadow ${sel ? "bg-blue-600 text-white" : "bg-white text-slate-900 dark:bg-neutral-800 dark:text-white"}`, `${b.house}${free}`, () => o.onPick({ kind: "building", id: b.id }));
      l.el.setAttribute("aria-label", b.name);
      dynLabels.push(l);

      if (v.radar && v.next?.buildingId === b.id) {
        pulse = new Mesh(new RingGeometry(5, 7, 40).rotateX(-Math.PI / 2).translate(0, 0, 0), new MeshBasicMaterial({ color: "#3b82f6", transparent: true, opacity: 0.8, depthTest: false }));
        pulse.position.set(cx, top + 1, cz);
        pinMesh = new Mesh(mergeGeometries([new SphereGeometry(4.2, 20, 14).translate(0, 15, 0), new ConeGeometry(3.4, 11, 20).rotateX(Math.PI).translate(0, 7, 0)]), lambert("#2563eb"));
        pinMesh.position.set(cx, top, cz);
        dyn.add(pulse, pinMesh);
        dynLabels.push(addLabel([cx, top + 24, cz], 1, "rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white shadow", v.next.label));
      }
    }

    // Rooms of the selected floor as coloured blocks on the open storey.
    if (v.floor !== "all") {
      const list = rooms.filter((r) => r.floor === v.floor);
      if (list.length) {
        const im = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), list.length);
        list.forEach((r, i) => {
          const sel = v.selected?.id === r.id;
          const y = Math.max(0.4, (v.floor as number) * FLOOR);
          im.setMatrixAt(i, place(new Matrix4(), r.x, y + (sel ? 2 : 1.4), r.z, (-r.rot * Math.PI) / 180, r.w, sel ? 4 : 2.8, r.d));
          im.setColorAt(i, new Color(STATUS_COLOR[r.status]).lerp(new Color("#ffffff"), sel ? 0.35 : 0));
          dynLabels.push(addLabel([r.x, y + 4.6, r.z], sel ? 0 : 10 + (r.status === "free" ? 0 : 2), `rounded px-1 text-[10px] font-semibold ${sel ? "bg-blue-600 text-white" : "bg-white/90 text-slate-900 dark:bg-neutral-900/90 dark:text-white"}`, "", undefined));
          dynLabels.at(-1)!.el.textContent = r.code;
        });
        im.castShadow = true;
        im.userData = { rooms: list.map((r) => r.id) };
        dyn.add(im);
        pickables.push(im);
      }
    }
    renderer.shadowMap.needsUpdate = true;
  }
  const rect = (c: { x: number; z: number; w: number; d: number; rot?: number }): XZ[] => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, k]) => turn(c, (i * c.w) / 2, (k * c.d) / 2));

  let routeLabels: Label[] = [];
  function buildRoute(r: CampusRoute | null) {
    clear(routeGroup);
    drop(routeLabels);
    routeLabels = [];
    flow = null;
    if (!r) return;
    const line = new Mesh(ribbon(r.points, 4, 1), new MeshBasicMaterial({ color: "#1d4ed8", transparent: true, opacity: 0.9, depthTest: false }));
    line.renderOrder = 5;
    const count = Math.max(1, Math.ceil(r.meters / 9));
    const mesh = new InstancedMesh(new BoxGeometry(1.5, 0.1, 3.4), new MeshBasicMaterial({ color: "#ffffff", depthTest: false, transparent: true }), count);
    mesh.renderOrder = 6;
    mesh.frustumCulled = false;
    routeGroup.add(line, mesh);
    flow = { mesh, pts: r.points, line, count, t0: performance.now() };
    const tag = "rounded-full bg-blue-700 px-2 py-0.5 text-[10px] font-bold text-white shadow";
    const [a, b] = [r.points[0], r.points.at(-1)!];
    routeLabels = [addLabel([a[0], 3, a[1]], 2, tag, "Start"), addLabel([b[0], 3, b[1]], 2, tag, `Ziel · ${r.minutes} min`)];
    // Routes from far stops: keep the campus in view, the line runs off towards the stop.
    const near = r.points.filter((p) => p[0] > HOME[0][0] - 60 && p[0] < HOME[1][0] + 80 && p[1] > HOME[0][1] - 80 && p[1] < HOME[1][1] + 40);
    fit(near.length > 1 ? near : r.points, 190, 90);
  }

  const crown = [0, 1].map((k) => treesAt.filter((_, i) => i % 2 === k));
  crown.forEach((list, k) => {
    const im = new InstancedMesh(new IcosahedronGeometry(3.1, 1), lambert(T.crown[k], { flatShading: true }), list.length);
    list.forEach((t, i) => im.setMatrixAt(i, place(new Matrix4(), t.p[0], 5.4 * t.s, t.p[1], i, t.s, t.s * 1.1, t.s)));
    im.castShadow = true;
    scene.add(im);
  });
  const trunk = new InstancedMesh(new CylinderGeometry(0.35, 0.5, 3.4, 6), lambert(T.trunk), treesAt.length);
  treesAt.forEach((t, i) => trunk.setMatrixAt(i, place(new Matrix4(), t.p[0], 1.7 * t.s, t.p[1], 0, t.s)));
  scene.add(trunk);

  // ---------------------------------------------------------------- camera
  const cam = { x: mid[0], z: mid[1], yaw: 0, pitch: 0.92, dist: 500 };
  const goal = { ...cam };
  function fit(pts: XZ[], minDist = 60, pad = 30) {
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs) + pad;
    const d = Math.max(...zs) - Math.min(...zs) + pad;
    const t = Math.tan((FOV * Math.PI) / 360);
    const c = Math.abs(Math.cos(goal.yaw));
    const s = Math.abs(Math.sin(goal.yaw));
    goal.x = (Math.max(...xs) + Math.min(...xs)) / 2;
    goal.z = (Math.max(...zs) + Math.min(...zs)) / 2;
    goal.dist = Math.min(2600, Math.max(minDist, (1.08 * (w * c + d * s)) / 2 / (t * camera.aspect), ((d * c + w * s) * Math.sin(goal.pitch)) / 2 / t + 40));
    kick();
  }
  const reset = () => {
    goal.yaw = Math.round(goal.yaw / (Math.PI * 2)) * Math.PI * 2;
    goal.pitch = 0.92;
    fit(HOME);
  };
  /** Moves a house picked from a list into view. */
  const reveal = (v: SceneView) => {
    const id = v.selected!.id.split(":")[0];
    const b = v.state.layout.buildings.find((x) => x.id === id) ?? v.state.layout.courtyards.find((x) => x.id === id);
    if (!b) return;
    v3.set(b.x, 0, b.z).project(camera);
    if (Math.abs(v3.x) < 0.7 && Math.abs(v3.y) < 0.7) return;
    goal.x = b.x;
    goal.z = b.z;
  };
  const zoom = (f: number) => {
    goal.dist = Math.max(70, Math.min(2600, goal.dist * f));
    kick();
  };

  // ---------------------------------------------------------------- loop
  let raf = 0;
  let visible = true;
  let last = 0;
  const kick = () => {
    if (!raf && visible) raf = requestAnimationFrame(tick);
  };
  const v3 = new Vector3();
  const m4 = new Matrix4();
  let W = 1;
  let H = 1;

  function layoutLabels() {
    const fresh = labels.filter((l) => !l.w);
    fresh.forEach((l) => (l.el.style.display = ""));
    fresh.forEach((l) => ([l.w, l.h] = [l.el.offsetWidth || 1, l.el.offsetHeight || 1]));
    // Bottom right belongs to the compass and zoom buttons.
    const taken: Array<[number, number, number, number]> = [[W - 54, H - 138, W, H]];
    for (const l of labels) {
      if (l.layer && view && !view.layers[l.layer]) {
        l.el.style.display = "none";
        continue;
      }
      v3.copy(l.at).project(camera);
      const ax = ((v3.x + 1) / 2) * W;
      // Wide labels slide inwards at the edge as long as their point is in view.
      const x = ax < 0 || ax > W ? -l.w : Math.max(4, Math.min(W - l.w - 4, ax - l.w / 2));
      const y = ((1 - v3.y) / 2) * H - l.h;
      const hit = v3.z > 1 || x < 2 || y < 2 || x + l.w > W - 2 || y + l.h > H - 2 || taken.some((t) => x < t[2] + 3 && x + l.w > t[0] - 3 && y < t[3] + 2 && y + l.h > t[1] - 2);
      l.el.style.display = hit ? "none" : "";
      if (hit) continue;
      taken.push([x, y, x + l.w, y + l.h]);
      l.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
    }
  }

  function tick(t: number) {
    raf = 0;
    const k = o.reducedMotion ? 1 : 1 - Math.exp(-Math.min(50, t - last || 16) / 90);
    last = t;
    let moving = false;
    for (const key of ["x", "z", "yaw", "pitch", "dist"] as const) {
      const d = goal[key] - cam[key];
      const eps = key === "dist" || key === "x" || key === "z" ? 0.05 : 0.0005;
      if (Math.abs(d) > eps) {
        cam[key] += d * k;
        moving = true;
      } else cam[key] = goal[key];
    }
    camera.position.set(cam.x + cam.dist * Math.sin(cam.yaw) * Math.cos(cam.pitch), cam.dist * Math.sin(cam.pitch), cam.z + cam.dist * Math.cos(cam.yaw) * Math.cos(cam.pitch));
    camera.lookAt(cam.x, 0, cam.z);
    camera.updateMatrixWorld();
    (scene.fog as Fog).near = cam.dist * 1.6;
    (scene.fog as Fog).far = cam.dist * 5 + 600;
    o.onYaw(cam.yaw);

    const animate = !o.reducedMotion && (!!flow || !!pulse);
    if (flow) {
      const drawn = o.reducedMotion ? 1 : Math.min(1, (t - flow.t0) / 1400);
      const idx = flow.line.geometry.index!;
      flow.line.geometry.setDrawRange(0, Math.max(6, Math.ceil((idx.count / 6) * drawn) * 6));
      const dots = along(flow.pts, 9, o.reducedMotion ? 0 : ((t - flow.t0) / 90) % 9);
      const n = Math.min(flow.count, Math.floor(dots.length * drawn));
      for (let i = 0; i < n; i++) flow.mesh.setMatrixAt(i, place(m4, dots[i].p[0], 1.2, dots[i].p[1], dots[i].a));
      flow.mesh.count = n;
      flow.mesh.instanceMatrix.needsUpdate = true;
    }
    if (pulse && pinMesh && !o.reducedMotion) {
      const f = (t % 1600) / 1600;
      pulse.scale.setScalar(0.8 + f * 2.2);
      (pulse.material as MeshBasicMaterial).opacity = 0.85 * (1 - f);
      pinMesh.position.y = pulse.position.y + Math.abs(Math.sin(t / 420)) * 2.5;
    }
    renderer.render(scene, camera);
    layoutLabels();
    if (moving || animate) kick();
  }

  // ---------------------------------------------------------------- input
  const ray = new Raycaster();
  function pick(e: PointerEvent): { kind: PickKind; id: string } | null {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
    const h = ray.intersectObjects(pickables, false)[0];
    if (!h) return null;
    if (h.object.userData.rooms) return { kind: "room", id: h.object.userData.rooms[h.instanceId!] };
    return h.object.userData as { kind: PickKind; id: string };
  }
  const pts = new Map<number, { x: number; y: number }>();
  let moved = 0;
  /** The wheel zooms only after a click into the map, so scrolling the page past it keeps working. */
  let engaged = false;
  const pan = (dx: number, dy: number) => {
    const s = (2 * cam.dist * Math.tan((FOV * Math.PI) / 360)) / H;
    const [c, n] = [Math.cos(cam.yaw), Math.sin(cam.yaw)];
    const [ux, uz] = [-dx * s, (-dy * s) / Math.sin(cam.pitch)];
    goal.x = Math.max(-1100, Math.min(600, goal.x + ux * c + uz * n));
    goal.z = Math.max(-800, Math.min(600, goal.z - ux * n + uz * c));
  };
  const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opt?: AddEventListenerOptions) => canvas.addEventListener(type, fn, opt);
  on("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) moved = 0;
    engaged = true;
    o.onHover(null);
  });
  on("pointermove", (e) => {
    const p = pts.get(e.pointerId);
    if (!p) {
      if (e.pointerType !== "mouse") return;
      const h = pick(e);
      const r = canvas.getBoundingClientRect();
      canvas.style.cursor = h ? "pointer" : "";
      o.onHover(h && { ...h, x: e.clientX - r.left, y: e.clientY - r.top });
      return;
    }
    const [dx, dy] = [e.clientX - p.x, e.clientY - p.y];
    moved += Math.abs(dx) + Math.abs(dy);
    if (pts.size === 1) {
      if (e.buttons & 2 || e.shiftKey) pan(dx, dy);
      else {
        goal.yaw -= dx * 0.006;
        goal.pitch = Math.max(0.28, Math.min(1.5, goal.pitch + dy * 0.005));
      }
    } else {
      const other = [...pts.entries()].find(([id]) => id !== e.pointerId)![1];
      const before = Math.hypot(p.x - other.x, p.y - other.y) || 1;
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y) || 1;
      goal.dist = Math.max(70, Math.min(2600, (goal.dist * before) / after));
      pan(dx / 2, dy / 2);
    }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    kick();
  });
  const up = (e: PointerEvent) => {
    if (pts.delete(e.pointerId) && e.type === "pointerup" && !pts.size && moved < 8 && e.button === 0) o.onPick(pick(e));
  };
  on("pointerup", up);
  on("pointercancel", up);
  on("pointerleave", (e) => {
    if (!pts.size) engaged = false;
    if (e.pointerType === "mouse") o.onHover(null);
  });
  on("contextmenu", (e) => e.preventDefault());
  on(
    "wheel",
    (e) => {
      if (!engaged && !e.ctrlKey) return;
      e.preventDefault();
      zoom(Math.exp(Math.max(-120, Math.min(120, e.deltaY)) * 0.0016));
    },
    { passive: false },
  );
  on("keydown", (e) => {
    const step: Record<string, () => void> = {
      ArrowLeft: () => (goal.yaw += 0.2),
      ArrowRight: () => (goal.yaw -= 0.2),
      ArrowUp: () => (goal.pitch = Math.min(1.5, goal.pitch + 0.1)),
      ArrowDown: () => (goal.pitch = Math.max(0.28, goal.pitch - 0.1)),
      "+": () => zoom(0.8),
      "-": () => zoom(1.25),
      "0": reset,
    };
    if (!step[e.key]) return;
    e.preventDefault();
    step[e.key]();
    kick();
  });
  on("webglcontextrestored" as keyof HTMLElementEventMap, () => {
    renderer.shadowMap.needsUpdate = true;
    kick();
  });

  // ---------------------------------------------------------------- size and lifetime
  let first = true;
  const size = () => {
    W = Math.max(1, host.clientWidth);
    H = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    if (first) {
      reset();
      Object.assign(cam, goal);
      first = false;
    }
    kick();
  };
  const ro = new ResizeObserver(size);
  ro.observe(host);
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    kick();
  });
  io.observe(host);
  size();

  return {
    update(v) {
      const old = view;
      view = v;
      if (!old || old.state !== v.state || old.floor !== v.floor || old.selected !== v.selected || old.radar !== v.radar || old.next !== v.next) buildHouses(v);
      for (const k of ["bike", "car"] as const) layerGroups[k].visible = v.layers[k];
      if (old?.route !== v.route && (v.route || old?.route)) {
        buildRoute(v.route);
        if (!v.route) reset();
      }
      if (old && v.selected && old.selected !== v.selected) reveal(v);
      kick();
    },
    zoom,
    reset,
    dispose() {
      cancelAnimationFrame(raf);
      raf = -1;
      ro.disconnect();
      io.disconnect();
      const all = new Group();
      all.add(...scene.children);
      clear(all);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      labelBox.remove();
    },
  };
}
