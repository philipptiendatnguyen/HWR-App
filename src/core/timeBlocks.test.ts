import { describe, expect, it } from "vitest";
import { openSessions } from "../lib/studyBlocks";
import type { StudyPlan } from "../lib/studyPlan";
import { generateIcs } from "./ics";
import { conflictOf, firstFit, fitBlock, freeSlots, parseBlocks, type TimeBlock } from "./timeBlocks";
import type { LectureView } from "./types";
import { berlinTs, fmtBerlin } from "./util";

const day = "2027-01-12";
const at = (h: number, m = 0) => berlinTs(day, h, m)!;
const lec = (a: number, b: number, cancelled = false) => ({ uid: `${a}`, title: "VL", startTs: at(a), endTs: at(b), effectiveCancelled: cancelled }) as LectureView;
const block = (a: number, b: number): TimeBlock => ({ id: `b${a}`, planId: "p", topicId: "t", title: "Kapitel 1", plan: "Mikro", startTs: at(a), endTs: at(b), lock: true });
const h = (s: { from: number; to: number } | null) => s && [fmtBerlin(s.from).slice(-5), fmtBerlin(s.to).slice(-5)].join("–");

describe("time blocking", () => {
  const lectures = [lec(9, 11), lec(14, 16), lec(11, 13, true)];
  it("finds the free time around lectures and blocks", () => {
    expect(freeSlots(day, lectures, []).map((s) => (s.to - s.from) / 3600)).toEqual([1, 3, 4]);
    expect(freeSlots(day, lectures, [block(11, 12)]).map((s) => (s.to - s.from) / 3600)).toEqual([1, 2, 4]);
    expect(freeSlots(day, lectures, [block(11, 12)], 0, "b11")).toHaveLength(3);
    expect(freeSlots(day, lectures, [], at(12, 5))[0].from).toBe(at(12, 15));
  });
  it("snaps, shortens and refuses occupied time", () => {
    const slots = freeSlots(day, lectures, []);
    expect(h(fitBlock(slots, at(11, 20), 3600))).toBe(h({ from: at(11, 15), to: at(12, 15) }));
    expect(h(fitBlock(slots, at(13, 45), 3600))).toBe(h({ from: at(13), to: at(14) }));
    expect(h(fitBlock(slots, at(12), 9 * 3600))).toBe(h({ from: at(11), to: at(14) }));
    expect(fitBlock(slots, at(10), 3600)).toBeNull();
    expect(h(firstFit(freeSlots(day, lectures, [block(11, 12)]), at(11), at(14), 3600))).toBe(h({ from: at(12), to: at(13) }));
  });
  it("reports lectures moved onto a block and exports blocks", () => {
    expect(conflictOf(block(12, 13), lectures)).toBeNull();
    expect(conflictOf(block(13, 15), lectures)?.uid).toBe("14");
    const ics = generateIcs([], [block(12, 13)]);
    expect(ics).toContain("SUMMARY:Lernen: Kapitel 1");
    expect(ics).toContain("UID:lernblock-b12@unimanager");
    expect(parseBlocks("kaputt")).toEqual([]);
  });
  it("offers only sessions without a block", () => {
    const topic = (id: string, title: string) => ({ id, title, hours: 1, focus: false, done: false, subtopics: [], fileIds: [], query: "", videos: [] });
    const plan: StudyPlan = { id: "p", courseId: null, courseName: "", title: "Mikro", examDate: "2027-02-01", startDate: day, hoursPerDay: 2, studyDays: [0, 1, 2, 3, 4, 5, 6], reviewDays: 0, topics: [topic("t", "Kapitel 1"), topic("u", "Kapitel 2")], createdAt: 0, mode: "manuell" };
    expect(openSessions([plan], [], day, at(8)).map((s) => s.title)).toEqual(["Kapitel 1", "Kapitel 2"]);
    expect(openSessions([plan], [block(11, 12)], day, at(8)).map((s) => s.title)).toEqual(["Kapitel 2"]);
  });
});
