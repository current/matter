import { DatePicker, Host } from "@expo/ui/swift-ui";
import { datePickerStyle, labelsHidden } from "@expo/ui/swift-ui/modifiers";
import { MenuView, type MenuAction } from "@react-native-menu/menu";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { createContext, use, useEffect, useRef, type ComponentRef, type ReactNode } from "react";
import {
  StyleSheet,
  TextInput,
  useColorScheme,
  View,
  type KeyboardTypeOptions,
} from "react-native";

import type { ComposerEditorSelection } from "../../../../../components/ComposerEditor";
import {
  ComposerDictationCancelAction,
  ComposerDictationError,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
} from "../../../../voice-input/ComposerDictationControl";
import type { useVoiceInputController } from "../../../../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../../../../voice-input/voiceInputPresentation";
import { selectionHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, MatterSpace, useMatterTint } from "../../ui/tokens";
import { isWeekdays, repeatLabel, WEEK_DAYS, WEEKDAYS, weekdayLabel } from "./scheduledTaskFormat";

/** A form field bound to the draft as it is typed. Long labels sit above their field. */
export function FieldRow(props: {
  readonly title: string;
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  readonly placeholder?: string;
  readonly keyboardType?: KeyboardTypeOptions;
  readonly autoCapitalize?: "none" | "sentences";
  readonly disabled?: boolean;
  readonly stacked?: boolean;
  readonly invalid?: boolean;
  /** Wraps a long value (an address) onto more lines; Return still ends editing. */
  readonly multiline?: boolean;
}) {
  const tint = useMatterTint();
  return (
    <View style={[styles.row, props.stacked ? styles.stacked : null]}>
      <MText
        variant={props.stacked ? "footnote" : "body"}
        color={props.stacked ? "secondaryLabel" : "label"}
        style={props.stacked ? null : styles.label}
      >
        {props.title}
      </MText>
      <TextInput
        accessibilityLabel={props.title}
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor={MatterColors.placeholder}
        editable={!props.disabled}
        keyboardType={props.keyboardType}
        autoCapitalize={props.autoCapitalize ?? "none"}
        autoCorrect={false}
        returnKeyType="done"
        multiline={props.multiline}
        submitBehavior={props.multiline ? "blurAndSubmit" : undefined}
        scrollEnabled={props.multiline ? false : undefined}
        cursorColor={tint}
        selectionColor={tint}
        allowFontScaling
        style={[
          styles.input,
          props.stacked ? null : styles.inlineInput,
          {
            color: props.invalid
              ? MatterColors.red
              : props.disabled
                ? MatterColors.tertiaryLabel
                : MatterColors.label,
          },
        ]}
      />
    </View>
  );
}

/** The task's prompt, with dictation like the composer's. */
export function PromptRow(props: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly selection: ComposerEditorSelection;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
  readonly disabled: boolean;
  readonly voiceInput: ReturnType<typeof useVoiceInputController>;
}) {
  const gt = useGT();
  const m = useMessages();
  const tint = useMatterTint();
  const voice = props.voiceInput;
  const presentation = resolveVoiceComposerPresentation(voice.state, voice.elapsedSeconds, m);
  const dictating = presentation.statusKind === "active";
  return (
    <View style={styles.promptRow}>
      <View style={styles.promptLine}>
        <TextInput
          accessibilityLabel={gt`Prompt`}
          value={props.value}
          onChangeText={props.onChange}
          selection={props.selection}
          onSelectionChange={({ nativeEvent }) => props.onChangeSelection(nativeEvent.selection)}
          editable={!props.disabled && !voice.freezesEditor}
          multiline
          scrollEnabled={false}
          textAlignVertical="top"
          placeholder={gt`What should the agent do each time?`}
          placeholderTextColor={MatterColors.placeholder}
          cursorColor={tint}
          selectionColor={tint}
          allowFontScaling
          style={[styles.input, styles.promptInput, { color: MatterColors.label }]}
        />
        {voice.isAvailable && !dictating ? (
          <ComposerDictationStartAction
            state={voice.state}
            isAvailable={voice.isAvailable}
            disabled={props.disabled}
            onStart={voice.start}
            onCancel={voice.cancel}
          />
        ) : null}
      </View>
      <ComposerDictationError
        error={voice.state.phase === "error" ? voice.state.error : null}
        onDismiss={voice.cancel}
      />
      {dictating ? (
        <ComposerDictationToolbar showsDictation>
          <View style={styles.dictation}>
            <ComposerDictationCancelAction presentation={presentation} onCancel={voice.cancel} />
            <ComposerDictationStatus
              audioLevels={voice.audioLevels}
              elapsedSeconds={voice.elapsedSeconds}
              phase={voice.state.phase}
              presentation={presentation}
            />
            <ComposerDictationPrimaryAction
              state={voice.state}
              presentation={presentation}
              isAvailable={voice.isAvailable}
              disabled={props.disabled}
              onStart={voice.start}
              onConfirm={voice.stop}
              onCancel={voice.cancel}
            />
          </View>
        </ComposerDictationToolbar>
      ) : null}
    </View>
  );
}

