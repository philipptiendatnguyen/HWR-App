import { describe, expect, it } from "vitest";
import type { Assignment } from "../core/moodleCourse";
import { matchesScheme, nameHint, nextLabel, preflight } from "./submission";

const a: Assignment = { id: 1, cmid: 2, courseId: 3, name: "Hausarbeit", intro: "", dueTs: 1000, cutoffTs: 2000, allowFromTs: null, onlineText: false, files: true, maxFiles: 2, fileTypes: ".pdf, .docx", drafts: true, maxBytes: 1_000_000, team: false };
const states = (x: Partial<Assignment>, files: Array<{ name: string; size: number }>, scheme = "", now = 500) => Object.fromEntries(preflight({ ...a, ...x }, files, scheme, null, now).map((c) => [c.label, c.state]));

describe("pre-flight check", () => {
  it("accepts a matching file", () => expect(states({}, [{ name: "Muster_Hausarbeit.pdf", size: 10 }], "Muster_*")).toEqual({ Dateiformat: "ok", Namensschema: "ok", Größe: "ok", Gruppe: "ok" }));
  it("stops wrong formats, empty and too large files and closed tasks", () => {
    expect(states({}, [{ name: "a.pages", size: 10 }]).Dateiformat).toBe("fail");
    expect(states({ fileTypes: "document" }, [{ name: "a.pages", size: 10 }]).Dateiformat).toBe("warn");
    expect(states({}, [{ name: "a.pdf", size: 0 }]).Größe).toBe("fail");
    expect(states({}, [{ name: "a.pdf", size: 2_000_000 }]).Größe).toBe("fail");
    expect(states({}, [{ name: "a.pdf", size: 1 }], "", 1500).Frist).toBe("warn");
    expect(states({}, [{ name: "a.pdf", size: 1 }], "", 2500).Frist).toBe("fail");
  });
  it("warns about group submissions and names", () => {
    expect(states({ team: true }, [{ name: "a.pdf", size: 1 }], "Nachname_*.pdf")).toMatchObject({ Gruppe: "warn", Namensschema: "warn" });
    expect(matchesScheme("nguyen_WI-M05_final.PDF", "Nguyen_*.pdf")).toBe(true);
    expect(matchesScheme("nguyen.pdf", "Nguyen_*")).toBe(false);
    expect(nameHint("Bitte als PDF abgeben. Dateiname: Nachname_Matrikel.pdf\nViel Erfolg")).toBe("Dateiname: Nachname_Matrikel.pdf");
    expect(nameHint("Hinweis. Bitte als Name_Matrikel_Fallstudie.pdf einreichen.")).toBe("Bitte als Name_Matrikel_Fallstudie.pdf einreichen.");
  });
  it("numbers versions", () => {
    const v = (label: string) => ({ label, at: 0, sent: false, text: null, files: [] });
    expect([nextLabel([], false), nextLabel([v("v1"), v("v3")], false), nextLabel([v("v1")], true)]).toEqual(["v1", "v4", "final"]);
  });
});
