import { describe, expect, it } from "vitest";
import { clearLog, jobState as read, trackJob } from "./jobs";

describe("transfer jobs", () => {
  it("keeps failed transfers for a retry and forgets finished ones", async () => {
    let fail = true;
    const run = () => trackJob("download", "Skript.pdf", async () => { if (fail) throw new Error("offline"); return 1; });
    await expect(run()).rejects.toThrow("offline");
    expect(read().jobs.map((j) => [j.label, j.state, j.error])).toEqual([["Skript.pdf", "failed", "offline"]]);
    fail = false;
    read().jobs[0].retry();
    await new Promise((r) => setTimeout(r));
    expect(read().jobs).toEqual([]);
    expect(read().log[0].text).toBe("Skript.pdf: offline");
    clearLog();
    expect(read().log).toEqual([]);
  });
});