/** A title with SwiftUI's compact date picker, as Calendar's Starts row. */
export function DateRow(props: {
  readonly title: string;
  readonly value: Date;
  readonly components: ReadonlyArray<"date" | "hourAndMinute">;
  readonly trailing?: string;
  readonly disabled?: boolean;
  readonly onChange: (value: Date) => void;
}) {
  const tint = useMatterTint();
  return (
    <View style={styles.row}>
      <MText style={styles.grow}>{props.title}</MText>
      {props.trailing ? <MText color="secondaryLabel">{props.trailing}</MText> : null}
      <Host matchContents seedColor={tint}>
        <DatePicker
          title={props.title}
          selection={props.value}
          displayedComponents={[...props.components]}
          onDateChange={(date) => {
            if (!props.disabled) props.onChange(date);
          }}
          modifiers={[datePickerStyle("compact"), labelsHidden()]}
        />
      </Host>
    </View>
  );
}

/** Which days a daily task runs on: presets plus each day, toggled with the menu kept open. */
export function RepeatRow(props: {
  readonly weekdays: ReadonlyArray<number>;
  readonly disabled?: boolean;
  readonly onChange: (weekdays: ReadonlyArray<number>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const scheme = useColorScheme();
  const value = repeatLabel(props.weekdays, m, locale);
  const actions: MenuAction[] = [
    {
      id: "presets",
      title: "",
      displayInline: true,
      subactions: [
        {
          id: "every_day",
          title: gt`Every Day`,
          state: props.weekdays.length === 7 ? "on" : "off",
        },
        {
          id: "weekdays",
          title: gt`Weekdays`,
          state: isWeekdays(props.weekdays) ? "on" : "off",
        },
      ],
    },
    {
      id: "days",
      title: "",
      displayInline: true,
      subactions: WEEK_DAYS.map((day) => ({
        id: String(day),
        title: weekdayLabel(day, locale, "long"),
        state: props.weekdays.includes(day) ? ("on" as const) : ("off" as const),
        attributes: { keepsMenuPresented: true },
      })),
    },
  ];
  const row = (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${gt`Repeat`}, ${value}`}
      accessibilityState={{ disabled: props.disabled === true }}
      style={styles.row}
    >
      <MText color={props.disabled ? "tertiaryLabel" : "label"} style={styles.grow}>
        {gt({ context: "noun, which days a task repeats on" })`Repeat`}
      </MText>
      <View style={styles.menuValue}>
        <MText color="secondaryLabel" numberOfLines={2} style={styles.valueText}>
          {value}
        </MText>
        <MSymbol
          name="chevron.up.chevron.down"
          size={13}
          weight="medium"
          color={props.disabled ? "tertiaryLabel" : "secondaryLabel"}
        />
      </View>
    </View>
  );
  if (props.disabled) return row;
  return (
    <MenuView
      actions={actions}
      themeVariant={scheme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      isAnchoredToRight
      onPressAction={({ nativeEvent }) => {
        const id = nativeEvent.event;
        selectionHaptic();
        if (id === "every_day") return props.onChange([...WEEK_DAYS]);
        if (id === "weekdays") return props.onChange([...WEEKDAYS]);
        const day = WEEK_DAYS.find((entry) => String(entry) === id);
        if (day === undefined) return;
        props.onChange(
          props.weekdays.includes(day)
            ? props.weekdays.filter((entry) => entry !== day)
            : [...props.weekdays, day],
        );
      }}
    >
      {row}
    </MenuView>
  );
}

/**
 * A form's failed saves: `attempt` counts them, and every footer showing an error then hands
 * its line to `found`, so the form can bring the first one into view.
 */
export const FormErrorReveal = createContext<{
  readonly attempt: number;
  readonly found: (line: ComponentRef<typeof View>) => void;
} | null>(null);

/** A section footer that can carry an error line under its explanation. */
export function Footer(props: { readonly children?: ReactNode; readonly error?: string | null }) {
  const reveal = use(FormErrorReveal);
  const line = useRef<ComponentRef<typeof View>>(null);
  const attempt = reveal?.attempt ?? 0;
  const failed = Boolean(props.error);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports its native view after a failed save so the form can scroll to it
  useEffect(() => {
    if (attempt > 0 && failed && line.current) reveal?.found(line.current);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per failed save, not as the error text changes
  }, [attempt]);
  if (!props.children && !props.error) return null;
  return (
    <View style={styles.footer}>
      {props.error ? (
        // One element, so VoiceOver focus sent here after a failed save lands on the error.
        <View ref={line} collapsable={false} accessible accessibilityRole="alert">
          <MText variant="footnote" color="errorInk">
            {props.error}
          </MText>
        </View>
      ) : null}
      {props.children ? (
        // Guidance on when a routine runs decides what gets saved: it reads at 4.5:1.
        <MText variant="footnote" color="secondaryInk">
          {props.children}
        </MText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  stacked: { flexDirection: "column", alignItems: "stretch", gap: 4 },
  label: { flexShrink: 0, maxWidth: "50%" },
  grow: { flex: 1, minWidth: 0 },
  input: { fontSize: 17, letterSpacing: -0.43, padding: 0, minHeight: 22 },
  inlineInput: { flex: 1, textAlign: "right" },
  promptRow: { paddingHorizontal: 16, paddingVertical: MatterSpace.rowVertical, gap: 6 },
  promptLine: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  promptInput: { flex: 1, minHeight: 110, lineHeight: 22 },
  dictation: { height: 44, flexDirection: "row", alignItems: "center" },
  menuValue: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    flexShrink: 1,
    maxWidth: "60%",
  },
  valueText: { flexShrink: 1, textAlign: "right" },
  footer: { paddingHorizontal: 16, paddingTop: 7, gap: 4 },
});
