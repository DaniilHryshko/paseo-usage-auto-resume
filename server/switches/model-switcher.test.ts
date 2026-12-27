import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ModelTarget } from "../../shared/model-switch";
import { DEFAULT_PROVIDER_SETTINGS, DEFAULT_RESUME_SETTINGS, type ProviderSettings } from "../../shared/settings";
import { unknownCheck, type SubscriptionCheck } from "../accounts/quota";
import type { AgentRead, Paseo } from "../paseo/paseo";
import type { PaseoAgent } from "../paseo/paseo-types";
import type { HistoryRecord } from "../reservations/history";
import { createModelSwitcher } from "./model-switcher";
import { createSwitchStore } from "./switch-store";

const START = Date.parse("2026-12-27T01:00:00.000Z");
const RESET = "2026-12-27T04:18:00.000Z";
const DUE = "2026-12-27T04:20:00.000Z";
const OPUS: ModelTarget = { provider: "claude", model: "opus", modeId: "bypassPermissions", thinkingOptionId: "medium" };
const ready: SubscriptionCheck = { auth: "subscription", status: "ready" };
const limited: SubscriptionCheck = { auth: "subscription", status: "limited", windows: [{ id: "five_hour", usedPct: 100, resetAt: RESET }] };

async function setup(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "switches-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  const world = {
    now: START,
    check: limited as SubscriptionCheck,
    settings: DEFAULT_PROVIDER_SETTINGS as ProviderSettings | null,
    agent: {
      id: "a", provider: "codex", model: "astra", status: "idle", cwd: "/w", title: "Orchestrator", workspaceId: "w",
      currentModeId: "auto-review", pendingPermissions: [], lastUserMessageAt: null, labels: {},
    } as unknown as PaseoAgent,
    fail: null as Error | null,
    moves: [] as Array<[string, ModelTarget, string?]>,
    sent: [] as string[],
    history: [] as HistoryRecord[],
    checked: [] as Array<[string, string | null]>,
    onCheck: () => {},
  };
  const paseo = {
    agent: async (): Promise<AgentRead> => ({ kind: "found", agent: world.agent, project: null }),
    configuration: async () => ({ config: { providers: {} } }),
    providers: async () => ({ entries: [
      { provider: "claude", label: "Claude", status: "ready", models: [{ id: "opus", label: "Opus 5.6" }, { id: "old", label: "Old", isSelectable: false }] },
      { provider: "codex", label: "Codex", models: [{ id: "astra", label: "Astra" }, { id: "sol", label: "Sol" }] },
      { provider: "elsewhere", label: "Elsewhere", models: [{ id: "x", label: "X" }] },
    ] }),
    recentChats: async () => [world.agent],
    sendContinue: async (_id: string, text: string) => { world.sent.push(text); return { sent: true } as const; },
  } as unknown as Paseo;
  const store = createSwitchStore(directory);
  const start = () => {
    const switcher = createModelSwitcher({
      store,
      mover: {
        switchProvider: async (id, target, text) => {
          world.moves.push([id, target, text]);
          if (world.fail) throw world.fail;
          world.agent = { ...world.agent, provider: target.provider, model: target.model, status: "running" };
        },
        changeModel: async (id, target) => { world.moves.push([id, target]); world.agent = { ...world.agent, model: target.model }; },
      },
      history: { append: async (record) => { world.history.push(record); } },
      readSettings: async () => world.settings,
      readResumeSettings: async () => DEFAULT_RESUME_SETTINGS,
      readSubscription: async ({ agent }) => { world.checked.push([agent.provider, agent.model]); world.onCheck(); return world.check; },
      now: () => new Date(world.now),
    });
    switcher.attach(paseo);
    return switcher;
  };
  return { world, paseo, store, start, switcher: start(), at: (iso: string) => { world.now = Date.parse(iso); } };
}

const outcomes = (history: HistoryRecord[]) => history.map(({ outcome, reason, model }) => [outcome, reason, model]);

test("a chat on Astra goes back to Opus when the limit of Opus resets", async (t) => {
  const { world, paseo, store, switcher, at } = await setup(t);
  assert.deepEqual(await switcher.schedule(paseo, "a", OPUS, null), { saved: true, dueAt: DUE });
  assert.deepEqual(world.checked, [["claude", "opus"]], "the limit is read for the target, not for the current model");
  await switcher.tick();
  assert.equal(world.moves.length, 0);
  world.check = ready;
  at(DUE);
  await switcher.tick();
  assert.deepEqual(world.moves.map(([id, target]) => [id, target]), [["a", OPUS]]);
  assert.match(world.moves[0]![2]!, /^Continue the unfinished work/);
  assert.deepEqual(outcomes(world.history), [["continued", undefined, "Opus 5.6"]]);
  assert.deepEqual(await store.list(), []);
});

