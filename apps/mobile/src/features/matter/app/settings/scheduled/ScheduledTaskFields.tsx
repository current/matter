import { DatePicker } from "@expo/ui/swift-ui";
import { datePickerStyle, labelsHidden } from "@expo/ui/swift-ui/modifiers";
import type { MenuAction } from "@react-native-menu/menu";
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
  ComposerDictationButton,
  ComposerDictationError,
  ComposerDictationLevelPill,
  VoiceWaveform,
} from "../../../../voice-input/ComposerDictationControl";
import type { useVoiceInputController } from "../../../../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../../../../voice-input/voiceInputPresentation";
import { AccessibleMenuView } from "../../ui/AccessibleMenuView";
import { selectionHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MNativeControl } from "../../ui/MNativeControl";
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
  /**
   * Why a save was refused over this field. The form then scrolls here and VoiceOver lands on
   * the field, which reads the reason as its hint.
   */
  readonly error?: string | null;
  /** Prints the error under the field too, for one whose section footer can be a screen away. */
  readonly showsError?: boolean;
  /** Wraps a long value (an address) onto more lines; Return still ends editing. */
  readonly multiline?: boolean;
  readonly secure?: boolean;
}) {
  const tint = useMatterTint();
  const reveal = use(FormErrorReveal);
  const row = useRef<ComponentRef<typeof View>>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const attempt = reveal?.attempt ?? 0;
  const error = props.error || null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports its native views after a failed save so the form can scroll to them
  useEffect(() => {
    if (attempt > 0 && error !== null && row.current && input.current)
      reveal?.found({
        view: row.current,
        control: input.current,
        ownsError: props.showsError === true,
      });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per failed save, not as the error text changes
  }, [attempt]);
  const invalid = props.invalid || error !== null;
  const label = (
    <MText
      variant={props.stacked ? "footnote" : "body"}
      color={props.stacked ? "secondaryLabel" : "label"}
      style={props.stacked ? null : styles.label}
    >
      {props.title}
    </MText>
  );
  const field = (
    <>
      {label}
      <TextInput
        ref={input}
        accessibilityLabel={props.title}
        accessibilityHint={error ?? undefined}
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor={MatterColors.placeholder}
        editable={!props.disabled}
        secureTextEntry={props.secure}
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
            color: invalid
              ? MatterColors.errorInk
              : props.disabled
                ? MatterColors.tertiaryLabel
                : MatterColors.label,
          },
        ]}
      />
    </>
  );
  return (
    <View
      ref={row}
      collapsable={false}
      style={[
        styles.row,
        styles.stacked,
        props.stacked ? styles.stackedField : styles.inlineField,
        props.showsError && error !== null ? styles.errorRow : null,
      ]}
    >
      {/* The label and the field keep their line, so an error can sit under both. */}
      {props.stacked ? field : <View style={styles.line}>{field}</View>}
      {props.showsError && error !== null ? (
        <MText variant="footnote" color="errorInk" accessibilityRole="alert">
          {error}
        </MText>
      ) : null}
    </View>
  );
}

