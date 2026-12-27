import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createChangeFeed, createChangeSubscriptions } from "./server/changes";
import { createHistoryStore } from "./server/reservations/history";
import { createPaseoBinder } from "./server/paseo/paseo-adapter";
import { discoverGateway, discoverProviders } from "./server/accounts/providers";
import { createResumer } from "./server/resumer";
import { createJobStore } from "./server/reservations/store";
import { createSubscriptionReader } from "./server/accounts/subscription";
import { createModelMover } from "./server/switches/local-daemon";
import { createModelSwitcher } from "./server/switches/model-switcher";
import { createSwitchStore } from "./server/switches/switch-store";
import { cancelSwitchRpc, listSwitchesRpc, modelLimitRpc, moveSwitchRpc, scheduleSwitchRpc, switchChoicesRpc } from "./shared/model-switch";
import { changesSubscription, discoverGatewayRpc, listHistoryRpc, listProvidersRpc, listScheduledRpc, rescheduleRpc, resumeNowRpc, setAllEnabledRpc, setEnabledRpc, setNoteRpc } from "./shared/rpc";
import { providerSettings, resumeSettings } from "./shared/settings";

const TICK_MS = 30_000;
/** Paseo reports a turn as ended a moment before the agent is idle, which a waiting model switch needs. */
const AFTER_TURN_MS = 3_000;

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(providerSettings);
  const promptSettings = server.registerSettings(resumeSettings);
  let resumeError: string | null = null;
  const changes = createChangeFeed();
  const changeSubscriptions = createChangeSubscriptions(changes);
  const notifyChange = () => changes.notify();
  const report = (error: unknown) => console.error("[usage-auto-resume] hook failed", String(error));
  const history = createHistoryStore({ onChange: notifyChange });
  const readSettings = async () => {
    const current = await settings.read();
    if (current.status === "ready") return current.values;
    console.error("[usage-auto-resume] settings unreadable; automatic resumes are waiting", current.error);
    return null;
  };
  const readResumeSettings = async () => {
    const current = await promptSettings.read().catch((error: unknown) => ({ status: "invalid" as const, error: String(error) }));
    if (current.status === "ready") {
      resumeError = null;
      return current.values;
    }
    if (current.error !== resumeError) {
      console.error("[usage-auto-resume] resume settings unreadable; sending the built-in prompt, overload retries waiting", current.error);
    }
    resumeError = current.error;
    return null;
  };
  const switcher = createModelSwitcher({
    store: createSwitchStore(undefined, notifyChange),
    mover: createModelMover(),
    history,
    readSettings,
    readResumeSettings,
    readSubscription: createSubscriptionReader(),
    onChange: notifyChange,
    onOwned: (agentId, owned) => holdReservation(agentId, !owned),
  });
  const toPaseo = createPaseoBinder();
  const bind = (raw: Parameters<typeof toPaseo>[0]) => {
    const paseo = toPaseo(raw);
    switcher.attach(paseo);
    return paseo;
  };
  const resumer = createResumer({
    store: createJobStore(undefined, notifyChange),
    history,
    readSettings,
    readResumeSettings,
    onLimit: (agent, resetAt) => void switcher.limitStopped(agent, resetAt)
      .then(async () => { if (await switcher.has(agent.id)) await holdReservation(agent.id, false); })
      .catch(report),
  });
  // A chat continues on one model. While it has a switch, the reservation for its current model is off, and it is on
  // again when the switch ends without continuing the chat.
  async function holdReservation(agentId: string, enabled: boolean): Promise<void> {
    const job = await resumer.reservationOf(agentId);
    if (job && job.enabled !== enabled) await resumer.setEnabled(agentId, { id: job.id, dueAt: job.dueAt }, enabled);
  }
  void resumer.recover();

  // Turning background resumption on must start a scan: stops of background agents were skipped while it was off, and
  // they could otherwise stay without a reservation until the next plugin start.
  let resumeBackground = false;
  const onProviderSettings = (current: Awaited<ReturnType<typeof settings.read>>) => {
    resumer.providerSettingsChanged(current.status === "ready" ? current.values : null);
    const on = current.status === "ready" && current.values.resumeBackground;
    const turnedOn = on && !resumeBackground;
    resumeBackground = on;
    if (turnedOn) void resumer.scanIfAttached().catch(report);
    void resumer.reconcileProviders().catch(report);
  };

  // Hook callbacks must not await the resumer: reading an agent and its usage can take seconds, and a hook that waits
  // holds up the daemon.
  const stops = [
    server.addHook("agent.open.before", async ({ request }, { paseo }) => void resumer.rememberSession(request, bind(paseo))),
    settings.subscribe(onProviderSettings),
    promptSettings.subscribe(() => void resumer.reconcileOverload().catch(report)),
    server.addHook("agent.turn.before", async (event, { paseo }) => {
      const host = bind(paseo);
      void resumer.attach(host);
      void resumer.onTurnStarted(event.agent, host).catch(report);
    }),
    server.addHook("agent.turn.after", async (event, { paseo }) => {
      const host = bind(paseo);
      void resumer.attach(host);
      void resumer.onTurnEnded(event, host).catch(report);
      switcher.turnEnded();
      setTimeout(() => void switcher.tick(), AFTER_TURN_MS).unref();
    }),
    server.addHook("agent.archive.after", async (event, { paseo }) => {
      void resumer.attach(bind(paseo));
      void resumer.forget(event.agent.id).catch(report);
      void switcher.archived(event.agent.id).catch(report);
    }),
    server.addHook("agent.permission.before", async (_event, { paseo }) => void resumer.attach(bind(paseo))),
    server.addHook("agent.create.after", async (_event, { paseo }) => void resumer.attach(bind(paseo))),
    server.addHook("agent.close.after", async (event, { paseo }) => {
      resumer.sessionClosed(event.agent.id);
      void resumer.attach(bind(paseo));
    }),
  ];
  server.handle(changesSubscription, (_input, { paseo, push, signal }) => {
    void resumer.attach(bind(paseo));
    changeSubscriptions.listen((revision) => {
      void push({ revision }).catch((error) => console.error("[usage-auto-resume] could not push a change", String(error)));
    }, signal);
  });
  // Opening the screen must also call `resumer.attach`: after a restart the plugin has no Paseo API and sends no due
  // reservation until a hook or a request brings one, and this request may be the first.
  server.handle(listScheduledRpc, async (_input, { paseo }) => {
    const host = bind(paseo);
    void resumer.attach(host);
    return { jobs: await resumer.listScheduled(host) };
  });
  server.handle(listHistoryRpc, async (_input, { paseo }) => {
    const host = bind(paseo);
    void resumer.attach(host);
    return { entries: await resumer.listHistory(host) };
  });
  server.handle(listProvidersRpc, async (_input, { paseo }) => {
    const host = bind(paseo);
    void resumer.attach(host);
    return { providers: await discoverProviders(host) };
  });
  server.handle(discoverGatewayRpc, async (provider, { paseo }) => {
    const host = bind(paseo);
    void resumer.attach(host);
    return discoverGateway(host, provider);
  });
  server.handle(setEnabledRpc, async ({ agentId, id, dueAt, enabled }, { paseo }) => {
    void resumer.attach(bind(paseo));
    return { changed: await resumer.setEnabled(agentId, { id, dueAt }, enabled) };
  });
  server.handle(setAllEnabledRpc, async ({ enabled, jobs }, { paseo }) => {
    void resumer.attach(bind(paseo));
    return { changed: await resumer.setAllEnabled(enabled, jobs) };
  });
  server.handle(rescheduleRpc, async ({ agentId, id, dueAt, newDueAt }, { paseo }) => {
    void resumer.attach(bind(paseo));
    return resumer.reschedule(agentId, { id, dueAt }, newDueAt);
  });
  server.handle(setNoteRpc, async ({ agentId, id, note }, { paseo }) => {
    void resumer.attach(bind(paseo));
    return resumer.setNote(agentId, { id }, note);
  });
  server.handle(resumeNowRpc, async ({ agentId, id, dueAt }, { paseo }) => {
    const host = bind(paseo);
    void resumer.attach(host);
    return resumer.resumeNow(host, agentId, { id, dueAt });
  });
  server.handle(listSwitchesRpc, async (_input, { paseo }) => switcher.list(bind(paseo)));
  server.handle(switchChoicesRpc, async (_input, { paseo }) => switcher.choices(bind(paseo)));
  server.handle(modelLimitRpc, async ({ agentId, provider, model }, { paseo }) => switcher.modelLimit(bind(paseo), agentId, { provider, model }));
  server.handle(scheduleSwitchRpc, async ({ agentId, target, dueAt }, { paseo }) => switcher.schedule(bind(paseo), agentId, target, dueAt));
  server.handle(moveSwitchRpc, async ({ agentId, id, dueAt }, { paseo }) => {
    bind(paseo);
    return switcher.move(agentId, id, dueAt);
  });
  server.handle(cancelSwitchRpc, async ({ agentId, id }) => ({ canceled: await switcher.cancel(agentId, id) }));
  // A switch goes first: when the current model and the target are due together, the user asked for the target.
  const timer = setInterval(() => void switcher.tick().then(() => resumer.tick()).catch(report), TICK_MS);

  return () => {
    clearInterval(timer);
    for (const stop of stops) stop();
    changeSubscriptions.clear();
  };
}
