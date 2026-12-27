import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useReducer } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { ScheduledJob } from "../../shared/rpc";
import { entryAt, parseTime, readTimeField, withHour, withMinute, type TimeDraft, type TimeEntry } from "./edit-session";
import { quickTimes, type TimedRow } from "./reservation-time";
import { relativeLabel, relativeSpoken } from "./local-time";
import { SpokenText } from "./spoken-text";

type Theme = PluginScreenProps["theme"];

const HOUR_ROWS = [0, 8, 16].map((first) => Array.from({ length: 8 }, (_, index) => first + index));
const MINUTE_ROWS = [0, 30].map((first) => Array.from({ length: 6 }, (_, index) => first + index * 5));
const two = (value: number) => String(value).padStart(2, "0");

function createTimeEditorStyles(theme: Theme, compact: boolean) {
  const { colors } = theme;
  return {
    iconButton: { width: 36, height: 36, borderRadius: 6, alignItems: "center" as const, justifyContent: "center" as const },
    pressed: { backgroundColor: colors.surface2 },
    disabled: { opacity: 0.4 },
    edit: { gap: 8, marginBottom: 6 },
    editLine: { flexDirection: "row" as const, alignItems: "center" as const, gap: compact ? 4 : 8 },
    editInput: {
      width: compact ? 74 : 92,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 6,
      paddingHorizontal: 8,
      paddingVertical: 4,
      color: colors.foreground,
      fontSize: compact ? 19 : 22,
      fontVariant: ["tabular-nums" as const],
    },
    segments: {
      alignSelf: "flex-start" as const,
      flexDirection: "row" as const,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 6,
      overflow: "hidden" as const,
    },
    segment: { paddingHorizontal: compact ? 9 : 12, paddingVertical: 6 },
    segmentActive: { backgroundColor: colors.surface2 },
    segmentText: { color: colors.foregroundMuted, fontSize: 13, fontWeight: "500" as const },
    segmentTextActive: { color: colors.foreground },
    grid: { gap: 3, maxWidth: 360 },
    gridTitle: { color: colors.foregroundMuted, fontSize: 11 },
    gridRow: { flexDirection: "row" as const, gap: 3 },
    cell: {
      flex: 1, height: compact ? 32 : 28, borderRadius: 5, borderWidth: 1, borderColor: colors.border,
      alignItems: "center" as const, justifyContent: "center" as const,
    },
    cellActive: { backgroundColor: colors.accent, borderColor: colors.accent },
    cellText: { color: colors.foreground, fontSize: 13, fontVariant: ["tabular-nums" as const] },
    cellTextActive: { color: colors.accentForeground, fontWeight: "600" as const },
    quick: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 6 },
    quickChip: { borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
    save: { backgroundColor: colors.accent },
    editHint: { color: colors.foregroundMuted, fontSize: 12 },
    editError: { color: colors.statusDanger, fontSize: 12 },
  };
}

