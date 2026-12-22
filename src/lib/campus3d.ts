import { roomInfo, type CampusId } from "../core/campus";
import { hm } from "../core/lectureEdits";
import type { RoomSlot } from "../core/samWatch";
import type { LectureView } from "../core/types";
import { berlinDateKey, weekdayOfKey } from "../core/util";

export type RoomStatus = "mine" | "occupied" | "soon" | "free" | "facility" | "unknown";

export interface RoomBooking {
  from: number;
  to: number;
  title?: string;
  lecturer?: string;
  isMine: boolean;
}

export interface Room3D {
  id: string;
  code: string;
  buildingId: string;
  floor: number;
  x: number;
  z: number;
  w: number;
  d: number;
  status: RoomStatus;
  freeMin: number | null;
  activeBooking: RoomBooking | null;
  nextBooking: RoomBooking | null;
  bookings: RoomBooking[];
  isPrinter: boolean;
  isFacility: boolean;
  note?: string;
}

export interface BuildingDef {
  id: string;
  house: string;
  name: string;
  subtitle: string;
  x: number;
  z: number;
  w: number;
  d: number;
  floors: number;
  printers: string[];
  facilityOnly?: boolean;
  seedRooms: Array<{ code: string; floor: number; isPrinter?: boolean; isFacility?: boolean; note?: string }>;
}

export interface CourtyardDef {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  x: number;
  z: number;
  w: number;
  d: number;
  kind: "plaza" | "garden" | "parking";
  amenities: string[];
  neighbors: string[];
  trees: Array<[number, number]>;
}

export interface CampusLayout3D {
  id: CampusId;
  name: string;
  streetLabel: string;
  /** Metres per layout unit. */
  unit: number;
  buildings: BuildingDef[];
  courtyards: CourtyardDef[];
}

export interface BuildingSummary {
  building: BuildingDef;
  totalRooms: number;
  freeCount: number;
  soonCount: number;
  occupiedCount: number;
  mineCount: number;
}

export interface CampusState3D {
  layout: CampusLayout3D;
  rooms: Room3D[];
  buildings: BuildingSummary[];
  maxFloors: number;
  hasOccupancyData: boolean;
}

