import { useRpc, type PluginButtonContentProps, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import {
  cancelSwitchRpc, dismissOfferRpc, modelLimitRpc, moveSwitchRpc, scheduleSwitchRpc, switchChoicesRpc,
  type ModelTarget, type ScheduledSwitch, type SwitchOffer,
} from "../../shared/model-switch";
import { filled, outlined, pressFeedback } from "../common/button-styles";
import { switchesQueryKey } from "../common/query-keys";
import { accentText, bodyText, chipText, clockText, dangerText, mutedText, type Colors } from "../common/text-styles";
import { timeDraft, type TimeDraft } from "./edit-session";
import { clockLabel, dayLabel } from "./local-time";
import { PopoverBody } from "./popover-body";
import { notifyScheduleChanged } from "./schedule-changes";
import { TimeEditor } from "./time-editor";
import { assertSaved, confirmLabel, limitLine, switchStateLine, targetFor } from "./switch-labels";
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

function Chips(props: {
  title: string;
  options: readonly { id: string; label: string }[];
  value: string | null;
  colors: Colors;
  onPick(id: string): void;
}) {
  const { colors } = props;
  if (!props.options.length) return null;
  return (
    <View style={{ gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel={props.title}>
      <Text style={mutedText(colors)}>{props.title}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {props.options.map(({ id, label }) => {
          const active = id === props.value;
          return (
            <Pressable
              key={id} accessibilityRole="radio" accessibilityLabel={label} accessibilityState={{ checked: active }}
              onPress={() => props.onPick(id)}
              style={({ pressed }) => ({
                paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1,
                borderColor: active ? colors.accent : colors.border, backgroundColor: active ? colors.accent : pressed ? colors.surface2 : "transparent",
              })}
            >
              <Text style={{ ...chipText(colors), ...(active ? { color: colors.accentForeground } : {}) }}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ModelPicker(props: {
  agentId: string;
  hostId: string;
  theme: Theme;
  initial?: ModelTarget;
  onSaved(): void;
}) {
  const { agentId, hostId, theme } = props;
  const { colors } = theme;
  const now = useNow();
  const query = useSwitchChoices(hostId);
  const [picked, setPicked] = useState<ModelTarget | null>(props.initial ?? null);
  const [providerId, setProviderId] = useState<string | null>(props.initial?.provider ?? null);
  // The way back to a model is ready to confirm, so its options stay folded and the button is in view.
  const [folded, setFolded] = useState(!!props.initial);
  const [time, setTime] = useState<TimeDraft | null>(null);
  const readLimit = useRpc(modelLimitRpc);
  const schedule = useRpc(scheduleSwitchRpc);
  const { toast, onError, onSettled } = useSettled(hostId);
  const limit = useQuery({
    queryKey: ["usage-auto-resume", "model-limit", hostId, agentId, picked?.provider, picked?.model],
    queryFn: () => readLimit({ agentId, provider: picked!.provider, model: picked!.model }),
    enabled: !!picked,
    staleTime: 60_000,
  });
  const save = useMutation({
    mutationFn: async ({ target, dueAt }: { target: ModelTarget; dueAt: string | null }) => assertSaved(await schedule({ agentId, target, dueAt })),
    onSuccess: () => {
      toast.show("Model switch scheduled", { variant: "success" });
      props.onSaved();
    },
    onError, onSettled,
  });

  if (query.isPending) return <ActivityIndicator color={colors.foregroundMuted} />;
  if (!query.data) return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="alert" style={dangerText(colors)}>Couldn’t load the models.</Text>
      <Pressable accessibilityRole="button" onPress={() => void query.refetch()} style={({ pressed }) => outlined(colors, pressed)}>
        <Text style={bodyText(colors)}>Try again</Text>
      </Pressable>
    </View>
  );
  const { providers, chats } = query.data;
  const chat = chats.find((entry) => entry.agentId === agentId);
  const provider = providers.find(({ id }) => id === providerId);
  const models = provider?.models.filter(({ id }) => !(chat?.provider === provider.id && chat.model === id)) ?? [];
  const model = picked && provider?.id === picked.provider ? provider.models.find(({ id }) => id === picked.model) : undefined;
  const name = model?.label ?? picked?.model ?? "";
  const found = limit.isError ? { status: "unknown" as const, resetAt: null } : limit.data;
  const blocked = save.isPending || found?.status === "api";
  const row = { title: chat?.title ?? null, dueAt: new Date(now + 3_600_000).toISOString(), resetAt: found?.resetAt ?? null };
  const compact = folded && !!provider;
  return (
    <View style={{ gap: 12 }}>
      {compact ? null : <Chips title="Provider" options={providers} value={providerId} colors={colors}
        onPick={(id) => { setProviderId(id); if (picked?.provider !== id) setPicked(null); setTime(null); }} />}
      {provider && !compact ? (
        <Chips title="Model" options={models} value={picked?.model ?? null} colors={colors}
          onPick={(id) => { setPicked(targetFor(provider, id, picked ?? props.initial ?? null)); setTime(null); }} />
      ) : null}
      {picked && provider ? <>
        {compact ? <Text style={bodyText(colors)}>
          {[name, model?.thinking.find(({ id }) => id === picked.thinkingOptionId)?.label, provider.modes.find(({ id }) => id === picked.modeId)?.label].filter(Boolean).join(" · ")}
        </Text> : null}
        {model && !compact ? <Chips title="Thinking" options={model.thinking} value={picked.thinkingOptionId} colors={colors}
          onPick={(thinkingOptionId) => setPicked({ ...picked, thinkingOptionId })} /> : null}
        {compact ? null : <Chips title="Permission mode" options={provider.modes} value={picked.modeId} colors={colors}
          onPick={(modeId) => setPicked({ ...picked, modeId })} />}
        <Text accessibilityLiveRegion="polite" style={found?.status === "api" ? dangerText(colors) : mutedText(colors)}>{limitLine(found, now)}</Text>
        {time ? (
          <TimeEditor job={row} now={now} compact stackDays theme={theme} time={time} locked={blocked}
            onChange={(entry) => setTime({ ...time, entry })}
            onSave={(dueAt) => save.mutate({ target: picked, dueAt })} onCancel={() => setTime(null)} />
        ) : <>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: blocked }} disabled={blocked}
            onPress={() => save.mutate({ target: picked, dueAt: null })} style={({ pressed }) => filled(colors, pressed, blocked)}>
            {save.isPending ? <ActivityIndicator size="small" color={colors.accentForeground} /> : <Icon name="AlarmClock" size={16} color={colors.accentForeground} />}
            <Text style={{ ...accentText(colors), flexShrink: 1 }}>{confirmLabel(name, found, now)}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: blocked }} disabled={blocked}
            onPress={() => setTime(timeDraft({ ...row, dueAt: row.resetAt ?? row.dueAt }, Date.now()))} style={({ pressed }) => outlined(colors, pressed, blocked)}>
            <Text style={bodyText(colors)}>Choose a time</Text>
          </Pressable>
          {compact ? (
            <Pressable accessibilityRole="button" onPress={() => setFolded(false)} style={({ pressed }) => outlined(colors, pressed)}>
              <Text style={bodyText(colors)}>Other model or options</Text>
            </Pressable>
          ) : null}
        </>}
      </> : null}
    </View>
  );
}

export function ScheduledSwitchCard({ entry, hostId, theme }: { entry: ScheduledSwitch; hostId: string; theme: Theme }) {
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
      <Text style={bodyText(colors)}>{entry.modelLabel} · {entry.providerLabel}</Text>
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

/** The model switch of one chat: the scheduled one, the way back to a model that hit its limit, or a picker. */
export function ModelSwitchSection({ agentId, hostId, theme, startOpen }: { agentId: string; hostId: string; theme: Theme; startOpen?: boolean }) {
  const { colors } = theme;
  const query = useSwitches(hostId);
  const [open, setOpen] = useState(!!startOpen);
  const dismiss = useRpc(dismissOfferRpc);
  const { onError, onSettled } = useSettled(hostId);
  const forget = useMutation({ mutationFn: () => dismiss({ agentId }), onError, onSettled });
  if (query.isPending) return <ActivityIndicator color={colors.foregroundMuted} />;
  if (!query.data) return <Text accessibilityRole="alert" style={dangerText(colors)}>Couldn’t load the model switches.</Text>;
  const scheduled = query.data.switches.find((entry) => entry.agentId === agentId);
  if (scheduled) return <ScheduledSwitchCard entry={scheduled} hostId={hostId} theme={theme} />;
  const offer: SwitchOffer | undefined = query.data.offers.find((entry) => entry.agentId === agentId);
  if (!offer && !open) return (
    <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={({ pressed }) => outlined(colors, pressed)}>
      <Icon name="ArrowLeftRight" size={16} color={colors.foreground} />
      <Text style={bodyText(colors)}>Continue on another model</Text>
    </Pressable>
  );
  return (
    <View style={{ gap: 12 }}>
      {offer ? <Text style={mutedText(colors)}>{offer.modelLabel} hit its limit in this chat. Bring the chat back to it when the limit resets.</Text> : null}
      <ModelPicker key={offer ? `${offer.target.provider}/${offer.target.model}` : "new"} agentId={agentId} hostId={hostId} theme={theme}
        initial={offer?.target} onSaved={() => setOpen(false)} />
      {offer ? (
        <Pressable accessibilityRole="button" disabled={forget.isPending} onPress={() => forget.mutate()} style={({ pressed }) => outlined(colors, pressed, forget.isPending)}>
          <Text style={bodyText(colors)}>Stay on the current model</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function SwitchControls(props: PluginButtonContentProps) {
  if (props.context !== "agent") return null;
  return (
    <PopoverBody>
      <View style={{ padding: 16, gap: 12, width: "100%", maxWidth: 380 }}>
        <Text accessibilityRole="header" style={{ ...bodyText(props.theme.colors), fontSize: 16, fontWeight: "600" }}>Continue on another model</Text>
        <ModelSwitchSection agentId={props.agentId} hostId={props.host.id} theme={props.theme} startOpen />
      </View>
    </PopoverBody>
  );
}
