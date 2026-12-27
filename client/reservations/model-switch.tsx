import { useRpc, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  cancelSwitchRpc, modelLimitRpc, moveSwitchRpc, scheduleSwitchRpc, switchChoicesRpc,
  type ModelLimit, type ModelTarget, type ScheduledSwitch, type SwitchProvider,
} from "../../shared/model-switch";
import type { ScheduledJob } from "../../shared/rpc";
import { filled, outlined, pressFeedback } from "../common/button-styles";
import { switchesQueryKey } from "../common/query-keys";
import { accentText, bodyText, clockText, dangerText, mutedText, type Colors } from "../common/text-styles";
import { timeDraft, type TimeDraft } from "./edit-session";
import { clockLabel, dayLabel } from "./local-time";
import { assertSaved, confirmLabel, limitLine, modelGroups, proposedTime, sameModel, suggestedModel, switchStateLine, targetFor, type ModelId, type PickGroup } from "./switch-labels";
import { notifyScheduleChanged } from "./schedule-changes";
import { TimeEditor } from "./time-editor";
import { useSwitches } from "./use-switches";

type Theme = PluginSurfaceProps["theme"];

export function useNow(intervalMs = 10_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

const useSettled = (hostId: string) => {
  const cache = useQueryClient();
  const toast = useToast();
  return {
    toast,
    onError: (error: unknown) => toast.error(error instanceof Error ? error.message : "Could not update the switch."),
    onSettled: () => {
      notifyScheduleChanged();
      return cache.invalidateQueries({ queryKey: switchesQueryKey(hostId) });
    },
  };
};

export function useSwitchChoices(hostId: string) {
  const choices = useRpc(switchChoicesRpc);
  return useQuery({
    queryKey: ["usage-auto-resume", "switch-choices", hostId],
    queryFn: () => choices({}),
    // Paseo looks up a provider's models on first use, so the first answer can be incomplete.
    refetchInterval: (query) => (query.state.data?.loading ? 2_000 : false),
  });
}

const keyOf = ({ provider, model }: ModelId) => `${provider}/${model}`;

/** One line with the current choice. Pressing it opens the list. */
function PickRow<Id>(props: { title: string; value: string; groups: readonly PickGroup<Id>[]; colors: Colors; disabled?: boolean; onPick(id: Id): void }) {
  const { colors, disabled } = props;
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${props.title}: ${props.value}`} accessibilityState={{ expanded: open, disabled: !!disabled }}
        disabled={disabled} onPress={() => setOpen(!open)} style={({ pressed }) => ({ ...outlined(colors, pressed, disabled), justifyContent: "flex-start" as const })}>
        <Text style={mutedText(colors)}>{props.title}</Text>
        <Text style={{ ...bodyText(colors), flex: 1, textAlign: "right", fontWeight: "600" }} numberOfLines={1}>{props.value}</Text>
        <Icon name={open ? "ChevronUp" : "ChevronDown"} size={16} color={colors.foregroundMuted} />
      </Pressable>
      {open ? (
        <View style={{ maxHeight: 230, borderWidth: 1, borderColor: colors.border, borderRadius: 6, overflow: "hidden" }}>
          <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {props.groups.map((group) => (
              <View key={group.title} style={{ paddingVertical: 4 }}>
                <Text style={{ ...mutedText(colors), paddingHorizontal: 10, paddingVertical: 4 }}>{group.title}</Text>
                {group.options.map((option) => (
                  <Pressable key={option.key} accessibilityRole="button" accessibilityLabel={[option.label, option.hint].filter(Boolean).join(", ")}
                    accessibilityState={{ selected: option.active }} onPress={() => { setOpen(false); props.onPick(option.id); }}
                    style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: pressed || option.active ? colors.surface2 : "transparent" })}>
                    <Text style={{ ...bodyText(colors), flex: 1 }} numberOfLines={1}>{option.label}</Text>
                    {option.hint ? <Text style={mutedText(colors)}>{option.hint}</Text> : null}
                  </Pressable>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

/** A model that was picked and has no schedule yet. The time is already filled in; one press confirms it. */
function NewSwitch(props: {
  agentId: string;
  hostId: string;
  theme: Theme;
  initial: ModelTarget;
  provider: SwitchProvider;
  /** The mode was not known from this chat, so the user sees which one it will be. */
  showMode: boolean;
  onSaved(): void;
}) {
  const { agentId, hostId, theme, provider } = props;
  const { colors } = theme;
  const now = useNow();
  const [target, setTarget] = useState(props.initial);
  const readLimit = useRpc(modelLimitRpc);
  const limit = useQuery({
    queryKey: ["usage-auto-resume", "model-limit", hostId, agentId, target.provider, target.model],
    queryFn: () => readLimit({ agentId, provider: target.provider, model: target.model }),
    staleTime: 60_000,
  });
  const found: ModelLimit | undefined = limit.isError ? { status: "unknown", resetAt: null } : limit.data;
  return (
    <View style={{ gap: 12 }}>
      {props.showMode && provider.modes.length ? (
        <PickRow title="Permissions" colors={colors} value={provider.modes.find(({ id }) => id === target.modeId)?.label ?? "Default"}
          groups={[{ title: provider.label, options: provider.modes.map(({ id, label }) => ({ key: id, id, label, active: id === target.modeId })) }]}
          onPick={(modeId) => setTarget({ ...target, modeId })} />
      ) : null}
      <Text accessibilityLiveRegion="polite" style={found?.status === "api" ? dangerText(colors) : mutedText(colors)}>{limitLine(found, now)}</Text>
      {!found ? <ActivityIndicator color={colors.foregroundMuted} /> : found.status === "api" ? null : (
        <SwitchTime key={found.resetAt ?? found.status} limit={found} target={target} agentId={agentId} hostId={hostId} theme={theme} now={now}
          name={provider.models.find(({ id }) => id === target.model)?.label ?? target.model} onSaved={props.onSaved} />
      )}
    </View>
  );
}

function SwitchTime(props: {
  limit: ModelLimit; target: ModelTarget; name: string; agentId: string; hostId: string; theme: Theme; now: number; onSaved(): void;
}) {
  const { limit, target, agentId, theme, now } = props;
  const { colors } = theme;
  const [proposed] = useState(() => proposedTime(limit, Date.now()));
  const row = { title: null, dueAt: proposed, resetAt: limit.resetAt };
  const [time, setTime] = useState<TimeDraft>(() => timeDraft(row, Date.now()));
  const schedule = useRpc(scheduleSwitchRpc);
  const { toast, onError, onSettled } = useSettled(props.hostId);
  const untouched = time.entry.text === time.start.text && time.entry.day === time.start.day;
  const save = useMutation({
    mutationFn: async (dueAt: string | null) => assertSaved(await schedule({ agentId, target, dueAt })),
    onSuccess: async () => {
      await onSettled();
      toast.show(`${props.name} will continue this chat`, { variant: "success" });
      props.onSaved();
    },
    onError,
  });
  return (
    <TimeEditor job={row} now={now} compact stackDays theme={theme} time={time} locked={save.isPending}
      onChange={(entry) => setTime({ ...time, entry })} onCancel={() => undefined}
      // With the proposed time unchanged, the plugin follows the limit of the model.
      onSave={(dueAt) => save.mutate(dueAt === proposed ? null : dueAt)}
      confirm={({ blocked, save: submit }) => (
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: blocked }} disabled={blocked} onPress={submit}
          style={({ pressed }) => filled(colors, pressed, blocked)}>
          {save.isPending ? <ActivityIndicator size="small" color={colors.accentForeground} /> : <Icon name="AlarmClock" size={16} color={colors.accentForeground} />}
          <Text style={{ ...accentText(colors), flexShrink: 1 }}>{confirmLabel(props.name, untouched ? limit : null, now)}</Text>
        </Pressable>
      )} />
  );
}

function ScheduledSwitchCard({ entry, hostId, theme }: { entry: ScheduledSwitch; hostId: string; theme: Theme }) {
  const { colors } = theme;
  const now = useNow();
  const [time, setTime] = useState<TimeDraft | null>(null);
  const move = useRpc(moveSwitchRpc);
  const cancel = useRpc(cancelSwitchRpc);
  const { toast, onError, onSettled } = useSettled(hostId);
  const pin = { agentId: entry.agentId, id: entry.id };
  const reschedule = useMutation({
    mutationFn: async (dueAt: string) => assertSaved(await move({ ...pin, dueAt })),
    onSuccess: () => { setTime(null); toast.show("Switch time updated"); },
    onError, onSettled,
  });
  const remove = useMutation({
    mutationFn: async () => { if (!(await cancel(pin)).canceled) throw new Error("This switch already ran or changed."); },
    onSuccess: () => toast.show("Model switch canceled"),
    onError, onSettled,
  });
  const busy = entry.sending || reschedule.isPending || remove.isPending;
  const iconButton = (label: string, icon: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: busy }} disabled={busy} hitSlop={6} onPress={onPress}
      style={({ pressed }) => ({ ...pressFeedback(colors, pressed, busy), width: 32, height: 32, borderRadius: 6, alignItems: "center", justifyContent: "center" })}>
      <Icon name={icon} size={16} color={colors.foregroundMuted} />
    </Pressable>
  );
  return (
    <View style={{ gap: 4 }}>
      {time ? (
        <TimeEditor job={{ title: entry.title, dueAt: entry.dueAt, resetAt: entry.resetAt }} now={now} compact stackDays theme={theme} time={time} locked={busy}
          onChange={(next) => setTime({ ...time, entry: next })} onSave={(dueAt) => reschedule.mutate(dueAt)} onCancel={() => setTime(null)} />
      ) : <>
        <Text style={mutedText(colors)}>{dayLabel(entry.dueAt, now)}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={clockText(colors)}>{clockLabel(entry.dueAt)}</Text>
          {iconButton("Change switch time", "Pencil", () => setTime(timeDraft(entry, Date.now())))}
          {iconButton("Cancel model switch", "Trash2", () => remove.mutate())}
        </View>
      </>}
      {time ? null : <Text style={mutedText(colors)}>{switchStateLine(entry, now)}</Text>}
    </View>
  );
}

/**
 * Which model continues the chat, and when. `children` are the controls of the chat's reservation, which is for the
 * model it is on now.
 */
export function ModelControls({ agentId, hostId, theme, job, children }: {
  agentId: string; hostId: string; theme: Theme; job?: ScheduledJob; children?: ReactNode;
}) {
  const { colors } = theme;
  const switches = useSwitches(hostId);
  const choices = useSwitchChoices(hostId);
  const [draft, setDraft] = useState<ModelId | null>(null);
  const cancel = useRpc(cancelSwitchRpc);
  const { onError, onSettled } = useSettled(hostId);
  const back = useMutation({
    mutationFn: async (entry: ScheduledSwitch) => { if (!(await cancel({ agentId, id: entry.id })).canceled) throw new Error("This switch already ran or changed."); },
    onSuccess: () => setDraft(null),
    onError, onSettled,
  });
  if (switches.isPending || choices.isPending) return children ?? <ActivityIndicator color={colors.foregroundMuted} />;
  if (!switches.data || !choices.data) return (
    <View style={{ gap: 12 }}>
      {children}
      <Text accessibilityRole="alert" style={dangerText(colors)}>Couldn’t load the models.</Text>
      <Pressable accessibilityRole="button" onPress={() => { void switches.refetch(); void choices.refetch(); }} style={({ pressed }) => outlined(colors, pressed)}>
        <Text style={bodyText(colors)}>Try again</Text>
      </Pressable>
    </View>
  );
  const { limited } = switches.data;
  const { providers, chats } = choices.data;
  const chat = chats.find((entry) => entry.agentId === agentId);
  const current = chat?.model ? { provider: chat.provider, model: chat.model } : null;
  const scheduled = switches.data.switches.find((entry) => entry.agentId === agentId);
  const picked = draft ?? (scheduled || job ? null : suggestedModel(limited, chat));
  const provider = picked && providers.find(({ id }) => id === picked.provider);
  const labelOf = (id: ModelId | null) => id && (providers.find((entry) => entry.id === id.provider)?.models.find((model) => model.id === id.model)?.label ?? id.model);
  const chosen = picked ?? scheduled?.target ?? (job ? current : null);
  // Without a reservation there is nothing to go back to on the model the chat is on.
  const hidden = job || scheduled ? null : current;
  const pick = (id: ModelId) => {
    if (scheduled && sameModel(id, current)) back.mutate(scheduled);
    else setDraft(sameModel(id, scheduled?.target ?? current) ? null : id);
  };
  const left = picked && chat?.left.find((target) => target.provider === picked.provider);
  return (
    <View style={{ gap: 16 }}>
      <PickRow title="Continue on" value={labelOf(chosen) ?? "Choose a model"} colors={colors} disabled={back.isPending || !!scheduled?.sending || !!job?.sending}
        groups={modelGroups(providers, limited, chosen, hidden, Date.now())} onPick={pick} />
      {picked && provider ? (
        <NewSwitch key={keyOf(picked)} agentId={agentId} hostId={hostId} theme={theme} provider={provider}
          initial={targetFor(provider, picked.model, chat ?? null)} showMode={!left && chat?.provider !== picked.provider} onSaved={() => setDraft(null)} />
      ) : scheduled ? <ScheduledSwitchCard entry={scheduled} hostId={hostId} theme={theme} /> : children}
    </View>
  );
}
