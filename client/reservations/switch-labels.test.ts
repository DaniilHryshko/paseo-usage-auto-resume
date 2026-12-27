import assert from "node:assert/strict";
import { test } from "node:test";
import type { ScheduledSwitch, SwitchProvider } from "../../shared/model-switch";
import { confirmLabel, limitLine, switchPillLabel, switchStateLine, targetFor } from "./switch-labels";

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
  const before = { provider: "claude", model: "opus", modeId: "bypass", thinkingOptionId: "high" };
  assert.deepEqual(targetFor(claude, "haiku", before), { provider: "claude", model: "haiku", modeId: "bypass", thinkingOptionId: null });
  assert.deepEqual(targetFor(claude, "opus", { ...before, provider: "codex" }), { provider: "claude", model: "opus", modeId: "auto", thinkingOptionId: null });
});
