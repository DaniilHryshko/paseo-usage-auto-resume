import type { ScheduledJob } from "../../shared/rpc";
import { clockLabel, dayLabel, dayOffset } from "./local-time";
import { rescheduleWindow } from "../../shared/schedule";
import { rescheduleProblem, type TimedRow } from "./reservation-time";

export type EditorKind = "time" | "note";

export interface TimeEntry {
  text: string;
  day: number;
  /** The user chose this day, so a new time must not move it. */
  dayChosen?: boolean;
}

export interface TimeDraft {
  start: TimeEntry & { openedAt: number };
  entry: TimeEntry;
}

type TimeSave = { kind: "stay" } | { kind: "close" } | { kind: "move"; dueAt: string };

interface TimeField {
  choices: readonly { offset: number; label: string }[];
  feedback: { kind: "problem"; message: string } | { kind: "time"; dueAt: string };
  disabled: boolean;
  save(): TimeSave;
}

export interface EditSession {
  opened: object;
  agentId: string;
  reservation: string;
  kind: EditorKind;
  pin: string;
  draft: string;
  initial: string;
  time: TimeDraft | null;
  saving: boolean;
  problem: string | null;
}

export type EditEvent =
  | { type: "open"; kind: EditorKind; job: ScheduledJob; now: number }
  | { type: "type"; text: string }
  | { type: "set-time"; entry: TimeEntry }
  | { type: "save" }
  | { type: "saved"; opened: object }
  | { type: "refused"; opened: object; problem: string }
  | { type: "failed"; opened: object; problem: string }
  | { type: "cancel" }
  | { type: "escape" }
  | { type: "moved"; reservation: string }
  | { type: "sync"; jobs: readonly ScheduledJob[] };

export function openEditor(kind: EditorKind, job: ScheduledJob): EditEvent {
  return { type: "open", kind, job, now: Date.now() };
}

export function editSession(state: EditSession | null, event: EditEvent): EditSession | null {
  switch (event.type) {
    case "open": {
      const { kind, job, now } = event;
      if (job.sending || (state && (kind === "note" || state.kind === "note"))) return state;
      const note = kind === "note" ? job.note ?? "" : "";
      const time = kind === "time" ? timeDraft(job, now) : null;
      return { opened: {}, agentId: job.agentId, reservation: job.id, kind, pin: job.dueAt, draft: note, initial: note, time, saving: false, problem: null };
    }
    case "type":
      return state?.kind === "note" && !state.saving ? { ...state, draft: event.text } : state;
    case "set-time":
      return state?.kind === "time" && state.time ? { ...state, time: { ...state.time, entry: event.entry } } : state;
    case "save":
      return state?.kind === "note" ? { ...state, saving: true, problem: null } : state;
    case "saved":
      return ownSave(state, event.opened) ? null : state;
    case "refused":
      return ownSave(state, event.opened) ? { ...state!, saving: false, problem: event.problem } : state;
    case "failed":
      return ownSave(state, event.opened) ? { ...state!, saving: false, problem: event.problem } : state;
    case "cancel":
      return state?.saving ? state : null;
    case "moved":
      return state?.kind === "time" && state.reservation === event.reservation ? null : state;
    case "escape":
      return state?.kind === "note" && !state.saving && state.draft.trim() === state.initial ? null : state;
    case "sync":
      return synced(state, event.jobs);
  }
}

const ownSave = (state: EditSession | null, opened: object) => state?.kind === "note" && state.saving && state.opened === opened;

export function synced(state: EditSession | null, jobs: readonly ScheduledJob[]): EditSession | null {
  if (!state) return state;
  const job = jobs.find((entry) => entry.agentId === state.agentId);
  if (!job || job.id !== state.reservation) return null;
  if (state.kind === "time" && (job.dueAt !== state.pin || job.sending)) return null;
  return state;
}

export function editorLocks(state: EditSession | null): { time: boolean; note: boolean } {
  return { time: state?.kind === "note", note: state !== null };
}

function dayChoices(dueAt: string, openedAt: number, chosen: number): readonly { offset: number; label: string }[] {
  const choices = [
    { offset: 0, label: "Today" },
    { offset: 1, label: "Tomorrow" },
  ];
  const later = [...new Set([dayOffset(dueAt, openedAt), chosen])].filter((offset) => offset > 1).sort((left, right) => left - right);
  return [...choices, ...later.map((offset) => ({ offset, label: dayLabel(timeOnDay(12, 0, offset, openedAt), openedAt) }))];
}