export function TimeEditor(props: {
  job: TimedRow & Pick<ScheduledJob, "title" | "waiting">;
  now: number;
  compact: boolean;
  stackDays?: boolean;
  theme: Theme;
  time: TimeDraft;
  onChange(entry: TimeEntry): void;
  locked?: boolean;
  onSave(dueAt: string): void;
  onCancel(): void;
}) {
  const { job, now, theme } = props;
  const styles = createTimeEditorStyles(theme, props.compact);
  const { entry } = props.time;
  const { text, day } = entry;
  const field = readTimeField(props.time, job, !!props.locked);
  const { choices, feedback, disabled: blocked } = field;
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const save = () => {
    const result = field.save();
    if (result.kind === "close") props.onCancel();
    else if (result.kind === "move") props.onSave(result.dueAt);
    else if (!blocked) redraw();
  };
  const typed = parseTime(text);
  const daysBelow = props.stackDays || (props.compact && choices.length > 2);

  const days = (
    <View style={styles.segments} accessibilityRole="radiogroup">
      {choices.map((choice) => {
        const active = choice.offset === day;
        return (
          <Pressable
            key={choice.offset}
            accessibilityRole="radio"
            accessibilityState={{ checked: active }}
            hitSlop={{ top: 6, bottom: 6 }}
            onPress={() => props.onChange({ ...entry, day: choice.offset, dayChosen: true })}
            style={[styles.segment, active ? styles.segmentActive : null]}
          >
            <Text style={[styles.segmentText, active ? styles.segmentTextActive : null]}>{choice.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );

  const grid = (title: string, rows: number[][], chosen: number | undefined, label: (value: number) => string, onPick: (value: number) => TimeEntry) => (
    <View style={styles.grid}>
      <Text style={styles.gridTitle}>{title}</Text>
      {rows.map((row) => (
        <View key={row[0]} style={styles.gridRow}>
          {row.map((value) => {
            const active = value === chosen;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityLabel={`${title} ${value}`}
                accessibilityState={{ selected: active }}
                onPress={() => props.onChange(onPick(value))}
                style={({ pressed }) => [styles.cell, active ? styles.cellActive : null, pressed && !active ? styles.pressed : null]}
              >
                <Text style={[styles.cellText, active ? styles.cellTextActive : null]}>{label(value)}</Text>
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );

  return (
    <View style={styles.edit}>
      <View style={styles.quick}>
        {quickTimes(job, now).map((choice) => {
          const unavailable = !!props.locked || !!choice.problem;
          return (
            <Pressable
              key={choice.label}
              accessibilityRole="button"
              accessibilityLabel={choice.spoken}
              accessibilityHint={choice.problem ?? undefined}
              accessibilityState={{ disabled: unavailable }}
              disabled={unavailable}
              onPress={() => props.onSave(choice.dueAt)}
              style={({ pressed }) => [styles.quickChip, unavailable ? styles.disabled : null, pressed ? styles.pressed : null]}
            >
              <Text style={styles.cellText}>{choice.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.editLine}>
        <TextInput
          value={text}
          onChangeText={(value) => props.onChange(entryAt(props.time, job, value))}
          // On a phone the keyboard would cover the grid.
          autoFocus={Platform.OS === "web"}
          selectTextOnFocus
          maxLength={5}
          placeholder="HH:MM"
          placeholderTextColor={theme.colors.foregroundMuted}
          keyboardType="number-pad"
          returnKeyType="done"
          accessibilityLabel={`New time for ${job.title ?? "Untitled agent"}`}
          onSubmitEditing={save}
          onKeyPress={(event) => {
            if (event.nativeEvent.key === "Escape") props.onCancel();
          }}
          style={styles.editInput}
        />
        {daysBelow ? null : days}
        <View style={{ flex: 1 }} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          hitSlop={8}
          onPress={props.onCancel}
          style={({ pressed }) => [styles.iconButton, pressed ? styles.pressed : null]}
        >
          <Icon name="X" size={18} color={theme.colors.foregroundMuted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save time"
          accessibilityState={{ disabled: blocked }}
          hitSlop={8}
          disabled={blocked}
          onPress={save}
          style={[styles.iconButton, styles.save, blocked ? styles.disabled : null]}
        >
          <Icon name="Check" size={18} color={theme.colors.accentForeground} />
        </Pressable>
      </View>
      {daysBelow ? days : null}
      {grid("Hour", HOUR_ROWS, typed?.hours, two, (hour) => withHour(props.time, job, hour))}
      {grid("Minute", MINUTE_ROWS, typed?.minutes, (minute) => `:${two(minute)}`, (minute) => withMinute(props.time, job, minute))}
      {feedback.kind === "problem" ? (
        <Text style={styles.editError} accessibilityLiveRegion="polite">
          {feedback.message}
        </Text>
      ) : (
        <SpokenText style={styles.editHint} spoken={`${job.waiting ? "Checks again" : "Continues"} ${relativeSpoken(feedback.dueAt, now)}.`}>
          {job.waiting ? "Checks again" : "Continues"} {relativeLabel(feedback.dueAt, now)}.
        </SpokenText>
      )}
    </View>
  );
}