test("a running turn is not cut: the switch waits, says so, and goes ahead once the turn ended", async (t) => {
  const { world, paseo, switcher, at } = await setup(t);
  await switcher.schedule(paseo, "a", OPUS, null);
  world.check = ready;
  world.agent = { ...world.agent, status: "running" };
  at(DUE);
  await switcher.tick();
  assert.equal(world.moves.length, 0);
  assert.equal((await switcher.list(paseo)).switches[0]!.waiting, "turn");
  world.agent = { ...world.agent, status: "idle", lastUserMessageAt: DUE };
  await switcher.tick();
  assert.equal(world.moves.length, 1, "messages written meanwhile do not cancel it");
});

test("background work of the current provider gets half an hour, a request for permission holds the switch", async (t) => {
  const { world, paseo, switcher, at } = await setup(t);
  await switcher.schedule(paseo, "a", OPUS, null);
  world.check = ready;
  world.agent = { ...world.agent, pendingPermissions: [{}] as never };
  at(DUE);
  await switcher.tick();
  assert.equal((await switcher.list(paseo)).switches[0]!.waiting, "permission");
  world.agent = { ...world.agent, pendingPermissions: [], waitingOn: 1 };
  await switcher.tick();
  assert.equal(world.moves.length, 0);
  world.now += 31 * 60_000;
  await switcher.tick();
  assert.equal(world.moves.length, 1);
});

test("a target that is still limited or cannot be verified moves the switch and sends nothing", async (t) => {
  const { world, paseo, switcher, at } = await setup(t);
  await switcher.schedule(paseo, "a", OPUS, new Date(START + 60_000).toISOString());
  world.now += 60_000;
  await switcher.tick();
  assert.equal((await switcher.list(paseo)).switches[0]!.dueAt, DUE);
  world.check = unknownCheck();
  at(DUE);
  await switcher.tick();
  const [row] = (await switcher.list(paseo)).switches;
  assert.deepEqual([row!.dueAt, row!.waiting], ["2026-12-27T04:35:00.000Z", "auth"]);
  assert.equal(world.moves.length, 0);
});

test("API billing is refused when the switch is made and again when it is due", async (t) => {
  const { world, paseo, switcher, at } = await setup(t);
  await switcher.schedule(paseo, "a", OPUS, null);
  world.check = { auth: "api", status: "unknown" };
  assert.deepEqual(await switcher.schedule(paseo, "a", OPUS, null), { saved: false, reason: "api" });
  at(DUE);
  await switcher.tick();
  assert.deepEqual([world.moves.length, outcomes(world.history)], [0, [["canceled", "api_route", "Opus 5.6"]]]);
});

test("a chat that is already on the target, archived, or whose provider was turned off is dropped", async (t) => {
  for (const [reason, change] of [
    ["already_on_model", { provider: "claude", model: "opus" }], ["archived", { archivedAt: DUE }], ["provider_off", {}],
  ] as const) {
    const { world, paseo, switcher, at } = await setup(t);
    await switcher.schedule(paseo, "a", OPUS, null);
    world.agent = { ...world.agent, ...change };
    if (reason === "provider_off") world.settings = { ...DEFAULT_PROVIDER_SETTINGS, disabledProviders: ["claude"] };
    at(DUE);
    await switcher.tick();
    assert.deepEqual([world.moves.length, outcomes(world.history)], [0, [["canceled", reason, "Opus 5.6"]]]);
    t.mock.restoreAll();
  }
});

test("another model of the same provider is set first and then continued", async (t) => {
  const { world, paseo, switcher } = await setup(t);
  world.check = ready;
  const sol: ModelTarget = { provider: "codex", model: "sol", modeId: null, thinkingOptionId: null };
  await switcher.schedule(paseo, "a", sol, null);
  await switcher.tick();
  assert.deepEqual([world.moves, world.sent.length, world.agent.model], [[["a", sol]], 1, "sol"]);
});

test("a failed switch is tried three times, five minutes apart", async (t) => {
  const { world, paseo, store, switcher } = await setup(t);
  world.check = ready;
  world.fail = new Error("provider is not available");
  await switcher.schedule(paseo, "a", OPUS, null);
  await switcher.tick();
  const [row] = await store.list();
  assert.deepEqual([row!.state, row!.failures, row!.dueAt], ["pending", 1, new Date(START + 5 * 60_000).toISOString()]);
  for (let count = 0; count < 2; count += 1) { world.now += 5 * 60_000; await switcher.tick(); }
  assert.deepEqual([world.moves.length, outcomes(world.history)], [3, [["send_failed", undefined, "Opus 5.6"]]]);
});

