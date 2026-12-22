import { describe, expect, it } from "vitest";
import { digestText, lastSlot, nextSlot, parseDigest, rollDigest } from "./digest";
import type { ChangeEntry } from "./types";
import { berlinTs } from "./util";

const at = (h: number, m = 0, day = "2026-12-22") => berlinTs(day, h, m)!;
const e = (area: string, ts: number): ChangeEntry => ({ kind: "neu", area, title: "x", source: "s", at: ts });
const cfg = parseDigest('{"on":true,"morning":"07:00","evening":"18:00"}');

describe("smart digest", () => {
  it("knows the last and the next digest time", () => {
    expect(lastSlot(cfg, at(12))).toBe(at(7));
    expect(nextSlot(cfg, at(12))).toBe(at(18));
    expect(lastSlot(cfg, at(5))).toBe(at(18, 0, "2026-12-21"));
    expect(nextSlot({ ...cfg, morning: "" }, at(19))).toBe(at(18, 0, "2026-12-23"));
    expect(nextSlot({ ...cfg, morning: "", evening: "" }, at(19))).toBeNull();
  });
  it("delivers what was waiting at the digest time, once", () => {
    const s = { queue: [e("Dokumente", at(10)), e("Dokumente", at(11)), e("Noten", at(12))], last: null };
    expect(rollDigest(s, cfg, at(17, 59))).toBeNull();
    const r = rollDigest(s, cfg, at(18, 5))!;
    expect(r.queue).toEqual([]);
    expect(digestText(r.last!.entries)).toBe("2× Dokumente · 1× Noten");
    expect(rollDigest(r, cfg, at(18, 6))).toBeNull();
  });
});
