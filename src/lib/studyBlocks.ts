import type { TimeBlock } from "../core/timeBlocks";
import { schedule, type StudyPlan } from "./studyPlan";

/** A study session that can be placed in the timetable. */
export interface OpenSession {
  key: string;
  planId: string;
  topicId: string | null;
  title: string;
  plan: string;
  seconds: number;
}

/** Planned sessions of the next days that are not covered by blocks yet. */
export function openSessions(plans: StudyPlan[], blocks: TimeBlock[], today: string, now: number, limit = 12): OpenSession[] {
  const out: OpenSession[] = [];
  for (const p of plans) {
    const covered = new Map<string, number>();
    for (const b of blocks) if (b.planId === p.id && b.endTs > now) covered.set(b.title, (covered.get(b.title) ?? 0) + b.endTs - b.startTs);
    schedule(p, today).days.slice(0, 14).forEach((d) =>
      d.sessions.forEach((s, i) => {
        if (s.kind === "puffer") return;
        const seconds = Math.round(s.hours * 3600);
        const used = Math.min(seconds, covered.get(s.title) ?? 0);
        covered.set(s.title, (covered.get(s.title) ?? 0) - used);
        if (seconds - used >= 15 * 60) out.push({ key: `${p.id}:${d.date}:${i}`, planId: p.id, topicId: s.topicId, title: s.title, plan: p.title, seconds: seconds - used });
      }),
    );
  }
  return out.slice(0, limit);
}
