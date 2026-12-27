import type { ComponentType } from "react";
import type { PluginButtonContentProps, PluginButtonRegistration, PluginClientContext, PluginSubscriptionHandle } from "@getpaseo/plugin/client";
import { changesSubscription, listScheduledRpc, type ScheduledJob } from "../../shared/rpc";
import { listSwitchesRpc } from "../../shared/model-switch";
import { switchPillLabel } from "./switch-labels";
import { clockLabel, shortDay } from "./local-time";
import { onScheduleChanged } from "./schedule-changes";

/** Paseo's composer pill is narrow, so these labels must stay short. */
function composerLabel(job: ScheduledJob, now: number): string {
  if (job.sending) return "Resuming…";
  if (!job.enabled) return "Resume off";
  const time = clockLabel(job.dueAt);
  if (job.waiting) return `Check ${time}`;
  if (job.kind === "overload") return `Retry ${[shortDay(job.dueAt, now), time].filter(Boolean).join(" ")}`;
  return `${shortDay(job.dueAt, now) ?? "Resume"} ${time}`;
}

interface Pill { agentId: string; workspaceId: string | null; label: string }

/**
 * One pill for a chat. A model switch comes before the reservation, which is off meanwhile. While any model is at its
 * limit, the other chats have the pill too, so that the model can be scheduled there.
 */
async function loadPills(client: PluginClientContext): Promise<Pill[]> {
  const now = Date.now();
  const [{ jobs }, { switches, chats }] = await Promise.all([client.rpc(listScheduledRpc, {}), client.rpc(listSwitchesRpc, {})]);
  const pills = new Map<string, Pill>();
  for (const { agentId, workspaceId } of chats) pills.set(agentId, { agentId, workspaceId, label: "Resume" });
  for (const job of jobs) pills.set(job.agentId, { agentId: job.agentId, workspaceId: job.workspaceId ?? null, label: composerLabel(job, now) });
  for (const entry of switches) pills.set(entry.agentId, { agentId: entry.agentId, workspaceId: entry.workspaceId, label: switchPillLabel(entry, now) });
  return [...pills.values()];
}

export function installConversationControls(client: PluginClientContext, Content: ComponentType<PluginButtonContentProps>) {
  type Registration = { workspaceId: string; label: string; button: PluginButtonRegistration };
  const registrations = new Map<string, Registration>();
  let stopped = false;
  let loading = false;
  let requested = false;

  function updateLabel(entry: Registration, label: string) {
    if (entry.label === label) return;
    entry.button.update({ label });
    entry.label = label;
  }

  async function refresh(invalidate = false) {
    if (stopped) return;
    if (loading) { requested ||= invalidate; return; }
    loading = true;
    try {
      const rows = await loadPills(client);
      // `requested` means that another read was asked for while `loadPills` ran, because the reservations may have
      // changed. The answer may be older than that change and must not be shown; unless `stopped`, the list is read
      // again right after.
      if (stopped || requested) return;
      const seen = new Set<string>();
      for (const job of rows) {
        if (!job.workspaceId) continue;
        seen.add(job.agentId);
        let current = registrations.get(job.agentId);
        if (current && current.workspaceId !== job.workspaceId) {
          current.button.remove();
          registrations.delete(job.agentId);
          current = undefined;
        }
        const { label } = job;
        if (current) updateLabel(current, label);
        else registrations.set(job.agentId, {
          workspaceId: job.workspaceId,
          label,
          button: client.addComposerPill({
            id: `resume-${job.agentId}`,
            agentId: job.agentId,
            workspaceId: job.workspaceId,
            button: { title: "Auto Resume", label, icon: "AlarmClock", behavior: { kind: "popover", Content } },
          }),
        });
      }
      for (const [id, entry] of registrations) {
        if (seen.has(id)) continue;
        entry.button.remove();
        registrations.delete(id);
      }
    } catch {
      // After a failed read the pills must stay, so that the user can open one and retry, but without their last times,
      // which may be wrong by now.
      if (!stopped) for (const entry of registrations.values()) updateLabel(entry, "Unavailable");
    } finally {
      loading = false;
      if (requested && !stopped) { requested = false; void refresh(); }
    }
  }

  const unsubscribeChanges = onScheduleChanged(() => void refresh(true));
  const RETRY_DELAYS_MS = [5_000, 15_000, 60_000];
  let subscription: PluginSubscriptionHandle | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;

  function resubscribe() {
    if (stopped || retry) return;
    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]!;
    attempt += 1;
    retry = setTimeout(() => { retry = null; listen(); }, delay);
    (retry as { unref?: () => void }).unref?.();
  }

  function listen() {
    if (stopped) return;
    const next = client.subscribe(changesSubscription, {}, () => void refresh(true), {
      // Paseo's daemon closes a subscription when its handler fails or the plugin stops, and does not open it again, so
      // it must be opened again here.
      onClosed: () => { void refresh(true); resubscribe(); },
    });
    subscription = next;
    next.ready.then(
      () => { attempt = 0; if (!stopped) void refresh(true); },
      () => resubscribe(),
    );
  }

  listen();
  const timer = setInterval(() => void refresh(), 120_000);
  void refresh();
  return () => {
    stopped = true;
    clearInterval(timer);
    if (retry) clearTimeout(retry);
    void subscription?.release();
    unsubscribeChanges();
    for (const entry of registrations.values()) entry.button.remove();
    registrations.clear();
  };
}
