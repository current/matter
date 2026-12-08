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
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
} from "react-native";

import { tryOpenExternalUrl } from "../../../../../lib/openExternalUrl";
import { serverEnvironment } from "../../../../../state/server";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { ChatSwap } from "../ChatMotionHeight";
import { errorHaptic, selectionHaptic, successHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import {
  MatterColors,
  MatterSpace,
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
  secretCardSaveInput,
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
  const values = useRef(new Map<string, string>());
  const inputRefs = useRef<Array<TextInputInstance | null>>([]);
  // A submit key and a tap can both land before a re-render; this guard is synchronous.
  const inFlight = useRef(false);
  const [filled, setFilled] = useState(NO_KEYS);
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

  const send = async (reply: "save" | "decline") => {
    if (inFlight.current || access !== "granted") return;
    const input =
      reply === "save"
        ? secretCardSaveInput(item, values.current)
        : secretRequestAnswerInput(item, { type: "decline" });
    if (input === null) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    const cleared = secretCardKeysToClear(fields);
    fields.forEach((field, index) => {
      if (!cleared.has(field.key)) return;
      values.current.delete(field.key);
      inputRefs.current[index]?.clear();
    });
    setFilled((current) => new Set([...current].filter((key) => !cleared.has(key))));
    const result = await answer({ environmentId: props.environmentId, input }).finally(() => {
      inFlight.current = false;
      setSubmitting(false);
    });
    if (result._tag === "Success") {
      values.current.clear();
      successHaptic();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    errorHaptic();
    setError(secretRequestFailureMessage(squashAtomCommandFailure(result), m));
  };

  const canSave = !disabled && secretCardCanSave(fields, filled);

  return (
    <CardSurface>
      <CardHeader symbol="key.fill" tint={tint} title={item.label} />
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
        {fields.map((field, index) => (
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
              else void send("save");
            }}
          />
        ))}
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
            void send("decline");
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
          onPress={() => void send("save")}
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
      {props.loading ? <ActivityIndicator color={MatterColors.white} /> : null}
      <MText variant="body" weight="600" style={{ color: MatterColors.white }}>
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
