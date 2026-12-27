import type { ScheduledJob } from "../../shared/rpc";
import { rescheduleWindow, wholeMinuteAtOrAfter } from "../../shared/schedule";
import { clockLabel } from "./local-time";

/** What the time rules need. A reservation and a model switch both have it. */
export type TimedRow = Pick<ScheduledJob, "dueAt" | "resetAt">;

export function tooEarlyLabel(job: TimedRow, earliest: number): string {
  const at = clockLabel(new Date(wholeMinuteAtOrAfter(earliest)).toISOString());
  return job.resetAt ? `Too early — the limit resets at ${clockLabel(job.resetAt)}. Earliest is ${at}.` : `Too early — earliest is ${at}.`;
}

export const TOO_LATE = "Pick a time within 7 days.";

export function rescheduleProblem(job: TimedRow, dueAt: string, now: number): string | null {
  const { earliest, latest } = rescheduleWindow(job.resetAt, now);
  const target = Date.parse(dueAt);
  if (target < earliest) return tooEarlyLabel(job, earliest);
  if (target > latest) return TOO_LATE;
  return null;
}

const DELAY_PRESETS = [
  { label: "+10m", spoken: "Delay 10 minutes", ms: 10 * 60_000 },
  { label: "+30m", spoken: "Delay 30 minutes", ms: 30 * 60_000 },
  { label: "+1h", spoken: "Delay 1 hour", ms: 60 * 60_000 },
] as const;

interface DelayChoice {
  label: string;
  spoken: string;
  dueAt: string;
  problem: string | null;
}

export function delayChoices(job: ScheduledJob, now: number): DelayChoice[] {
  return DELAY_PRESETS.map(({ label, spoken, ms }) => {
    const dueAt = new Date(Date.parse(job.dueAt) + ms).toISOString();
    return { label, spoken, dueAt, problem: rescheduleProblem(job, dueAt, now) };
  });
}

/** Times counted from now, for the editor. The chips on a reservation count from its own time instead. */
export function quickTimes(job: TimedRow, now: number): DelayChoice[] {
  const { earliestMinute } = rescheduleWindow(job.resetAt, now);
  const at = (label: string, spoken: string, time: number): DelayChoice => {
    const dueAt = new Date(time).toISOString();
    return { label, spoken, dueAt, problem: rescheduleProblem(job, dueAt, now) };
  };
  const reset = job.resetAt && Date.parse(job.resetAt) > now
    ? [at("At reset", "When the limit resets", earliestMinute)] : [];
  return [...reset, ...[1, 2, 5].map((hours) =>
    at(`In ${hours}h`, `In ${hours} hour${hours === 1 ? "" : "s"}`, wholeMinuteAtOrAfter(now + hours * 3_600_000)))];
}
