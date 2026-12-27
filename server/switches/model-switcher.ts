import type { HistoryReason } from "../../shared/rpc";
import type { LimitedModel, ModelLimit, ModelTarget, ScheduledSwitch, SwitchChat, SwitchProvider, SwitchRefusal, SwitchSaved } from "../../shared/model-switch";
import { MAX_AHEAD_MS } from "../../shared/schedule";
import { isProviderOn, type ProviderSettings, type ResumeSettings } from "../../shared/settings";
import type { SubscriptionReader } from "../accounts/account-request";
import { cliFor } from "../accounts/provider-config";
import { usageHold } from "../accounts/quota";
import { isConnectionClosed } from "../paseo/connection";
import type { Paseo, ProviderEntry } from "../paseo/paseo";
import { titleOf, type PaseoAgent } from "../paseo/paseo-types";
import { isSubagent } from "../paseo/subagent";
import { continuePrompt } from "../reservations/continue-prompt";
import { inTurn } from "../reservations/decisions";
import type { HistoryRecord } from "../reservations/history";
import { dueFor } from "../reservations/reservation";
import type { ModelMover } from "./local-daemon";
import type { LimitedRow, SwitchRow, SwitchStore } from "./switch-store";

const FAILURE_RETRY_MS = 5 * 60_000;
const MAX_FAILURES = 3;
/** Switching ends the background work of the provider that is left, so it is given this long to finish. */
const BACKGROUND_WORK_WAIT_MS = 30 * 60_000;
/** The settings a conversation had on a model are kept this long after its limit reset. */
const REMEMBER_MS = 12 * 3_600_000;
const PROBE_MS = 5 * 60_000;

type Checked = { limit: ModelLimit; waiting?: "auth" | "usage" };

type Gate =
  | { kind: "go"; agent: PaseoAgent }
  | { kind: "later" }
  | { kind: "wait"; waiting: "turn" | "permission" }
  | { kind: "drop"; reason: HistoryReason; agent: PaseoAgent | null };

const modelOf = (agent: PaseoAgent): string | null => agent.model || agent.runtimeInfo?.model || null;

const isOn = (agent: PaseoAgent, target: Pick<ModelTarget, "provider" | "model">): boolean =>
  agent.provider === target.provider && modelOf(agent) === target.model;

