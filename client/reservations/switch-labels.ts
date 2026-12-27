import type { LimitedModel, ModelLimit, ModelTarget, ScheduledSwitch, SwitchChat, SwitchProvider, SwitchRefusal, SwitchSaved } from "../../shared/model-switch";
import { GRACE_MS, wholeMinuteAtOrAfter } from "../../shared/schedule";
import { clockLabel, relativeLabel, shortDay } from "./local-time";

const dayAndTime = (iso: string, now: number) => [shortDay(iso, now), clockLabel(iso)].filter(Boolean).join(" ");
const afterReset = (resetAt: string) => new Date(Date.parse(resetAt) + GRACE_MS).toISOString();

/** Paseo's composer pill is narrow, so these labels must stay short. */
export function switchPillLabel(entry: ScheduledSwitch, now: number): string {
  if (entry.sending) return `${entry.modelLabel}…`;
  return entry.waiting === "turn" ? `${entry.modelLabel} next` : `${entry.modelLabel} ${dayAndTime(entry.dueAt, now)}`;
}

export type ModelId = Pick<ModelTarget, "provider" | "model">;

export const sameModel = (left: ModelId | null | undefined, right: ModelId | null | undefined): boolean =>
  !!left && !!right && left.provider === right.provider && left.model === right.model;

export interface PickGroup<Id> {
  title: string;
  options: { key: string; id: Id; label: string; hint?: string; active: boolean }[];
}

/** The list of models. Those at their limit come first, because the user waits for one of them. */
export function modelGroups(
  providers: readonly SwitchProvider[], limited: readonly LimitedModel[], chosen: ModelId | null, hidden: ModelId | null, now: number,
): PickGroup<ModelId>[] {
  const option = (id: ModelId, label: string, hint?: string) => ({ key: `${id.provider}/${id.model}`, id, label, hint, active: sameModel(id, chosen) });
  const offered = limited.filter((entry) => !sameModel(entry, hidden) && providers.some(({ id, models }) => id === entry.provider && models.some((model) => model.id === entry.model)));
  const groups = [
    { title: "At the limit now", options: offered.map(({ provider, model, modelLabel, resetAt }) => option({ provider, model }, modelLabel, `resets ${dayAndTime(resetAt, now)}`)) },
    ...providers.map((provider) => ({
      title: provider.label,
      options: provider.models.map((model) => option({ provider: provider.id, model: model.id }, model.label))
        .filter(({ id }) => !sameModel(id, hidden) && !offered.some((entry) => sameModel(entry, id))),
    })),
  ];
  return groups.filter((group) => group.options.length > 0);
}

/** The model a chat most likely waits for: one it was on itself, otherwise the one that resets first. */
export function suggestedModel(limited: readonly LimitedModel[], chat: SwitchChat | undefined): ModelId | null {
  const others = limited.filter((entry) => !sameModel(entry, chat && { provider: chat.provider, model: chat.model ?? "" }));
  const own = chat?.left.find((target) => others.some((entry) => sameModel(entry, target)));
  const found = own ?? others[0];
  return found ? { provider: found.provider, model: found.model } : null;
}

const UNKNOWN_RECHECK_MS = 15 * 60_000;

/** Two minutes after the reset, or now when the model is available. */
export function proposedTime(limit: ModelLimit, now: number): string {
  if (limit.resetAt) return afterReset(limit.resetAt);
  return new Date(wholeMinuteAtOrAfter(limit.status === "ready" ? now : now + UNKNOWN_RECHECK_MS)).toISOString();
}

export function switchStateLine(entry: ScheduledSwitch, now: number): string {
  if (entry.sending) return "Switching…";
  switch (entry.waiting) {
    case "turn": return "Switches when the current turn ends";
    case "permission": return "Waits until you answer the agent’s request";
    case "auth": return `Couldn’t verify the account. Checks again ${relativeLabel(entry.dueAt, now)}`;
    case "usage": return `Couldn’t read the reset time. Checks again ${relativeLabel(entry.dueAt, now)}`;
    default: return `Switches and continues ${relativeLabel(entry.dueAt, now)}`;
  }
}

export function limitLine(limit: ModelLimit | undefined, now: number): string {
  if (!limit) return "Checking the limit…";
  switch (limit.status) {
    case "ready": return "Available now";
    case "limited": return limit.resetAt ? `Limit resets at ${dayAndTime(limit.resetAt, now)} (${relativeLabel(limit.resetAt, now)})` : "At its limit, reset time unknown";
    case "unknown": return "Couldn’t read the limit. It is checked every 15 minutes";
    case "api": return "Runs on API billing, which is never used automatically";
  }
}

/** `limit` is null when the user set the time, which is then in the field above the button. */
export function confirmLabel(modelLabel: string, limit: ModelLimit | null, now: number): string {
  if (!limit) return `Continue on ${modelLabel}`;
  if (limit.status === "ready") return `Continue on ${modelLabel} now`;
  if (limit.resetAt) return `Continue on ${modelLabel} at ${dayAndTime(afterReset(limit.resetAt), now)}`;
  return `Continue on ${modelLabel} when it’s available`;
}

const REFUSALS: Record<SwitchRefusal, string> = {
  current: "This chat already runs on that model.",
  missing: "This chat no longer exists or is archived.",
  subagent: "A subagent is managed by its parent agent.",
  provider_off: "Automatic resume is turned off for this provider in the plugin’s settings.",
  api: "This model runs on API billing, which is never used automatically.",
  sending: "This chat is being switched right now.",
  too_late: "Pick a time within 7 days.",
  changed: "This switch already ran or changed.",
};

export function assertSaved(result: SwitchSaved): void {
  if (!result.saved) throw new Error(REFUSALS[result.reason]);
}

/**
 * The settings for a newly picked model. The chat gets back the mode it had on this provider, and keeps its mode within
 * the provider it is on. Another provider starts in its own default mode, because modes grant different permissions and
 * must not be carried over silently.
 */
export function targetFor(provider: SwitchProvider, modelId: string, chat: Pick<SwitchChat, "provider" | "left"> | null): ModelTarget {
  const model = provider.models.find(({ id }) => id === modelId);
  const left = chat?.left.filter((target) => target.provider === provider.id) ?? [];
  const known = left.find((target) => target.model === modelId) ?? left[0];
  const thinking = model?.thinking.some(({ id }) => id === known?.thinkingOptionId) ? known!.thinkingOptionId : model?.defaultThinking ?? null;
  const modeId = chat?.provider === provider.id ? null : known?.modeId ?? provider.defaultMode;
  return { provider: provider.id, model: modelId, modeId, thinkingOptionId: thinking };
}
