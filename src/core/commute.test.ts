import { describe, expect, it } from "vitest";
import type { Trip } from "./bvg";
import { parseTrips } from "./bvg";
import { houseOf, nextCommute, pickTrip } from "./commute";
import type { LectureView } from "./types";

const at = (h: number, m = 0) => Date.UTC(2026, 11, 17, h - 1, m) / 1000; // Berlin time, 17 Dec 2026
const lec = (room: string, from: number, to: number, more: Partial<LectureView> = {}) => ({ uid: `${room}${from}`, title: "VL", room, effectiveRoom: room, startTs: from, endTs: to, effectiveOnline: false, effectiveCancelled: false, ...more }) as LectureView;
const trip = (d: number, a: number): Trip => ({ departTs: d, arriveTs: a, legs: [] });

describe("campus commute", () => {
  it("finds today's change of campus and the houses", () => {
    const list = [lec("B 1.41", at(8), at(10)), lec("6B.2.01", at(12), at(14)), lec("A 0.12", at(16), at(18))];
    const c = nextCommute(list, at(7))!;
    expect([c.a, c.fromHouse, c.b, c.toHouse]).toEqual(["schoeneberg", "B", "lichtenberg", "6B"]);
    expect(nextCommute(list, at(12, 30))?.toHouse).toBe("A");
    expect(nextCommute(list, at(16, 1))).toBeNull();
    expect(nextCommute(list, at(7) - 86_400)).toBeNull();
    expect(nextCommute([list[0], lec("6B.2.01", at(12), at(14), { effectiveOnline: true })], at(7))).toBeNull();
    expect(houseOf("Audimax Lichtenberg", "lichtenberg")).toBe("1");
  });

  it("takes the latest trip in time, else the earliest arrival", () => {
    const list = [trip(at(10, 5), at(11)), trip(at(10, 40), at(11, 37)), trip(at(11), at(11, 58)), trip(at(9, 50), at(10, 50))];
    expect(pickTrip(list, at(10), at(12))).toEqual({ trip: list[1], late: 0 });
    expect(pickTrip(list, at(10, 50), at(11, 45))).toEqual({ trip: list[2], late: 13 });
    expect(pickTrip(list, at(11, 30), at(12))).toBeNull();
  });

  it("reads VBB journeys and drops broken ones", () => {
    const leg = (o: object) => ({ origin: { name: "U Bayerischer Platz (Berlin)" }, destination: { address: "HWR Haus 6B" }, plannedDeparture: "2026-12-17T10:00:00+01:00", departure: "2026-12-17T10:02:00+01:00", departureDelay: 120, plannedArrival: "2026-12-17T10:20:00+01:00", arrival: "2026-12-17T10:20:00+01:00", line: { name: "U7" }, ...o });
    const [t, ...rest] = parseTrips({ journeys: [{ legs: [leg({ walking: true, line: undefined, distance: 520 }), leg({})] }, { legs: [leg({ cancelled: true, departure: null })] }, { legs: [leg({ reachable: false })] }, { legs: [] }] });
    expect(rest).toEqual([]);
    expect([t.departTs, t.arriveTs]).toEqual([at(10, 2), at(10, 20)]);
    expect(t.legs.map((l) => [l.line, l.meters, l.delayMin, l.from, l.to])).toEqual([
      [null, 520, 2, "U Bayerischer Platz", "HWR Haus 6B"],
      ["U7", 0, 2, "U Bayerischer Platz", "HWR Haus 6B"],
    ]);
  });
});