const PROMPT_LINE_HEIGHT = 22;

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
  const presentation = resolveVoiceComposerPresentation(voice.state, m);
  const phase = voice.state.phase;
  // The bars cover an empty prompt from the start of recording until the transcript lands; a
  // prompt that already had text stays readable and its level floats above it instead.
  const dictationCoversDraft =
    !voice.draftHadText &&
    (phase === "recording" || phase === "transcribing" || phase === "post-processing");
  const dictationLevelFloats =
    voice.draftHadText && (phase === "recording" || phase === "transcribing");
  return (
    <View style={styles.promptRow}>
      <View style={styles.promptLine}>
        {dictationLevelFloats ? (
          <View pointerEvents="none" style={styles.levelPill}>
            <ComposerDictationLevelPill audioLevels={voice.audioLevels} />
          </View>
        ) : null}
        <View style={styles.grow}>
          {/* Kept mounted at opacity 0 so the prompt keeps its height, caret and focus. */}
          <TextInput
            accessibilityLabel={gt`Prompt`}
            accessibilityElementsHidden={dictationCoversDraft}
            importantForAccessibility={dictationCoversDraft ? "no-hide-descendants" : "auto"}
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
            style={[
              styles.input,
              styles.promptInput,
              { color: MatterColors.label, opacity: dictationCoversDraft ? 0 : 1 },
            ]}
          />
          {dictationCoversDraft ? (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              pointerEvents="none"
              style={styles.promptWave}
            >
              <VoiceWaveform audioLevels={voice.audioLevels} height={PROMPT_LINE_HEIGHT} />
            </View>
          ) : null}
        </View>
        <ComposerDictationButton
          state={voice.state}
          statusLabel={presentation.statusLabel}
          isAvailable={voice.isAvailable}
          disabled={props.disabled}
          onStart={voice.start}
          onStop={voice.stop}
          onCancel={voice.cancel}
        />
      </View>
      <ComposerDictationError
        error={phase === "error" ? voice.state.error : null}
        code={voice.state.errorCode}
        onDismiss={voice.cancel}
      />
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
  return (
    <View style={styles.row}>
      <MText style={styles.grow}>{props.title}</MText>
      {props.trailing ? <MText color="secondaryLabel">{props.trailing}</MText> : null}
      <MNativeControl
        kind={
          props.components.length > 1
            ? "dateTime"
            : props.components[0] === "date"
              ? "date"
              : "time"
        }
      >
        <DatePicker
          title={props.title}
          selection={props.value}
          displayedComponents={[...props.components]}
          onDateChange={(date) => {
            if (!props.disabled) props.onChange(date);
          }}
          modifiers={[datePickerStyle("compact"), labelsHidden()]}
        />
      </MNativeControl>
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
    <AccessibleMenuView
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
    </AccessibleMenuView>
  );
}

/** Where a refused save shows on the form: an error line, or the field it is about. */
export interface FormErrorPlace {
  /** The line or row to bring into view. */
  readonly view: ComponentRef<typeof View>;
  /** A field's own control, where VoiceOver lands. An error line has none. */
  readonly control?: ComponentRef<typeof TextInput>;
  /** The field prints its error itself, so no footer line belongs to it. */
  readonly ownsError?: boolean;
}

/**
 * A form's failed saves: `attempt` counts them, and every field and footer showing an error
 * then hands itself to `found`, so the form can bring the first one into view.
 */
export const FormErrorReveal = createContext<{
  readonly attempt: number;
  readonly found: (place: FormErrorPlace) => void;
} | null>(null);

/** A section footer that can carry an error line under its explanation. */
export function Footer(props: { readonly children?: ReactNode; readonly error?: string | null }) {
  const reveal = use(FormErrorReveal);
  const line = useRef<ComponentRef<typeof View>>(null);
  const attempt = reveal?.attempt ?? 0;
  const failed = Boolean(props.error);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports its native view after a failed save so the form can scroll to it
  useEffect(() => {
    if (attempt > 0 && failed && line.current) reveal?.found({ view: line.current });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- once per failed save, not as the error text changes
  }, [attempt]);
  if (!props.children && !props.error) return null;
  return (
    <View style={styles.footer}>
      {props.error ? (
        // One element, so VoiceOver focus sent here (an error about no one field) lands on it.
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
  stacked: { flexDirection: "column", alignItems: "stretch", justifyContent: "center", gap: 4 },
  errorRow: { paddingBottom: MatterSpace.rowVertical },
  stackedField: { paddingBottom: 0, gap: 0 },
  inlineField: { paddingVertical: 4 },
  line: { flexDirection: "row", alignItems: "center", gap: 12 },
  label: { flexShrink: 0, maxWidth: "50%" },
  grow: { flex: 1, minWidth: 0 },
  input: { fontSize: 17, letterSpacing: -0.43, padding: 0, minHeight: MatterSpace.rowMinHeight },
  inlineInput: { flex: 1, textAlign: "right" },
  promptRow: { paddingHorizontal: 16, paddingVertical: MatterSpace.rowVertical, gap: 6 },
  promptLine: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  promptInput: { minHeight: 88, lineHeight: PROMPT_LINE_HEIGHT },
  promptWave: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    height: PROMPT_LINE_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
  },
  levelPill: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "100%",
    zIndex: 10,
    paddingBottom: 4,
  },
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
