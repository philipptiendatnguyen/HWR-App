import { describe, expect, it } from "vitest";
import { campusRoute, SITES } from "./campusRoute";

describe("campus walking routes", () => {
  it("matches the walking times of the HWR plan", () => {
    expect(campusRoute("s:u5", "h:3")?.minutes).toBe(13); // plan: 12 min to the campus
    expect(campusRoute("s:tierpark", "h:3")?.minutes).toBe(7);
    expect(campusRoute("s:sost", "h:1")?.minutes).toBe(14);
  });

  it("connects every pair of places, also step-free", () => {
    for (const c of ["lichtenberg", "schoeneberg"] as const) {
      const { places, walks } = SITES[c];
      for (const a of places)
        for (const b of places) {
          if (a === b) continue;
          const r = campusRoute(a.id, b.id, false, c)!;
          const free = campusRoute(a.id, b.id, true, c)!;
          expect(r.points.length, `${a.id} ${b.id}`).toBeGreaterThan(1);
          expect(free.steps || free.passage).toBe(false);
          expect(free.meters).toBeGreaterThanOrEqual(r.meters - 1);
        }
      for (const [a, b] of walks) expect(campusRoute(a, b, false, c)).not.toBeNull();
    }
  });

  it("names houses without a confirmed step-free entrance", () => {
    expect(campusRoute("h:5", "h:14", true)?.unconfirmed).toEqual(["Haus 14"]);
    expect(campusRoute("s:u5", "h:6B", true)?.unconfirmed).toEqual([]);
  });

  it("matches the walking times of the Schöneberg plan (5, 5 and 7 min)", () => {
    const min = (a: string, b: string) => campusRoute(a, b, false, "schoeneberg")?.minutes;
    expect([min("s:bayer", "h:A"), min("s:rathaus", "h:A"), min("s:berliner", "h:E")]).toEqual([5, 5, 7]);
  });

  it("keeps the red houses apart from each other", () => {
    expect(Object.keys(SITES.lichtenberg.geo.hwr).sort()).toEqual(["1", "14", "3", "5", "6A", "6B", "6C"]);
    expect(Object.keys(SITES.schoeneberg.geo.hwr)).toEqual(["A", "B", "C", "D", "E"]);
  });
});