export const CAMPUS_LAYOUTS: Record<CampusId, CampusLayout3D> = {
  // Room area per house in metres inside the real footprint (campusGeo.json); functions: HWR campus plan.
  lichtenberg: {
    id: "lichtenberg",
    name: "Campus Lichtenberg",
    streetLabel: "Alt-Friedrichsfelde 60",
    unit: 1,
    buildings: [
      {
        id: "cl-h1",
        house: "1",
        name: "Haus 1",
        subtitle: "Audimax, Cafeteria, Seminar- und Fachbereichsbüros",
        x: 48,
        z: -82,
        w: 148,
        d: 11,
        floors: 7,
        printers: [],
        seedRooms: [{ code: "Cafeteria", floor: 0, isFacility: true, note: "Mensa-Backshop im Nordanbau" }],
      },
      { id: "cl-h3", house: "3", name: "Haus 3", subtitle: "Lern- und Seminarräume", x: -29, z: -14, w: 11, d: 28, floors: 7, printers: [], seedRooms: [] },
      {
        id: "cl-h5",
        house: "5",
        name: "Haus 5",
        subtitle: "Verwaltungsbüros & FollowMe",
        x: -63.1,
        z: 108.2,
        w: 23,
        d: 21,
        floors: 5,
        printers: ["Raum 5.4005"],
        seedRooms: [{ code: "5.4005", floor: 4, isPrinter: true, isFacility: true, note: "FollowMe-Drucker" }],
      },
      {
        id: "cl-h6a",
        house: "6A",
        name: "Haus 6A",
        subtitle: "Seminar- und Fachbereichsbüros, IT-Technik",
        x: 40.3,
        z: -26.6,
        w: 74,
        d: 13,
        floors: 5,
        printers: ["Raum 6A.409"],
        seedRooms: [{ code: "6A.409", floor: 4, isPrinter: true, isFacility: true, note: "FollowMe-Drucker" }],
      },
      { id: "cl-h6b", house: "6B", name: "Haus 6B", subtitle: "PC-Pools & technische Labore", x: 40.4, z: 11.5, w: 74, d: 13, floors: 5, printers: [], seedRooms: [] },
      {
        id: "cl-h6c",
        house: "6C",
        name: "Haus 6C · Bibliothek",
        subtitle: "Hochschulbibliothek",
        x: 12.1,
        z: 61.4,
        w: 17,
        d: 32,
        floors: 3,
        printers: ["Bibliothek"],
        facilityOnly: true,
        seedRooms: [{ code: "Bibliothek", floor: 0, isPrinter: true, isFacility: true, note: "Bibliothek & FollowMe-Drucker" }],
      },
      { id: "cl-h14", house: "14", name: "Haus 14", subtitle: "Seminar- und Fachbereichsbüros", x: 241.1, z: -127.5, w: 10, d: 40, floors: 2, printers: [], seedRooms: [] },
    ],
    courtyards: [
      {
        id: "hof-cl-gruen",
        name: "Grüner Hof",
        subtitle: "Zwischen Haus 6B und Haus 6C",
        description: "Begrünter Innenhof südlich von Haus 6B mit Tischtennisplatten; barrierefreier Südeingang zu Haus 6B.",
        x: 49,
        z: 52,
        w: 50,
        d: 57,
        kind: "garden",
        amenities: ["Grünfläche", "Tischtennis"],
        neighbors: ["cl-h6b", "cl-h6c"],
        trees: [],
      },
      {
        id: "hof-cl-parkplatz",
        name: "Parkplatz P",
        subtitle: "Nordöstlich von Haus 1, Zufahrt Gensinger Straße",
        description: "Zwei Parkflächen mit zusammen rund 147 Stellplätzen; die nördliche ist gebührenpflichtig.",
        x: 154,
        z: -124,
        w: 95,
        d: 42,
        kind: "parking",
        amenities: ["ca. 147 Stellplätze", "3 Behindertenparkplätze"],
        neighbors: ["cl-h1", "cl-h14"],
        trees: [],
      },
    ],
  },
  schoeneberg: {
    id: "schoeneberg",
    name: "Campus Schöneberg",
    streetLabel: "Badensche Straße 52",
    unit: 6,
    buildings: [
      {
        id: "cs-ha",
        house: "A",
        name: "Haus A · Bibliothek",
        subtitle: "Hörsäle, Bibliothek & FollowMe",
        x: -8.6,
        z: 2.2,
        w: 6.4,
        d: 7.4,
        floors: 4,
        printers: ["Bibliothek, Haus A"],
        seedRooms: [{ code: "Bibliothek", floor: 0, isPrinter: true, isFacility: true, note: "Bibliothek & FollowMe-Drucker" }],
      },
      {
        id: "cs-hb",
        house: "B",
        name: "Haus B",
        subtitle: "Seminarräume & FollowMe",
        x: 0.4,
        z: -6.4,
        w: 8.4,
        d: 5.0,
        floors: 6,
        printers: ["Raum B 1.41"],
        seedRooms: [{ code: "B 1.41", floor: 1, isPrinter: true, isFacility: true, note: "FollowMe-Drucker" }],
      },
      {
        id: "cs-hc",
        house: "C",
        name: "Haus C",
        subtitle: "BPS & Seminarräume",
        x: 8.6,
        z: -1.6,
        w: 5.4,
        d: 7.0,
        floors: 4,
        printers: ["1. OG (BPS)"],
        seedRooms: [{ code: "1. OG (BPS)", floor: 1, isPrinter: true, isFacility: true, note: "FollowMe-Drucker" }],
      },
      {
        id: "cs-hd",
        house: "D",
        name: "Haus D",
        subtitle: "Seminarräume",
        x: -8.6,
        z: -6.2,
        w: 5.6,
        d: 5.0,
        floors: 4,
        printers: [],
        seedRooms: [],
      },
      {
        id: "cs-he",
        house: "E",
        name: "Haus E · Pförtner",
        subtitle: "Haupteingang & FollowMe",
        x: 1.6,
        z: 5.8,
        w: 7.2,
        d: 4.4,
        floors: 3,
        printers: ["Pförtner (E1.09)"],
        seedRooms: [{ code: "E 1.09", floor: 1, isPrinter: true, isFacility: true, note: "FollowMe-Drucker beim Pförtner" }],
      },
    ],
    courtyards: [
      {
        id: "hof-cs-garten",
        name: "Gartenhof Schöneberg",
        subtitle: "Begrünter Innenhof zwischen Haus A, B, C und D",
        description: "Ruhiger Innenhof mit Bäumen und Sitzgruppen im Zentrum des Campus Schöneberg.",
        x: 0.2,
        z: -0.2,
        w: 8.6,
        d: 5.6,
        kind: "garden",
        amenities: ["Sitzgruppen", "Grünfläche", "Fahrradständer", "eduroam"],
        neighbors: ["cs-ha", "cs-hb", "cs-hc", "cs-hd"],
        trees: [
          [-2.6, -1.6],
          [2.8, -1.6],
          [-2.4, 1.4],
          [2.6, 1.4],
        ],
      },
      {
        id: "hof-cs-vorplatz",
        name: "Vorplatz Badensche Straße",
        subtitle: "Haupteingang · U4/U7 Bayerischer Platz",
        description: "Eingangsbereich an der Badenschen Straße mit direktem Zugang zu Haus A und Haus E.",
        x: -2.0,
        z: 9.6,
        w: 14.0,
        d: 2.2,
        kind: "plaza",
        amenities: ["Haupteingang", "Pförtner-Zugang", "Fahrradständer"],
        neighbors: ["cs-ha", "cs-he"],
        trees: [
          [-7.0, 9.6],
          [3.6, 9.6],
        ],
      },
    ],
  },
};

