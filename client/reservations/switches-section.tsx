import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { outlined } from "../common/button-styles";
import { bodyText, dangerText, mutedText } from "../common/text-styles";
import { ModelSwitchSection, ScheduledSwitchCard, useSwitchChoices } from "./model-switch";
import { useSwitches } from "./use-switches";

type Theme = PluginSurfaceProps["theme"];
const SHOWN_CHATS = 8;

function ChatPicker({ hostId, theme, taken, onPick }: { hostId: string; theme: Theme; taken: ReadonlySet<string>; onPick(agentId: string): void }) {
  const { colors } = theme;
  const query = useSwitchChoices(hostId);
  const [filter, setFilter] = useState("");
  if (query.isPending) return <ActivityIndicator color={colors.foregroundMuted} />;
  if (!query.data) return <Text accessibilityRole="alert" style={dangerText(colors)}>Couldn’t load the chats.</Text>;
  const wanted = filter.trim().toLowerCase();
  const chats = query.data.chats.filter((chat) => !taken.has(chat.agentId) && (chat.title ?? "Untitled agent").toLowerCase().includes(wanted)).slice(0, SHOWN_CHATS);
  return (
    <View style={{ gap: 6 }}>
      <TextInput value={filter} onChangeText={setFilter} placeholder="Find a chat" placeholderTextColor={colors.foregroundMuted} accessibilityLabel="Find a chat"
        style={{ ...bodyText(colors), borderWidth: 1, borderColor: colors.border, borderRadius: 6, paddingVertical: 8, paddingHorizontal: 10 }} />
      {chats.map((chat) => (
        <Pressable key={chat.agentId} accessibilityRole="button" onPress={() => onPick(chat.agentId)}
          style={({ pressed }) => ({ paddingVertical: 8, paddingHorizontal: 10, borderRadius: 6, backgroundColor: pressed ? colors.surface2 : "transparent" })}>
          <Text style={bodyText(colors)} numberOfLines={1}>{chat.title ?? "Untitled agent"}</Text>
          <Text style={mutedText(colors)} numberOfLines={1}>{[chat.provider, chat.model].filter(Boolean).join(" · ")}</Text>
        </Pressable>
      ))}
      {chats.length ? null : <Text style={mutedText(colors)}>No chat found.</Text>}
    </View>
  );
}

/** Model switches of all chats, and the way to schedule one for a chat that has no reservation. */
export function SwitchesSection({ hostId, theme, onOpen }: { hostId: string; theme: Theme; onOpen?: (agentId: string) => void }) {
  const { colors } = theme;
  const query = useSwitches(hostId);
  const chats = useSwitchChoices(hostId).data?.chats;
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const scheduled = query.data?.switches ?? [];
  const taken = new Set(scheduled.map(({ agentId }) => agentId));
  // Once the chosen chat has its switch, its card is in the list above and the form is done.
  const showForm = adding && !(chosen && taken.has(chosen));
  const card = { backgroundColor: colors.surface1, borderRadius: 8, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 12 };
  const close = () => { setAdding(false); setChosen(null); };
  return (
    <View style={{ marginBottom: 24, gap: 12 }}>
      <Text accessibilityRole="header" style={{ ...mutedText(colors), marginLeft: 4 }}>Continue on another model</Text>
      {query.isError && !query.data ? <Text accessibilityRole="alert" style={dangerText(colors)}>Couldn’t load the model switches.</Text> : null}
      {scheduled.map((entry) => (
        <View key={entry.id} style={card}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ ...bodyText(colors), flex: 1, fontWeight: "600" }} numberOfLines={1}>{entry.title ?? "Untitled agent"}</Text>
            {onOpen && entry.workspaceId ? (
              <Pressable accessibilityRole="button" accessibilityLabel={`Open ${entry.title ?? "Untitled agent"}`} hitSlop={8} onPress={() => onOpen(entry.agentId)}>
                <Icon name="SquareArrowOutUpRight" size={18} color={colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
          <ScheduledSwitchCard entry={entry} hostId={hostId} theme={theme} />
        </View>
      ))}
      {showForm ? (
        <View style={card}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ ...bodyText(colors), flex: 1, fontWeight: "600" }} numberOfLines={1}>
              {chosen ? chats?.find(({ agentId }) => agentId === chosen)?.title ?? "Untitled agent" : "Which chat?"}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" hitSlop={8} onPress={close}>
              <Icon name="X" size={18} color={colors.foregroundMuted} />
            </Pressable>
          </View>
          {chosen ? <ModelSwitchSection key={chosen} agentId={chosen} hostId={hostId} theme={theme} startOpen />
            : <ChatPicker hostId={hostId} theme={theme} taken={taken} onPick={setChosen} />}
        </View>
      ) : (
        <Pressable accessibilityRole="button" onPress={() => { setChosen(null); setAdding(true); }} style={({ pressed }) => outlined(colors, pressed)}>
          <Icon name="Plus" size={16} color={colors.foreground} />
          <Text style={bodyText(colors)}>Schedule a model for a chat</Text>
        </Pressable>
      )}
    </View>
  );
}