/**
 * Writes the zero and the colon while the user types only digits: 5, 2, 0 becomes 05:20 and 1, 7, 3, 0 becomes 17:30.
 * After a separator the hour is taken as complete, so "1 20" is 01:20.
 */
export function maskTime(text: string): string {
  const split = /^\s*(\d{1,2})[\s:.,-]+(\d*)$/.exec(text);
  if (split) return `${split[1]!.padStart(2, "0")}:${split[2]!.slice(0, 2)}`;
  const digits = text.replace(/\D/g, "").slice(0, 4);
  if (digits.length < 2) return digits;
  // No hour is above 23, so the second digit already belongs to the minutes.
  if (Number(digits.slice(0, 2)) > 23) return `0${digits[0]}:${digits.slice(1, 3)}`;
  return digits.length === 2 ? digits : `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

/** Reads "5", "17", "520", "0520", "5:20", "5.20" and "5 20", so that a time can be typed on a number pad. */
export function parseTime(text: string): { hours: number; minutes: number } | null {
  const match = /^\s*(\d{1,2})(?:[\s:.,-]*(\d{2}))?\s*$/.exec(text);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

function timeOnDay(hours: number, minutes: number, offset: number, openedAt: number): string {
  const date = new Date(openedAt);
  date.setDate(date.getDate() + offset);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
}

export function timeDraft(job: TimedRow, now: number): TimeDraft {
  const start = timeEditorStart(job, now);
  return { start, entry: { text: start.text, day: start.day } };
}

const LAST_DAY = 7;

/** The entry for a new time. Unless the user chose a day, it is the first day on which that time is allowed. */
export function entryAt(time: TimeDraft, job: TimedRow, text: string): TimeEntry {
  const entry = { ...time.entry, text };
  const typed = parseTime(text);
  if (entry.dayChosen || !typed) return entry;
  if (text === time.start.text) return { ...entry, day: time.start.day };
  const { openedAt } = time.start;
  const { earliest } = rescheduleWindow(job.resetAt, openedAt);
  for (let day = 0; day <= LAST_DAY; day += 1) {
    if (Date.parse(timeOnDay(typed.hours, typed.minutes, day, openedAt)) >= earliest) return { ...entry, day };
  }
  return entry;
}

function timeEditorStart(job: TimedRow, now: number): TimeEntry & { openedAt: number } {
  return { text: clockLabel(job.dueAt), day: Math.max(0, dayOffset(job.dueAt, now)), openedAt: now };
}

type EntryCheck =
  | { kind: "unchanged"; dueAt: string }
  | { kind: "move"; dueAt: string }
  | { kind: "problem"; message: string };

/**
 * An entry the user did not change must return `job.dueAt`: the field has no seconds, so a time computed from the entry
 * could differ from it and move the reservation.
 */
function checkTime(time: TimeDraft, job: TimedRow, now: number): EntryCheck {
  const typed = parseTime(time.entry.text);
  if (!typed) return { kind: "problem", message: "Enter a time like 5, 520 or 17:30." };
  const opened = parseTime(time.start.text);
  if (opened && time.entry.day === time.start.day && typed.hours === opened.hours && typed.minutes === opened.minutes) {
    return { kind: "unchanged", dueAt: job.dueAt };
  }
  const dueAt = timeOnDay(typed.hours, typed.minutes, time.entry.day, time.start.openedAt);
  const problem = rescheduleProblem(job, dueAt, now);
  return problem ? { kind: "problem", message: problem } : { kind: "move", dueAt };
}

export function readTimeField(time: TimeDraft, job: TimedRow, locked: boolean): TimeField {
  const check = checkTime(time, job, Date.now());
  const feedback: TimeField["feedback"] = check.kind === "problem"
    ? { kind: "problem", message: check.message }
    : { kind: "time", dueAt: check.dueAt };
  const disabled = locked || check.kind === "problem";
  return {
    choices: dayChoices(job.dueAt, time.start.openedAt, time.entry.day),
    feedback,
    disabled,
    save() {
      if (disabled) return { kind: "stay" };
      // `check` must not be reused here: an entry that was valid when the field was drawn may have become too early
      // since.
      const fresh = checkTime(time, job, Date.now());
      if (fresh.kind === "problem") return { kind: "stay" };
      return fresh.kind === "unchanged" ? { kind: "close" } : { kind: "move", dueAt: fresh.dueAt };
    },
  };
}