test("a switch whose answer was lost counts by what the chat does, and is not sent twice", async (t) => {
  const { world, paseo, switcher } = await setup(t);
  world.check = ready;
  world.fail = new Error("timeout");
  world.onCheck = () => {};
  await switcher.schedule(paseo, "a", OPUS, null);
  await switcher.tick();
  world.agent = { ...world.agent, provider: "claude", model: "opus", status: "running" };
  world.now += 5 * 60_000;
  await switcher.tick();
  assert.deepEqual([world.moves.length, outcomes(world.history)], [1, [["canceled", "already_on_model", "Opus 5.6"]]]);
});

test("a switch cut off by a restart is taken up again", async (t) => {
  const { world, paseo, store, switcher, start } = await setup(t);
  await switcher.schedule(paseo, "a", OPUS, null);
  await switcher.tick();
  await store.update("a", (row) => ({ next: { ...row!, state: "sending" }, result: undefined }));
  world.check = ready;
  world.now = Date.parse(DUE);
  await start().tick();
  assert.equal(world.moves.length, 1);
});

test("a switch canceled during the usage check is not sent", async (t) => {
  const { world, paseo, store, switcher, at } = await setup(t);
  await switcher.schedule(paseo, "a", OPUS, null);
  const [row] = await store.list();
  world.check = ready;
  at(DUE);
  let canceled: Promise<boolean> | undefined;
  world.onCheck = () => { canceled = switcher.cancel("a", row!.id); };
  await switcher.tick();
  assert.deepEqual([await canceled, world.moves.length], [true, 0]);
});

test("a chat that left a limited model is offered the way back, with the mode and thinking it had", async (t) => {
  const { world, paseo, switcher, at } = await setup(t);
  const onOpus = { ...world.agent, provider: "claude", model: "opus", currentModeId: "bypassPermissions", thinkingOptionId: "medium" };
  await switcher.limitStopped(onOpus, RESET);
  const offered = async () => (await switcher.list(paseo)).offers.map(({ target, resetAt }) => [target, resetAt]);
  const astra = world.agent;
  world.agent = onOpus;
  assert.deepEqual(await offered(), [], "nothing to return to while it is still there");
  world.agent = astra;
  assert.deepEqual(await offered(), [[OPUS, RESET]]);
  world.now += 60_000;
  await switcher.limitStopped(astra, "2026-12-27T09:00:00.000Z");
  assert.deepEqual(await offered(), [[OPUS, RESET]], "Astra at its own limit still goes back to Opus");
  world.agent = onOpus;
  assert.deepEqual(await offered(), [], "and Opus is not asked to go back to Astra");
  world.agent = astra;
  at("2026-12-27T01:05:00.000Z");
  world.check = unknownCheck();
  assert.deepEqual(await switcher.schedule(paseo, "a", OPUS, null), { saved: true, dueAt: DUE }, "the notice's reset stands in for an unreadable limit");
  assert.deepEqual(await offered(), [], "a scheduled chat needs no offer");
});

test("the choices are selectable models of providers whose limits can be checked", async (t) => {
  const { world, paseo, switcher } = await setup(t);
  const choices = await switcher.choices(paseo);
  assert.deepEqual(choices.providers.map(({ id, models }) => [id, models.map((model) => model.id)]), [["claude", ["opus"]], ["codex", ["astra", "sol"]]]);
  assert.deepEqual(choices.chats, [{ agentId: "a", title: "Orchestrator", provider: "codex", model: "astra" }]);
  world.settings = { ...DEFAULT_PROVIDER_SETTINGS, disabledProviders: ["codex"] };
  assert.deepEqual((await switcher.choices(paseo)).providers.map(({ id }) => id), ["claude"]);
});

test("the current model, a subagent and a time beyond a week are refused", async (t) => {
  const { world, paseo, switcher } = await setup(t);
  const refused = async (target: ModelTarget, dueAt: string | null = null) => {
    const result = await switcher.schedule(paseo, "a", target, dueAt);
    return result.saved ? null : result.reason;
  };
  assert.equal(await refused({ ...OPUS, provider: "codex", model: "astra" }), "current");
  assert.equal(await refused(OPUS, "2027-02-01T00:00:00.000Z"), "too_late");
  world.agent = { ...world.agent, labels: { "paseo.parent-agent-id": "p" } };
  assert.equal(await refused(OPUS), "subagent");
});
