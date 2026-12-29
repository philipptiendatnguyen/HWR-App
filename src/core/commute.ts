// Commute assistant between the two campuses: door to door from house to house (VBB journeys).
import { trips, type Trip } from "./bvg";
import { campusChanges, roomInfo, type CampusId } from "./campus";
import type { LectureView } from "./types";
import { berlinDateKey } from "./util";

/** Entrances of the houses, latitude/longitude. */
export const HOUSES: Record<CampusId, Record<string, [number, number]>> = {
  lichtenberg: { "1": [52.50914, 13.5267], "3": [52.50859, 13.52566], "5": [52.50759, 13.52508], "6A": [52.50859, 13.5262], "6B": [52.50854, 13.5262], "6C": [52.50807, 13.52652], "14": [52.50964, 13.52967] },
  schoeneberg: { A: [52.48552, 13.33884], B: [52.48549, 13.33778], C: [52.48507, 13.33739], D: [52.48469, 13.33589], E: [52.48437, 13.33503] },
};
const MAIN: Record<CampusId, string> = { lichtenberg: "1", schoeneberg: "B" };

export interface Commute {
  from: LectureView;
  to: LectureView;
  a: CampusId;
  b: CampusId;
  fromHouse: string;
  toHouse: string;
}

/** House of a room; the main house of the campus if the room does not name a known one. */
export function houseOf(room: string, campus: CampusId): string {
  const h = roomInfo(room).house;
  return h && HOUSES[campus][h] ? h : MAIN[campus];
}

export function commutes(day: LectureView[]): Commute[] {
  return campusChanges(day).map((c) => ({ from: c.from, to: c.to, a: c.a, b: c.b, fromHouse: houseOf(c.from.effectiveRoom || c.from.room, c.a), toHouse: houseOf(c.to.effectiveRoom || c.to.room, c.b) }));
}

/** Today's next change of campus whose second lecture has not begun yet. */
export function nextCommute(lectures: LectureView[], now: number): Commute | null {
  const today = berlinDateKey(now);
  return commutes(lectures.filter((l) => berlinDateKey(l.startTs) === today)).find((c) => c.to.startTs > now) ?? null;
}

/** Reserve at the destination, seconds. */
export const RESERVE = 5 * 60;

/** Latest trip that still arrives in time with reserve, else the earliest arrival; `late` = minutes after the start. */
export function pickTrip(list: Trip[], free: number, start: number): { trip: Trip; late: number } | null {
  const usable = list.filter((t) => t.departTs > free - 60);
  const good = usable.filter((t) => t.arriveTs <= start - RESERVE).sort((x, y) => y.departTs - x.departTs || x.arriveTs - y.arriveTs)[0];
  const trip = good ?? [...usable].sort((x, y) => x.arriveTs - y.arriveTs || y.departTs - x.departTs)[0];
  return trip ? { trip, late: Math.max(0, Math.ceil((trip.arriveTs - start) / 60)) } : null;
}

export const houseTrips = (a: CampusId, fromHouse: string, b: CampusId, toHouse: string, when: { departure: number } | { arrival: number }) =>
  trips({ name: `HWR Haus ${fromHouse}`, at: HOUSES[a][fromHouse] }, { name: `HWR Haus ${toHouse}`, at: HOUSES[b][toHouse] }, when);

/** Best trip for a campus change; throws when the VBB service cannot be reached. */
export async function planCommute(c: Commute, now: number): Promise<{ trip: Trip; late: number } | null> {
  const free = Math.max(c.from.endTs, now);
  const start = c.to.startTs;
  if (start - RESERVE > free) {
    const hit = pickTrip(await houseTrips(c.a, c.fromHouse, c.b, c.toHouse, { arrival: start - RESERVE }), free, start);
    if (hit && hit.trip.arriveTs <= start - RESERVE) return hit;
  }
  return pickTrip(await houseTrips(c.a, c.fromHouse, c.b, c.toHouse, { departure: free }), free, start);
}
