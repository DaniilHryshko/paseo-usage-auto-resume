import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelTarget, ScheduledSwitch, SwitchProvider } from "../../shared/model-switch";
import { confirmLabel, limitLine, modelGroups, proposedTime, suggestedModel, switchPillLabel, switchStateLine, targetFor } from "./switch-labels";

const NOW = new Date(2026, 11, 27, 1, 0).getTime();
const at = (day: number, hours: number, minutes: number) => new Date(2026, 11, day, hours, minutes).toISOString();
const entry: ScheduledSwitch = {
  id: "s", agentId: "a", target: { provider: "claude", model: "opus", modeId: null, thinkingOptionId: null }, modelLabel: "Opus 5.6", providerLabel: "Claude",
  resetAt: at(27, 5, 18), dueAt: at(27, 5, 20), sending: false, title: null, workspaceId: "w", projectName: null, workspaceName: null,
};

test("the pill and the state line name the model and what it waits for", () => {
  assert.equal(switchPillLabel(entry, NOW), "Opus 5.6 05:20");
  assert.equal(switchPillLabel({ ...entry, dueAt: at(28, 5, 20) }, NOW), "Opus 5.6 Tmr 05:20");
  assert.equal(switchPillLabel({ ...entry, waiting: "turn" }, NOW), "Opus 5.6 next");
  assert.equal(switchStateLine(entry, NOW), "Switches and continues in 4h 20m");
  assert.equal(switchStateLine({ ...entry, waiting: "turn" }, NOW), "Switches when the current turn ends");
});

test("the button says when the chat continues", () => {
  assert.equal(limitLine({ status: "limited", resetAt: at(27, 5, 18) }, NOW), "Limit resets at 05:18 (in 4h 18m)");
  assert.equal(confirmLabel("Opus 5.6", { status: "limited", resetAt: at(27, 5, 18) }, NOW), "Continue on Opus 5.6 at 05:20");
  assert.equal(confirmLabel("Opus 5.6", { status: "ready", resetAt: null }, NOW), "Continue on Opus 5.6 now");
  assert.equal(confirmLabel("Opus 5.6", { status: "unknown", resetAt: null }, NOW), "Continue on Opus 5.6 when it’s available");
});

test("a picked model keeps the mode of its own provider only", () => {
  const claude: SwitchProvider = {
    id: "claude", label: "Claude", modes: [{ id: "auto", label: "Auto" }, { id: "bypass", label: "Bypass" }], defaultMode: "auto",
    models: [{ id: "opus", label: "Opus", thinking: [{ id: "high", label: "High" }], defaultThinking: null }, { id: "haiku", label: "Haiku", thinking: [], defaultThinking: null }],
  };
  const left = [{ provider: "claude", model: "opus", modeId: "bypass", thinkingOptionId: "high" }];
  assert.deepEqual(targetFor(claude, "opus", { provider: "codex", left }), left[0], "the chat gets back what it had");
  assert.deepEqual(targetFor(claude, "haiku", { provider: "codex", left }), { provider: "claude", model: "haiku", modeId: "bypass", thinkingOptionId: null });
  assert.deepEqual(targetFor(claude, "opus", { provider: "codex", left: [] }), { provider: "claude", model: "opus", modeId: "auto", thinkingOptionId: null });
  assert.equal(targetFor(claude, "haiku", { provider: "claude", left: [] }).modeId, null, "within a provider the mode is not touched");
});

const models = (...ids: string[]) => ids.map((id) => ({ id, label: id.toUpperCase(), thinking: [], defaultThinking: null }));
const providers: SwitchProvider[] = [
  { id: "claude", label: "Claude", modes: [], defaultMode: null, models: models("opus", "haiku") },
  { id: "codex", label: "Codex", modes: [], defaultMode: null, models: models("astra", "sol") },
];
const limited = [
  { provider: "claude", model: "opus", modelLabel: "OPUS", resetAt: at(27, 2, 30) },
  { provider: "codex", model: "astra", modelLabel: "ASTRA", resetAt: at(27, 5, 0) },
];

test("models at their limit head the list with their reset, and are not repeated", () => {
  const shown = modelGroups(providers, limited, { provider: "codex", model: "astra" }, null, NOW)
    .map(({ title, options }) => [title, ...options.map(({ id, hint, active }) => `${id.model}${hint ? ` ${hint}` : ""}${active ? " *" : ""}`)]);
  assert.deepEqual(shown, [["At the limit now", "opus resets 02:30", "astra resets 05:00 *"], ["Claude", "haiku"], ["Codex", "sol"]]);
  assert.deepEqual(modelGroups(providers, [], null, { provider: "codex", model: "astra" }, NOW).map(({ options }) => options.length), [2, 1]);
});

test("the suggestion is a model the chat was on, otherwise the first to reset, never the current one", () => {
  const chat = { agentId: "a", title: null, provider: "codex", model: "sol", left: [] as ModelTarget[] };
  assert.equal(suggestedModel(limited, chat)?.model, "opus");
  assert.equal(suggestedModel(limited, { ...chat, left: [{ provider: "codex", model: "astra", modeId: null, thinkingOptionId: null }] })?.model, "astra");
  assert.equal(suggestedModel(limited, { ...chat, provider: "claude", model: "opus" })?.model, "astra");
  assert.equal(suggestedModel([], chat), null);
});

test("the proposed time is two minutes after the reset of the chosen model", () => {
  assert.equal(proposedTime({ status: "limited", resetAt: at(27, 2, 30) }, NOW), at(27, 2, 32));
  assert.equal(proposedTime({ status: "ready", resetAt: null }, NOW), at(27, 1, 0));
  assert.equal(proposedTime({ status: "unknown", resetAt: null }, NOW), at(27, 1, 15));
});
