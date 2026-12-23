import {
  secretRequestAnswerInput,
  secretRequestDisplay,
  secretRequestFailureMessage,
  secretRequestLink,
  secretRequestPrivacyNote,
  type SecretRequestItem,
} from "@t3tools/client-runtime/secret-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type SecretProviderId,
  type SecretRequestAnswerInput,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  useColorScheme,
  View,
  type TextInputInstance,
} from "react-native";

import { tryOpenExternalUrl } from "../../../../../lib/openExternalUrl";
import { serverEnvironment } from "../../../../../state/server";
import { useEnvironmentScope } from "../../../../../state/session";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { ChatSwap } from "../ChatMotionHeight";
import { AccessibleMenuView } from "../../ui/AccessibleMenuView";
import { errorHaptic, selectionHaptic, successHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import {
  MatterColors,
  MatterSpace,
  useMatterFillInk,
  useMatterGlyphScale,
  useMatterTint,
  useMatterTintFill,
} from "../../ui/tokens";
import { CardHeader, CardNote, CardSurface } from "./cardSurface";
import type { MatterChatCardProps } from "./index";
import { useOperateAccess } from "./operateAccess";
import {
  secretCardCanSave,
  secretCardFields,
  secretCardFilled,
  secretCardKeysToClear,
  secretCardPickedSource,
  secretCardReferenceSave,
  secretCardSaveInput,
  secretCardSourceActions,
  secretCardSources,
  type SecretCardField,
} from "./secretFields";
import { SettledRow } from "./SettledRow";

const NO_KEYS: ReadonlySet<string> = new Set();

/** An agent asks for a secret: masked fields while it waits, then one quiet line with the outcome. */
export function SecretCard(props: MatterChatCardProps) {
  const m = useMessages();
  const { item, visibility } = props.entry;
  if (item.type !== "secret_request") return null;
  const display = secretRequestDisplay(item, visibility, m);
  return (
    <ChatSwap swapKey={display.kind}>
      {display.kind === "pending" ? (
        <PendingSecretForm environmentId={props.environmentId} item={item} />
      ) : (
        <SettledRow
          symbol={
            display.kind === "pending-elsewhere"
              ? "lock"
              : display.outcome === "saved"
                ? "checkmark.shield"
                : "minus.circle"
          }
          tone={display.kind === "answered" && display.outcome === "saved" ? "green" : "secondary"}
          label={item.label}
          detail={display.label}
        />
      )}
    </ChatSwap>
  );
}

/**
 * The typed values live in a ref and the native fields, never in React state: only which fields
 * hold text is state, for Save. They leave the ref as the answer goes out.
 */
function PendingSecretForm(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SecretRequestItem;
}) {
  const gt = useGT();
  const m = useMessages();
  const tint = useMatterTint();
  const scale = useMatterGlyphScale();
  const { item } = props;
  const access = useOperateAccess(props.environmentId);
  const answer = useAtomCommand(serverEnvironment.answerSecretRequest, {
    label: "answer secret request",
    // The failure cause holds the request; keep it out of the console.
    reportFailure: false,
    reportDefect: false,
  });
  const fields = secretCardFields(item, m);
  const config = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  // The server accepts a reference answer only with this scope; without it the card is typed.
  const canUseReferences = useEnvironmentScope(props.environmentId, AuthProvidersManageScope);
  const sources = secretCardSources(item, canUseReferences, config, m);
  const [sourceId, setSourceId] = useState<SecretProviderId | null>(null);
  const source = sources.find((candidate) => candidate.id === sourceId) ?? null;
  const values = useRef(new Map<string, string>());
  // A reference names where the secret lives, not the secret, but stays out of state all the same.
  const reference = useRef("");
  const inputRefs = useRef<Array<TextInputInstance | null>>([]);
  // A submit key and a tap can both land before a re-render; this guard is synchronous.
  const inFlight = useRef(false);
  const [filled, setFilled] = useState(NO_KEYS);
  const [referenceFilled, setReferenceFilled] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- typed secrets must not outlive the card
  useEffect(() => {
    const typed = values.current;
    return () => typed.clear();
  }, []);

  const disabled = access !== "granted" || submitting;
  const link = secretRequestLink(item);

  const change = (field: SecretCardField, text: string) => {
    values.current.set(field.key, text);
    setFilled((current) => secretCardFilled(current, field.key, text));
    if (error !== null) setError(null);
  };

  const changeReference = (text: string) => {
    reference.current = text;
    setReferenceFilled(text.trim().length > 0);
    if (error !== null) setError(null);
  };

  // Stable, or React would run its cleanup, and forget the reference, on every render.
  const referenceFieldRef = useCallback(
    (_node: TextInputInstance | null) => () => {
      reference.current = "";
      setReferenceFilled(false);
    },
    [],
  );

  /** Empties the masked fields, natively too, before they leave the screen or the answer goes out. */
  const clearMasked = () => {
    const cleared = secretCardKeysToClear(fields);
    fields.forEach((field, index) => {
      if (!cleared.has(field.key)) return;
      values.current.delete(field.key);
      inputRefs.current[index]?.clear();
    });
    setFilled((current) => new Set([...current].filter((key) => !cleared.has(key))));
  };

  const choose = (next: SecretProviderId | null) => {
    if (next === sourceId) return;
    selectionHaptic();
    if (next !== null) clearMasked();
    setSourceId(next);
    setError(null);
  };

  const save = () => {
    if (inFlight.current || access !== "granted") return;
    if (source === null) {
      const input = secretCardSaveInput(item, values.current);
      if (input !== null) void send(input);
      return;
    }
    const result = secretCardReferenceSave(item, source, reference.current);
    if (result === null) return;
    if (result.type === "invalid") {
      errorHaptic();
      setError(result.message);
      return;
    }
    void send(result.input);
  };

  const send = async (input: SecretRequestAnswerInput) => {
    if (inFlight.current || access !== "granted") return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    clearMasked();
    const result = await answer({ environmentId: props.environmentId, input }).finally(() => {
      inFlight.current = false;
      setSubmitting(false);
    });
    if (result._tag === "Success") {
      values.current.clear();
      reference.current = "";
      successHaptic();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    errorHaptic();
    setError(secretRequestFailureMessage(squashAtomCommandFailure(result), m));
  };

  const decline = () => {
    const input = secretRequestAnswerInput(item, { type: "decline" });
    if (input !== null) void send(input);
  };

  const canSave =
    !disabled && (source === null ? secretCardCanSave(fields, filled) : referenceFilled);

  return (
    <CardSurface>
      <CardHeader symbol="key.fill" title={item.label} />
      {item.reason.trim() ? (
        <MText variant="subheadline" selectable>
          {item.reason}
        </MText>
      ) : null}
      {link !== null ? (
        <Pressable
          accessibilityRole="link"
          onPress={() => {
            selectionHaptic();
            void tryOpenExternalUrl(link.href, "secret-request");
          }}
          style={({ pressed }) => [styles.link, { opacity: pressed ? 0.6 : 1 }]}
        >
          <MText variant="body" style={[styles.flexText, { color: tint }]}>
            {gt`Open ${{ host: link.host }}`}
          </MText>
          <MSymbol name="arrow.up.right" size={13 * scale} weight="semibold" tintColor={tint} />
        </Pressable>
      ) : null}
      <View style={styles.fields}>
        {sources.length > 0 ? (
          <SourcePicker sources={sources} chosen={source} disabled={disabled} onChoose={choose} />
        ) : null}
        {source === null ? (
          fields.map((field, index) => (
            <SecretField
              key={field.key}
              field={field}
              editable={!disabled}
              onMount={(node) => {
                inputRefs.current[index] = node;
              }}
              onChangeText={(text) => change(field, text)}
              // Save reads the ref, so a value typed just before Done is never missed.
              onSubmitEditing={() => {
                if (field.returnKeyType === "next") inputRefs.current[index + 1]?.focus();
                else save();
              }}
            />
          ))
        ) : (
          <View style={[styles.field, { opacity: disabled ? 0.6 : 1 }]}>
            <TextInput
              accessibilityLabel={gt`${{ label: item.label }} reference in ${{ source: source.label }}`}
              placeholder={source.referencePlaceholder}
              placeholderTextColor={MatterColors.placeholder}
              // Its text leaves with it, so Save never sends a reference that isn't on screen.
              ref={referenceFieldRef}
              editable={!disabled}
              autoCorrect={false}
              autoCapitalize="none"
              autoComplete="off"
              textContentType="none"
              importantForAutofill="no"
              spellCheck={false}
              returnKeyType="done"
              submitBehavior="blurAndSubmit"
              onChangeText={changeReference}
              onSubmitEditing={save}
              style={[styles.input, { color: MatterColors.label }]}
            />
          </View>
        )}
      </View>
      {access === "denied" ? (
        <CardNote>{gt`This connection can't answer this request.`}</CardNote>
      ) : access === "connecting" ? (
        <CardNote busy>{gt`Waiting for this chat's machine to connect.`}</CardNote>
      ) : null}
      {error !== null ? (
        <MText
          variant="footnote"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{ color: MatterColors.errorInk }}
        >
          {error}
        </MText>
      ) : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          disabled={disabled}
          hitSlop={8}
          onPress={() => {
            selectionHaptic();
            decline();
          }}
          style={({ pressed }) => [
            styles.decline,
            { opacity: disabled ? 0.45 : pressed ? 0.6 : 1 },
          ]}
        >
          <MText variant="body" style={{ color: tint }}>
            {gt({ context: "verb, refuses the secret request" })`Decline`}
          </MText>
        </Pressable>
        <View style={styles.flex} />
        <SaveButton
          title={gt`Save securely`}
          loading={submitting}
          disabled={!canSave}
          onPress={save}
        />
      </View>
      <View style={styles.privacy}>
        <MSymbol
          name="checkmark.shield"
          size={13 * scale}
          weight="semibold"
          tintColor={MatterColors.secondaryInk}
        />
        <MText variant="footnote" style={[styles.flexText, { color: MatterColors.secondaryInk }]}>
          {secretRequestPrivacyNote(item, m)}
        </MText>
      </View>
    </CardSurface>
  );
}

/**
 * Where the answer comes from, as a form's pop-up row: typed here, or read by the machine from one
 * of its secret providers (1Password and the like).
 */
function SourcePicker(props: {
  readonly sources: ReturnType<typeof secretCardSources>;
  readonly chosen: ReturnType<typeof secretCardSources>[number] | null;
  readonly disabled: boolean;
  readonly onChoose: (next: SecretProviderId | null) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const scale = useMatterGlyphScale();
  const dark = useColorScheme() === "dark";
  const { sources, chosen, disabled, onChoose } = props;
  const valueTitle = gt({ context: "menu item, type the secret into the card" })`Enter Value`;
  const current = chosen?.label ?? valueTitle;
  const actions = useMemo(
    () => secretCardSourceActions(sources, chosen?.id ?? null, valueTitle),
    [sources, chosen, valueTitle],
  );
  const title = gt({ context: "label, where the secret's value comes from" })`Source`;
  const row = (
    <View style={[styles.field, styles.sourceRow, { opacity: disabled ? 0.6 : 1 }]}>
      <MText variant="body" style={styles.flexText}>
        {title}
      </MText>
      <View style={styles.sourceValue}>
        <MText variant="body" style={[styles.flexText, { color: tint }]}>
          {current}
        </MText>
        <MSymbol
          name="chevron.up.chevron.down"
          size={12 * scale}
          weight="semibold"
          tintColor={tint}
        />
      </View>
    </View>
  );
  const accessibility = {
    accessible: true,
    accessibilityRole: "button",
    accessibilityLabel: title,
    accessibilityValue: { text: current },
    accessibilityHint: gt`Type the secret here, or have the machine read it from a secret provider`,
    accessibilityState: { disabled },
  } as const;
  if (disabled) return <View {...accessibility}>{row}</View>;
  return (
    <AccessibleMenuView
      {...accessibility}
      actions={actions}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      onPressAction={({ nativeEvent }) => {
        const next = secretCardPickedSource(sources, nativeEvent.event);
        if (next !== undefined) onChoose(next);
      }}
    >
      {row}
    </AccessibleMenuView>
  );
}

/** A filled field, masked with an eye to show it unless the request marks it `secret: false`. */
function SecretField(props: {
  readonly field: SecretCardField;
  readonly editable: boolean;
  readonly onMount: (node: TextInputInstance | null) => void;
  readonly onChangeText: (text: string) => void;
  readonly onSubmitEditing: () => void;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const [revealed, setRevealed] = useState(false);
  const { field, editable, onMount, onChangeText, onSubmitEditing } = props;
  return (
    <View style={styles.fieldGroup}>
      {field.showsLabel ? (
        // VoiceOver reads the label as the field's own; it isn't a second element.
        <MText
          variant="footnote"
          weight="600"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ color: MatterColors.secondaryInk }}
        >
          {field.label}
        </MText>
      ) : null}
      <View style={[styles.field, { opacity: editable ? 1 : 0.6 }]}>
        <TextInput
          ref={onMount}
          accessibilityLabel={field.accessibilityLabel}
          placeholder={field.placeholder}
          placeholderTextColor={MatterColors.placeholder}
          editable={editable}
          secureTextEntry={field.secret && !revealed}
          autoCorrect={false}
          autoCapitalize="none"
          autoComplete="off"
          textContentType="none"
          importantForAutofill="no"
          spellCheck={false}
          returnKeyType={field.returnKeyType}
          submitBehavior={field.returnKeyType === "next" ? "submit" : "blurAndSubmit"}
          onChangeText={onChangeText}
          onSubmitEditing={onSubmitEditing}
          style={[styles.input, { color: MatterColors.label }]}
        />
        {field.secret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={revealed ? gt`Hide secret` : gt`Show secret`}
            onPress={() => {
              selectionHaptic();
              setRevealed((value) => !value);
            }}
            style={({ pressed }) => [styles.reveal, { opacity: pressed ? 0.5 : 1 }]}
          >
            <MSymbol
              name={revealed ? "eye.slash" : "eye"}
              size={17 * Math.min(scale, 1.6)}
              tintColor={MatterColors.secondaryLabel}
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function SaveButton(props: {
  readonly title: string;
  readonly loading: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const fill = useMatterTintFill();
  const ink = useMatterFillInk();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      accessibilityState={{ disabled: props.disabled, busy: props.loading }}
      disabled={props.disabled || props.loading}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.save,
        {
          backgroundColor: fill,
          opacity: props.disabled && !props.loading ? 0.4 : pressed ? 0.75 : 1,
        },
      ]}
    >
      {props.loading ? <ActivityIndicator color={ink} /> : null}
      <MText variant="body" weight="600" style={{ color: ink }}>
        {props.title}
      </MText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  flexText: { flexShrink: 1 },
  link: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: MatterSpace.hit },
  fields: { gap: 12 },
  fieldGroup: { gap: 6 },
  field: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: MatterSpace.hit,
    borderRadius: 12,
    borderCurve: "continuous",
    backgroundColor: MatterColors.fill,
    paddingLeft: 12,
  },
  input: { flex: 1, fontSize: 17, paddingVertical: 11, paddingRight: 12 },
  sourceRow: {
    flexWrap: "wrap",
    justifyContent: "space-between",
    columnGap: 12,
    paddingVertical: 11,
    paddingRight: 12,
  },
  sourceValue: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 },
  reveal: {
    width: MatterSpace.hit,
    minHeight: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
  decline: { minHeight: MatterSpace.hit, justifyContent: "center", paddingHorizontal: 4 },
  save: {
    minHeight: MatterSpace.hit,
    paddingHorizontal: 22,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  privacy: { flexDirection: "row", alignItems: "center", gap: 6 },
});
