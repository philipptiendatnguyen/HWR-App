// Running and failed up-/downloads for the status pill (retry with one tap, short error log).
import { useSyncExternalStore } from "react";

export interface Job {
  id: number;
  kind: "download" | "upload";
  label: string;
  state: "running" | "failed";
  error?: string;
  retry: () => void;
}
export interface JobState {
  jobs: Job[];
  log: Array<{ at: number; text: string }>;
}

let state: JobState = { jobs: [], log: [] };
let nextId = 1;
const listeners = new Set<() => void>();
const set = (s: JobState) => {
  state = s;
  listeners.forEach((l) => l());
};
export const jobState = () => state;
export const useJobs = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    jobState,
  );

export const logError = (text: string) => {
  if (state.log[0]?.text === text) return;
  set({ ...state, log: [{ at: Math.floor(Date.now() / 1000), text }, ...state.log].slice(0, 30) });
};
export const clearLog = () => set({ jobs: state.jobs.filter((j) => j.state === "running"), log: [] });

/** Runs a transfer and keeps it visible until it is done; errors still reach the caller. */
export async function trackJob<T>(kind: Job["kind"], label: string, run: () => Promise<T>): Promise<T> {
  const id = nextId++;
  const drop = () => state.jobs.filter((j) => j.id !== id);
  const retry = () => {
    set({ ...state, jobs: drop() });
    trackJob(kind, label, run).catch(() => undefined);
  };
  set({ ...state, jobs: [{ id, kind, label, state: "running", retry }, ...state.jobs.filter((j) => !(j.state === "failed" && j.kind === kind && j.label === label))] });
  try {
    const r = await run();
    set({ ...state, jobs: drop() });
    return r;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    set({ ...state, jobs: [{ id, kind, label, state: "failed" as const, error, retry }, ...drop()].slice(0, 20) });
    logError(`${label}: ${error}`);
    throw e;
  }
}
