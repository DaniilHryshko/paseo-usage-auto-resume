import type { ModelLimit, ModelTarget, ScheduledSwitch, SwitchOffer, SwitchProvider, SwitchRefusal, SwitchSaved } from "../../shared/model-switch";
import { GRACE_MS } from "../../shared/schedule";
import { clockLabel, relativeLabel, shortDay } from "./local-time";

const dayAndTime = (iso: string, now: number) => [shortDay(iso, now), clockLabel(iso)].filter(Boolean).join(" ");
const afterReset = (resetAt: string) => new Date(Date.parse(resetAt) + GRACE_MS).toISOString();

/** Paseo's composer pill is narrow, so these labels must stay short. */
export function switchPillLabel(entry: ScheduledSwitch, now: number): string {
  if (entry.sending) return `${entry.modelLabel}…`;
  return entry.waiting === "turn" ? `${entry.modelLabel} next` : `${entry.modelLabel} ${dayAndTime(entry.dueAt, now)}`;
}

export function offerPillLabel(offer: SwitchOffer): string {
  return `Back to ${offer.modelLabel}?`;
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

export function confirmLabel(modelLabel: string, limit: ModelLimit | undefined, now: number): string {
  if (limit?.status === "ready") return `Continue on ${modelLabel} now`;
  if (limit?.resetAt) return `Continue on ${modelLabel} at ${dayAndTime(afterReset(limit.resetAt), now)}`;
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
 * The settings for a newly picked model. The mode the chat had on this provider is kept; another provider starts in its
 * own default mode, because modes grant different permissions and must not be carried over silently.
 */
export function targetFor(provider: SwitchProvider, modelId: string, previous: ModelTarget | null): ModelTarget {
  const model = provider.models.find(({ id }) => id === modelId);
  const same = previous?.provider === provider.id ? previous : null;
  const thinking = same?.thinkingOptionId && model?.thinking.some(({ id }) => id === same.thinkingOptionId) ? same.thinkingOptionId : model?.defaultThinking ?? null;
  return { provider: provider.id, model: modelId, modeId: same?.modeId ?? provider.defaultMode, thinkingOptionId: thinking };
}