function parseFloorIndex(floorLabel: string | null): number {
  if (!floorLabel) return 0;
  if (/erdgeschoss/i.test(floorLabel)) return 0;
  const m = /(\d+)/.exec(floorLabel);
  return m ? Math.max(0, Number(m[1])) : 0;
}

function matchBuilding(layout: CampusLayout3D, house: string | null): BuildingDef | null {
  if (house) {
    const clean = house.trim().toUpperCase();
    const hit = layout.buildings.find((b) => b.house.toUpperCase() === clean);
    if (hit) return hit;
    const prefix = layout.buildings.find((b) => clean.startsWith(b.house.toUpperCase()));
    if (prefix) return prefix;
  }
  return null;
}

function sameRoomCode(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().toUpperCase().replace(/\s+/g, "").replace(/^RAUM/, "");
  return norm(a) === norm(b);
}

/**
 * Combines the campus architectural layout with VVZ room slots and the user's own timetable
 * into positioned 3D room blocks with live occupancy status for `weekday` and `minute`.
 */
export function computeCampusState(
  campusId: CampusId,
  slots: RoomSlot[],
  lectures: LectureView[],
  weekday: number,
  minute: number,
  /** S.A.M. directory loaded? The own timetable alone cannot tell whether a room is free. */
  vvzLoaded = true,
): CampusState3D {
  const layout = CAMPUS_LAYOUTS[campusId];
  const ownToday = lectures.filter((l) => l.effectiveRoom && !l.effectiveOnline && !l.effectiveCancelled && weekdayOfKey(berlinDateKey(l.startTs)) === weekday);
  const ownAll = lectures.filter((l) => l.effectiveRoom && !l.effectiveOnline && !l.effectiveCancelled);

  // Collect all rooms belonging to this campus from seeds, VVZ slots, and own lectures.
  interface RawRoom {
    code: string;
    buildingId: string;
    floor: number;
    isPrinter: boolean;
    isFacility: boolean;
    note?: string;
    bookings: RoomBooking[];
  }

  const byBuildingFloor = new Map<string, RawRoom[]>();
  const allRooms: RawRoom[] = [];
  const floorCap = new Map<string, number>();

  for (const b of layout.buildings) {
    floorCap.set(b.id, b.floors);
    for (const seed of b.seedRooms) {
      const r: RawRoom = {
        code: seed.code,
        buildingId: b.id,
        floor: seed.floor,
        isPrinter: !!seed.isPrinter,
        isFacility: !!seed.isFacility,
        note: seed.note,
        bookings: [],
      };
      allRooms.push(r);
      const key = `${b.id}:${seed.floor}`;
      const list = byBuildingFloor.get(key) ?? [];
      list.push(r);
      byBuildingFloor.set(key, list);
    }
  }

  const ensureRoom = (rawCode: string): RawRoom | null => {
    const info = roomInfo(rawCode);
    if (info.campus && info.campus !== campusId) return null;

    const existing = allRooms.find((r) => sameRoomCode(r.code, info.room));
    if (existing) return existing;

    if (!info.campus && !info.house) return null;

    const building = matchBuilding(layout, info.house);
    if (!building) return null;
    const floor = Math.min(6, parseFloorIndex(info.floor));
    if (floor + 1 > (floorCap.get(building.id) ?? building.floors)) {
      floorCap.set(building.id, floor + 1);
    }
    const created: RawRoom = {
      code: info.room,
      buildingId: building.id,
      floor,
      isPrinter: false,
      isFacility: false,
      bookings: [],
    };
    allRooms.push(created);
    const key = `${building.id}:${floor}`;
    const list = byBuildingFloor.get(key) ?? [];
    list.push(created);
    byBuildingFloor.set(key, list);
    return created;
  };

  const vvzToday = slots.filter((s) => (!s.campus || s.campus === campusId) && s.weekday === weekday);
  const vvzCampus = slots.filter((s) => !s.campus || s.campus === campusId);

  for (const s of vvzCampus) ensureRoom(s.room);
  for (const l of ownAll) ensureRoom(l.effectiveRoom);

  for (const s of vvzToday) {
    const r = ensureRoom(s.room);
    if (!r) continue;
    if (!r.bookings.some((b) => b.from === s.from && b.to === s.to)) {
      r.bookings.push({ from: s.from, to: s.to, isMine: false });
    }
  }

  for (const l of ownToday) {
    const r = ensureRoom(l.effectiveRoom);
    if (!r) continue;
    const [h1, m1] = hm(l.startTs).split(":").map(Number);
    const [h2, m2] = hm(l.endTs).split(":").map(Number);
    const from = h1 * 60 + m1;
    const to = h2 * 60 + m2;
    const match = r.bookings.find((b) => Math.abs(b.from - from) <= 5 && Math.abs(b.to - to) <= 5);
    if (match) {
      match.isMine = true;
      match.title = l.title;
      match.lecturer = l.lecturer || undefined;
    } else {
      r.bookings.push({ from, to, title: l.title, lecturer: l.lecturer || undefined, isMine: true });
    }
  }

  const hasOccupancyData = vvzCampus.length > 0 || ownAll.length > 0;
  const buildingById = new Map(layout.buildings.map((b) => [b.id, b]));
  const positioned: Room3D[] = [];

  for (const [key, group] of byBuildingFloor) {
    const [buildingId, floorStr] = key.split(":");
    const floor = Number(floorStr);
    const b = buildingById.get(buildingId)!;
    const count = group.length;
    const cols = Math.max(1, Math.min(14, Math.ceil(Math.sqrt(count * (b.w / Math.max(1, b.d))))));
    const rows = Math.max(1, Math.ceil(count / cols));
    const padX = 0.07 * Math.min(b.w, b.d);
    const padZ = padX;
    const gap = 0.05 * Math.min(b.w, b.d);
    const cellW = (b.w - padX * 2 - gap * (cols - 1)) / cols;
    const cellD = (b.d - padZ * 2 - gap * (rows - 1)) / rows;

    group.sort((a, z) => a.code.localeCompare(z.code, "de", { numeric: true }));

    group.forEach((r, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const rx = b.x - b.w / 2 + padX + cellW / 2 + col * (cellW + gap);
      const rz = b.z - b.d / 2 + padZ + cellD / 2 + row * (cellD + gap);

      const sorted = [...r.bookings].sort((a, z) => a.from - z.from);
      const active = sorted.find((bk) => bk.from <= minute && minute < bk.to) ?? null;
      const next = sorted.find((bk) => bk.from > minute) ?? null;
      const freeMin = active ? 0 : next ? next.from - minute : null;

      let status: RoomStatus;
      if (r.isFacility && sorted.length === 0) {
        status = "facility";
      } else if (active?.isMine) {
        status = "mine";
      } else if (active) {
        status = "occupied";
      } else if (next?.isMine && next.from - minute <= 30) {
        status = "mine";
      } else if (vvzLoaded && freeMin !== null && freeMin < 30) {
        status = "soon";
      } else if (vvzLoaded && hasOccupancyData) {
        status = "free";
      } else {
        status = "unknown";
      }

      positioned.push({
        id: `${b.id}:${r.code}`,
        code: r.code,
        buildingId: b.id,
        floor,
        x: rx,
        z: rz,
        w: cellW,
        d: cellD,
        status,
        freeMin,
        activeBooking: active,
        nextBooking: next,
        bookings: sorted,
        isPrinter: r.isPrinter,
        isFacility: r.isFacility,
        note: r.note,
      });
    });
  }

  const buildings: BuildingSummary[] = layout.buildings.map((b) => {
    const rooms = positioned.filter((r) => r.buildingId === b.id);
    const floors = floorCap.get(b.id) ?? b.floors;
    return {
      building: { ...b, floors },
      totalRooms: rooms.length,
      freeCount: rooms.filter((r) => r.status === "free").length,
      soonCount: rooms.filter((r) => r.status === "soon").length,
      occupiedCount: rooms.filter((r) => r.status === "occupied").length,
      mineCount: rooms.filter((r) => r.status === "mine").length,
    };
  });

  const maxFloors = Math.max(...buildings.map((s) => s.building.floors));

  return {
    layout: { ...layout, buildings: buildings.map((s) => s.building) },
    rooms: positioned,
    buildings,
    maxFloors,
    hasOccupancyData,
  };
}

export function formatMinutes(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function floorLabel(floor: number): string {
  return floor === 0 ? "EG" : `${floor}. OG`;
}