export function createModelSwitcher(deps: {
  store: SwitchStore;
  mover: ModelMover;
  history: { append(record: HistoryRecord): Promise<void> };
  readSettings: () => Promise<ProviderSettings | null>;
  readResumeSettings: () => Promise<ResumeSettings | null>;
  readSubscription: SubscriptionReader;
  onChange?: () => void;
  /** Called when a conversation got a switch, and when a switch ended without continuing it. */
  onOwned?: (agentId: string, owned: boolean) => Promise<void>;
  now?: () => Date;
}) {
  const { store, mover, history, readSettings, readSubscription } = deps;
  const now = deps.now ?? (() => new Date());
  const log = (message: string) => console.log(`[usage-auto-resume] ${message}`);
  let attached: Paseo | null = null;
  let running: Promise<void> | null = null;
  const probed = new Map<string, { model: string; at: string; resetAt: string | null }>();
  let probing: Promise<void> | null = null;
  let probedAt = 0;
  let active = true;
  const owned = async (agentId: string, value: boolean) => {
    try { await deps.onOwned?.(agentId, value); } catch (error) { console.error("[usage-auto-resume] could not update the reservation of a switched chat", String(error)); }
  };

  const catalog = async (paseo: Paseo) => new Map((await paseo.providers()).entries.map((entry) => [entry.provider, entry]));

  const labelsOf = (entries: ReadonlyMap<string, ProviderEntry>, { provider, model }: Pick<ModelTarget, "provider" | "model">) => {
    const entry = entries.get(provider);
    return {
      providerLabel: entry?.label?.trim() || provider,
      modelLabel: entry?.models?.find(({ id }) => id === model)?.label || model,
    };
  };

  async function readLimit(paseo: Paseo, agent: PaseoAgent, target: Pick<ModelTarget, "provider" | "model">, settings: ProviderSettings): Promise<Checked> {
    const source = cliFor((await paseo.configuration()).config, target.provider);
    if (!source) return { limit: { status: "unknown", resetAt: null }, waiting: "auth" };
    // The reader takes provider and model from the agent. The session's own route is left out: it belongs to the
    // provider the conversation is on now, not to the target.
    const subject: PaseoAgent = { ...agent, provider: target.provider, model: target.model, runtimeInfo: undefined };
    const at = now();
    const check = await readSubscription({ paseo, agent: subject, source, at, mode: "usage", trustedGateways: settings.trustedGateways });
    if (check.auth === "api") return { limit: { status: "api", resetAt: null } };
    const hold = usageHold(check, at);
    switch (hold.kind) {
      case "ready": return { limit: { status: "ready", resetAt: null } };
      case "used_up": return { limit: { status: "limited", resetAt: hold.renews?.toISOString() ?? null } };
      case "unverified": return { limit: { status: "unknown", resetAt: null }, waiting: hold.waiting };
    }
  }

  /** The reset a limit notice named for this model in any conversation. The limit belongs to the account, not the conversation. */
  async function noticedReset(target: Pick<ModelTarget, "provider" | "model">): Promise<string | null> {
    const resets = (await store.limited())
      .filter((row) => row.target.provider === target.provider && row.target.model === target.model && row.resetAt && Date.parse(row.resetAt) > now().getTime())
      .map((row) => row.resetAt!);
    return resets.sort().at(-1) ?? null;
  }

  async function modelLimit(paseo: Paseo, agentId: string, target: Pick<ModelTarget, "provider" | "model">): Promise<ModelLimit> {
    const unknown = async (): Promise<ModelLimit> => {
      const resetAt = await noticedReset(target);
      return { status: resetAt ? "limited" : "unknown", resetAt };
    };
    const [read, settings] = await Promise.all([paseo.agent(agentId), readSettings()]);
    if (!read.agent || !settings) return unknown();
    const { limit } = await readLimit(paseo, read.agent, target, settings);
    if (limit.status === "unknown") return unknown();
    return limit.status === "limited" && !limit.resetAt ? { ...limit, resetAt: await noticedReset(target) } : limit;
  }

  async function schedule(paseo: Paseo, agentId: string, target: ModelTarget, dueAt: string | null): Promise<SwitchSaved> {
    const refuse = (reason: SwitchRefusal): SwitchSaved => ({ saved: false, reason });
    const { agent } = await paseo.agent(agentId);
    if (!agent || agent.archivedAt) return refuse("missing");
    if (isSubagent(agent)) return refuse("subagent");
    if (isOn(agent, target)) return refuse("current");
    const settings = await readSettings();
    if (!settings || !isProviderOn(target.provider, settings)) return refuse("provider_off");
    if (dueAt && Date.parse(dueAt) > now().getTime() + MAX_AHEAD_MS) return refuse("too_late");
    const limit = await modelLimit(paseo, agentId, target);
    if (limit.status === "api") return refuse("api");
    const planned = dueAt ?? (limit.status === "ready" ? now().toISOString() : dueFor(limit.resetAt ? new Date(limit.resetAt) : null, now()));
    const { modelLabel } = labelsOf(await catalog(paseo), target);
    const saved = await store.update<SwitchSaved>(agentId, (current) => current?.state === "sending"
      ? { next: undefined, result: refuse("sending") }
      : {
          next: { id: store.newId(), agentId, target, modelLabel, resetAt: limit.resetAt, dueAt: planned, state: "pending", failures: 0 },
          result: { saved: true, dueAt: planned },
        });
    if (saved.saved) {
      log(`scheduled ${agentId} to continue on ${target.provider}/${target.model} at ${planned}`);
      await owned(agentId, true);
      void tick();
    }
    return saved;
  }

  async function move(agentId: string, id: string, dueAt: string): Promise<SwitchSaved> {
    if (Date.parse(dueAt) > now().getTime() + MAX_AHEAD_MS) return { saved: false, reason: "too_late" };
    return store.update<SwitchSaved>(agentId, (row) => {
      if (row?.id !== id) return { next: undefined, result: { saved: false, reason: "changed" } };
      if (row.state === "sending") return { next: undefined, result: { saved: false, reason: "sending" } };
      return { next: { ...row, dueAt, waiting: undefined }, result: { saved: true, dueAt } };
    });
  }

  async function cancel(agentId: string, id: string): Promise<boolean> {
    const canceled = await store.update(agentId, (row) =>
      row?.id === id && row.state === "pending" ? { next: null, result: true } : { next: undefined, result: false });
    if (canceled) await owned(agentId, false);
    return canceled;
  }

  const unexpired = (row: LimitedRow) => Date.parse(row.resetAt ?? row.at) + REMEMBER_MS > now().getTime();

  /** Remembers the settings of a conversation at a limit stop, so that it gets them back when it returns to the model. */
  async function limitStopped(agent: PaseoAgent, resetAt: string | null): Promise<void> {
    const model = modelOf(agent);
    if (!model || isSubagent(agent)) return;
    const target: ModelTarget = {
      provider: agent.provider, model, modeId: agent.currentModeId || null, thinkingOptionId: agent.thinkingOptionId || null,
    };
    await store.remember({ agentId: agent.id, target, resetAt, at: now().toISOString() }, unexpired);
  }

  /**
   * Reads the limit of each provider with the model used there last. The limit can be used up by a subagent or in
   * another program, where this plugin sees no limit notice.
   */
  async function probe(paseo: Paseo): Promise<void> {
    const settings = await readSettings();
    if (!settings) return;
    const latest = new Map<string, PaseoAgent>();
    for (const agent of await paseo.recentChats()) if (modelOf(agent) && !latest.has(agent.provider)) latest.set(agent.provider, agent);
    let changed = false;
    for (const [provider, agent] of latest) {
      if (!isProviderOn(provider, settings)) { changed = probed.delete(provider) || changed; continue; }
      const model = modelOf(agent)!;
      const { limit } = await readLimit(paseo, agent, { provider, model }, settings);
      // An unreadable limit says nothing, so the last answer stays until its reset.
      if (limit.status === "unknown") continue;
      const old = probed.get(provider);
      changed ||= (old?.resetAt ?? null) !== limit.resetAt || (!!limit.resetAt && old?.model !== model);
      probed.set(provider, { model, at: now().toISOString(), resetAt: limit.resetAt });
    }
    if (changed) deps.onChange?.();
  }

  /** Without a turn since the last probe no limit can have been used up here, so an idle host sends no requests. */
  function probeWhenDue(paseo: Paseo): void {
    if (probing || !active || now().getTime() - probedAt < PROBE_MS) return;
    active = false;
    probedAt = now().getTime();
    probing = probe(paseo)
      .catch((error) => { active = true; if (!isConnectionClosed(error)) console.error("[usage-auto-resume] could not read the limits", String(error)); })
      .finally(() => { probing = null; });
  }

  /** The models at their limit now. The first to reset comes first. */
  async function limitedNow(): Promise<{ provider: string; model: string; resetAt: string }[]> {
    const found = new Map<string, { provider: string; model: string; resetAt: string }>();
    const add = (provider: string, model: string, resetAt: string | null) => {
      if (!resetAt || Date.parse(resetAt) <= now().getTime()) return;
      const key = `${provider}/${model}`;
      if ((found.get(key)?.resetAt ?? "") < resetAt) found.set(key, { provider, model, resetAt });
    };
    for (const { target, resetAt, at } of await store.limited()) {
      const later = probed.get(target.provider);
      // A newer reading of the same model that found it available shows that the limit was lifted early.
      if (later && !later.resetAt && later.model === target.model && later.at > at) continue;
      add(target.provider, target.model, resetAt);
    }
    for (const [provider, { model, resetAt }] of probed) add(provider, model, resetAt);
    return [...found.values()].sort((left, right) => left.resetAt.localeCompare(right.resetAt));
  }

  async function list(paseo: Paseo): Promise<{ switches: ScheduledSwitch[]; limited: LimitedModel[]; chats: { agentId: string; workspaceId: string }[] }> {
    const [rows, limited, settings] = await Promise.all([store.list(), limitedNow(), readSettings()]);
    const shown = limited.filter(({ provider }) => settings && isProviderOn(provider, settings));
    if (!rows.length && !shown.length) return { switches: [], limited: [], chats: [] };
    const entries = await catalog(paseo);
    const switches = await Promise.all(rows.map(async (row): Promise<ScheduledSwitch> => {
      const read = await paseo.agent(row.agentId);
      const found = read.kind === "found" ? read : null;
      return {
        id: row.id, agentId: row.agentId, target: row.target, ...labelsOf(entries, row.target),
        resetAt: row.resetAt, dueAt: row.dueAt, sending: row.state === "sending",
        ...(row.waiting ? { waiting: row.waiting } : {}),
        title: found ? titleOf(found.agent) : null,
        workspaceId: found?.agent.workspaceId ?? null,
        projectName: found?.project?.projectName ?? null,
        workspaceName: found?.project?.workspaceName ?? null,
      };
    }));
    const chats = shown.length ? await paseo.recentChats() : [];
    return {
      switches: switches.sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
      limited: shown.map((entry) => ({ ...entry, modelLabel: labelsOf(entries, entry).modelLabel })),
      chats: chats.flatMap((agent) => agent.workspaceId && !agent.archivedAt && !isSubagent(agent) ? [{ agentId: agent.id, workspaceId: agent.workspaceId }] : []),
    };
  }

  async function choices(paseo: Paseo): Promise<{ providers: SwitchProvider[]; chats: SwitchChat[]; loading: boolean }> {
    const [{ entries }, { config }, settings, recent, limited] = await Promise.all([
      paseo.providers(), paseo.configuration(), readSettings(), paseo.recentChats(), store.limited(),
    ]);
    const leftIn = (agentId: string) => limited.filter((row) => row.agentId === agentId && unexpired(row))
      .sort((left, right) => left.at.localeCompare(right.at)).map(({ target }) => target);
    const usable = entries.filter((entry) => entry.enabled !== false && !!cliFor(config, entry.provider) && !!settings && isProviderOn(entry.provider, settings));
    const providers = usable.map((entry): SwitchProvider => ({
      id: entry.provider,
      label: entry.label?.trim() || entry.provider,
      models: (entry.models ?? [])
        .filter((model) => model.isSelectable !== false && (!entry.shownModels || entry.shownModels.includes(model.id)))
        .map((model) => ({
          id: model.id,
          label: model.label,
          thinking: (model.thinkingOptions ?? []).map(({ id, label }) => ({ id, label })),
          defaultThinking: model.defaultThinkingOptionId ?? null,
        })),
      modes: (entry.modes ?? []).map(({ id, label }) => ({ id, label })),
      defaultMode: entry.defaultModeId ?? null,
    }));
    return {
      providers: providers.filter((provider) => provider.models.length > 0),
      chats: recent
        .filter((agent) => !agent.archivedAt && !isSubagent(agent))
        .map((agent) => ({ agentId: agent.id, title: titleOf(agent), provider: agent.provider, model: modelOf(agent), left: leftIn(agent.id) })),
      loading: usable.some((entry) => entry.status === "loading"),
    };
  }

  function gate(row: SwitchRow, read: Awaited<ReturnType<Paseo["agent"]>>): Gate {
    if (read.kind === "unreadable") return { kind: "later" };
    const { agent } = read;
    const drop = (reason: HistoryReason): Gate => ({ kind: "drop", reason, agent });
    if (!agent) return drop("agent_missing");
    if (agent.archivedAt) return drop("archived");
    if (isSubagent(agent)) return drop("subagent");
    if (isOn(agent, row.target)) return drop("already_on_model");
    if (agent.pendingPermissions.length > 0 || agent.attentionReason === "permission") return { kind: "wait", waiting: "permission" };
    if (inTurn(agent) || agent.status === "initializing") return { kind: "wait", waiting: "turn" };
    if ((agent.waitingOn ?? 0) > 0 && now().getTime() < Date.parse(row.dueAt) + BACKGROUND_WORK_WAIT_MS) return { kind: "wait", waiting: "turn" };
    return { kind: "go", agent };
  }

  /** Changes the row only while it is still the one that was checked: the user may have moved or canceled it meanwhile. */
  const change = (row: SwitchRow, next: (current: SwitchRow) => SwitchRow | null): Promise<boolean> =>
    store.update(row.agentId, (current) => current?.id === row.id && current.dueAt === row.dueAt && current.state === row.state
      ? { next: next(current), result: true }
      : { next: undefined, result: false });

  async function finish(row: SwitchRow, agent: PaseoAgent | null, outcome: Pick<HistoryRecord, "outcome" | "reason">): Promise<void> {
    if (!(await change(row, () => null))) return;
    if (outcome.outcome !== "continued") await owned(row.agentId, false);
    log(`${outcome.outcome} the switch of ${row.agentId} to ${row.target.provider}/${row.target.model}${outcome.reason ? `: ${outcome.reason}` : ""}`);
    await history.append({ agentId: row.agentId, provider: row.target.provider, model: row.modelLabel ?? row.target.model, title: agent && titleOf(agent), ...outcome })
      .catch((error) => console.error("[usage-auto-resume] could not record history", String(error)));
  }

  /** True when the conversation may be switched now. Otherwise the row was dropped, postponed or marked as waiting. */
  async function passes(row: SwitchRow, paseo: Paseo): Promise<PaseoAgent | null> {
    const found = gate(row, await paseo.agent(row.agentId));
    if (found.kind === "go") return found.agent;
    if (found.kind === "drop") await finish(row, found.agent, { outcome: "canceled", reason: found.reason });
    if (found.kind === "wait" && row.waiting !== found.waiting) await change(row, (current) => ({ ...current, waiting: found.waiting }));
    return null;
  }

  async function attempt(row: SwitchRow, paseo: Paseo): Promise<void> {
    const settings = await readSettings();
    if (!settings) return;
    const first = await passes(row, paseo);
    if (!first) return;
    if (!isProviderOn(row.target.provider, settings)) return finish(row, first, { outcome: "canceled", reason: "provider_off" });
    const { limit, waiting } = await readLimit(paseo, first, row.target, settings);
    if (limit.status === "api") return finish(row, first, { outcome: "canceled", reason: "api_route" });
    if (limit.status !== "ready") {
      await change(row, (current) => ({
        ...current, resetAt: limit.resetAt ?? current.resetAt, dueAt: dueFor(limit.resetAt ? new Date(limit.resetAt) : null, now()),
        waiting: limit.resetAt ? undefined : waiting ?? "usage",
      }));
      return;
    }
    // The usage check takes seconds, in which the user may have written to the conversation or moved it.
    const agent = await passes(row, paseo);
    if (!agent) return;
    const custom = (await deps.readResumeSettings())?.continuePrompt ?? null;
    if (!(await change(row, (current) => ({ ...current, state: "sending", waiting: undefined })))) return;
    await deliver({ ...row, state: "sending" }, agent, paseo, continuePrompt({ custom }));
  }

  async function deliver(row: SwitchRow, agent: PaseoAgent, paseo: Paseo, text: string): Promise<void> {
    try {
      if (agent.provider === row.target.provider) {
        await mover.changeModel(row.agentId, row.target);
        const send = await paseo.sendContinue(row.agentId, text);
        if (!send.sent) throw send.cause;
      } else {
        await mover.switchProvider(row.agentId, row.target, text);
      }
    } catch (error) {
      console.error(`[usage-auto-resume] could not switch ${row.agentId} to ${row.target.provider}/${row.target.model}`, String(error));
      const { agent: latest } = await paseo.agent(row.agentId).catch(() => ({ agent: null }));
      // The answer can be lost although the switch went through. A conversation that is at work on the target continued.
      if (latest && isOn(latest, row.target)) return finish(row, latest, { outcome: inTurn(latest) ? "continued" : "send_failed" });
      if (row.failures + 1 >= MAX_FAILURES) return finish(row, latest ?? agent, { outcome: "send_failed" });
      await change(row, (current) => ({
        ...current, state: "pending", failures: current.failures + 1, dueAt: new Date(now().getTime() + FAILURE_RETRY_MS).toISOString(),
      }));
      return;
    }
    await store.forget(row.agentId, row.target).catch(() => undefined);
    await finish(row, agent, { outcome: "continued" });
  }

  let recovered = false;
  /**
   * A switch cut off by a restart is tried again. It cannot be sent twice: a conversation that already is on the target
   * is dropped by `gate`.
   */
  async function recover(): Promise<void> {
    if (recovered) return;
    for (const row of await store.list()) if (row.state === "sending") await change(row, (current) => ({ ...current, state: "pending" }));
    recovered = true;
  }

  async function run(paseo: Paseo): Promise<void> {
    await recover();
    for (const row of await store.list()) {
      if (row.state !== "pending" || Date.parse(row.dueAt) > now().getTime()) continue;
      try {
        await attempt(row, paseo);
      } catch (error) {
        if (isConnectionClosed(error)) return;
        console.error(`[usage-auto-resume] model switch check failed for ${row.agentId}`, String(error));
      }
    }
  }

  function tick(): Promise<void> {
    const paseo = attached;
    if (!paseo) return Promise.resolve();
    probeWhenDue(paseo);
    return running ??= run(paseo)
      .catch((error) => console.error("[usage-auto-resume] model switch checks failed", String(error)))
      .finally(() => { running = null; });
  }

  async function archived(agentId: string): Promise<void> {
    await store.forget(agentId);
    await store.update(agentId, (row) => ({ next: row?.state === "pending" ? null : undefined, result: undefined }));
  }

  return {
    attach(paseo: Paseo) { attached = paseo; },
    list, choices, modelLimit, schedule, move, cancel, tick, limitStopped, archived,
    /** A turn can use up a limit, so the limits are read again with the next tick that is due for it. */
    turnEnded() { active = true; },
    has: async (agentId: string) => (await store.list()).some((row) => row.agentId === agentId),
  };
}

