import { describe, expect, it } from "vitest";
import type { RoomSlot } from "../core/samWatch";
import type { LectureView } from "../core/types";
import { computeCampusState, floorLabel, formatMinutes } from "./campus3d";

function makeLecture(room: string, startTs: number, endTs: number, title = "Statistik"): LectureView {
  return {
    uid: `lec:${room}:${startTs}`,
    title,
    lecturer: "Prof. Test",
    room,
    startTs,
    endTs,
    online: false,
    cancelled: false,
    info: "",
    meetingUrl: null,
    effectiveRoom: room,
    effectiveOnline: false,
    effectiveCancelled: false,
    moved: false,
    meetingLink: null,
    meetingProvider: null,
    accessCode: null,
    overrideInfo: null,
  };
}

describe("3D campus map occupancy", () => {
  it("merges VVZ slots and user timetable rooms with accurate live status", () => {
    // 2026-12-17 is a Thursday (weekday = 3). 10:00 Berlin (UTC+1) = 09:00 UTC.
    const thu1000 = Math.floor(Date.UTC(2026, 11, 17, 9, 0) / 1000);
    const thu1130 = Math.floor(Date.UTC(2026, 11, 17, 10, 30) / 1000);

    const slots: RoomSlot[] = [
      { room: "6B.2.99", campus: "lichtenberg", weekday: 3, from: 9 * 60 + 45, to: 11 * 60 + 15 },
      { room: "5.2001", campus: "lichtenberg", weekday: 3, from: 10 * 60 + 15, to: 11 * 60 + 45 },
      { room: "1.001", campus: "lichtenberg", weekday: 1, from: 8 * 60, to: 9 * 60 },
      { room: "77.101", campus: "lichtenberg", weekday: 3, from: 8 * 60, to: 9 * 60 },
    ];
    const lectures: LectureView[] = [makeLecture("6A.101", thu1000, thu1130, "Mikroökonomie")];

    const state = computeCampusState("lichtenberg", slots, lectures, 3, 10 * 60);
    expect(state.hasOccupancyData).toBe(true);
    expect(state.layout.courtyards.length).toBeGreaterThanOrEqual(2);

    const mine = state.rooms.find((r) => r.code === "6A.101");
    expect(mine?.status).toBe("mine");
    expect(mine?.activeBooking?.title).toBe("Mikroökonomie");

    const occ = state.rooms.find((r) => r.code === "6B.2.99");
    expect(occ?.status).toBe("occupied");
    expect(occ?.buildingId).toBe("cl-h6b");
    expect(occ?.floor).toBe(2);

    const soon = state.rooms.find((r) => r.code === "5.2001");
    expect(soon?.status).toBe("soon");
    expect(soon?.freeMin).toBe(15);

    const free = state.rooms.find((r) => r.code === "1.001");
    expect(free?.status).toBe("free");
    expect(free?.freeMin).toBeNull();
  });

  it("formats floor labels and minutes", () => {
    expect(floorLabel(0)).toBe("EG");
    expect(floorLabel(2)).toBe("2. OG");
    expect(formatMinutes(9 * 60 + 5)).toBe("09:05");
  });
});
