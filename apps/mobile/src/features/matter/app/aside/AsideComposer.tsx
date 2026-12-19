import { asideSendMode, type AsideActivity } from "@t3tools/client-runtime/matter/aside";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, useColorScheme, View } from "react-native";
import { useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle } from "react-native-reanimated";

import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { MatterNotice } from "../../kit/MatterNotice.matter";
import { useComposerRestPadding } from "../composer/ComposerCard";
import { ComposerCircle, useComposerQuietInk } from "../composer/ComposerRow";
import { ComposerSurface } from "../composer/ComposerSurface";
import { useComposerMetrics } from "../composer/useComposerMetrics";
import { errorHaptic, selectionHaptic } from "../ui/haptics";
import { useInterfaceFontFamilies } from "../ui/interfaceFontStore";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useLayoutMargin, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import { postAsideAction } from "./asideApi";
import { asideErrorMessage } from "./asideCopy";
import { pollAsideSoon, sendAsideMessage } from "./asideStore";

const KEYBOARD_GAP = 8;

export function useAsideComposerHeight() {
  const metrics = useComposerMetrics();
  return metrics.control + 2 * metrics.edgeInset + useComposerRestPadding();
}

/**
 * An Aside chat's composer: the chat composer's card with a plain field. An idle chat takes the
 * message as a new turn; a running one queues it, and a long press on Send offers to interrupt
 * instead. Empty while a turn runs, the circle is Stop.
 */
export function AsideComposer(props: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  readonly activity: AsideActivity;
  readonly sendBlocked: boolean;
  readonly onSent: () => void;
}) {
  const gt = useGT();
  const metrics = useComposerMetrics();
  const margin = useLayoutMargin();
  const bottom = useCardBottomPadding();
  const quietInk = useComposerQuietInk();
  const dark = useColorScheme() === "dark";
  const fontFamily = useInterfaceFontFamilies().regular;
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const running = props.activity === "running";
  const hasText = text.trim().length > 0;

  const send = async (interrupt: boolean) => {
    const prompt = text.trim();
    if (prompt.length === 0 || sending || stopping || props.sendBlocked) return;
    setSending(true);
    setError(null);
    setText("");
    try {
      await sendAsideMessage(
        props.environmentId,
        props.sessionId,
        prompt,
        asideSendMode(props.activity, interrupt),
      );
      props.onSent();
    } catch (cause) {
      errorHaptic();
      // The message goes back in the field unless something new was typed meanwhile.
      setText((current) => (current.length === 0 ? prompt : current));
      setError(cause);
    }
    setSending(false);
  };

  const stop = async () => {
    if (stopping || props.sendBlocked) return;
    setStopping(true);
    setError(null);
    try {
      await postAsideAction(props.environmentId, { sessionId: props.sessionId, action: "stop" });
      pollAsideSoon(props.environmentId, props.sessionId);
    } catch (cause) {
      errorHaptic();
      setError(cause);
    }
    setStopping(false);
  };

  const circle = hasText
    ? {
        kind: "send" as const,
        label: running ? gt({ context: "verb, send after the current turn" })`Queue` : gt`Send`,
        hint: running ? gt`Runs after the current turn. Touch and hold to interrupt instead.` : "",
        onPress: () => void send(false),
      }
    : running
      ? { kind: "stop" as const, label: gt`Stop`, hint: "", onPress: () => void stop() }
      : { kind: "send" as const, label: gt`Send`, hint: "", onPress: () => undefined };

  const placeholder = gt({ context: "Aside composer placeholder" })`Reply to Aside`;

  return (
    <Animated.View
      style={[{ paddingHorizontal: margin, paddingBottom: bottom.paddingBottom }, bottom.lift]}
    >
      {error !== null ? (
        <View style={styles.notice}>
          <MatterNotice
            floating
            tone="danger"
            message={asideErrorMessage(error, gt)}
            onDismiss={() => setError(null)}
            dismissLabel={gt`Dismiss`}
          />
        </View>
      ) : props.activity === "failed" && !props.sendBlocked ? (
        <View style={styles.notice}>
          <MatterNotice
            floating
            tone="warning"
            title={gt`This chat stopped with an error`}
            message={gt`Send a message to try again.`}
          />
        </View>
      ) : null}
      <ComposerSurface radius={metrics.radius}>
        <View
          style={[
            styles.editorRow,
            {
              paddingLeft: metrics.textInset,
              paddingRight: metrics.edgeInset,
              paddingVertical: metrics.edgeInset,
            },
          ]}
        >
          <TextInput
            multiline
            value={text}
            onChangeText={setText}
            placeholder={placeholder}
            placeholderTextColor={quietInk}
            accessibilityLabel={gt`Message`}
            selectionColor={dark ? "#FFFFFF" : "#000000"}
            style={[
              styles.field,
              {
                fontFamily,
                fontSize: metrics.text.fontSize,
                lineHeight: metrics.text.lineHeight,
                minHeight: metrics.control,
                maxHeight: metrics.maxEditorHeight,
                paddingVertical: metrics.editorInset,
                color: MatterColors.label,
              },
            ]}
          />
          <ComposerCircle
            kind={circle.kind}
            metrics={metrics}
            accessibilityLabel={circle.label}
            {...(circle.hint.length > 0 ? { accessibilityHint: circle.hint } : {})}
            disabled={
              props.sendBlocked || sending || stopping || (circle.kind === "send" && !hasText)
            }
            busy={sending || stopping}
            onPress={() => {
              selectionHaptic();
              circle.onPress();
            }}
            {...(running && hasText
              ? {
                  menu: {
                    actions: [
                      {
                        id: "queue",
                        title: gt({ context: "verb, send after the current turn" })`Queue`,
                        subtitle: gt`Run after the current turn`,
                        state: "on" as const,
                      },
                      {
                        id: "steer",
                        title: gt`Interrupt and Send`,
                        subtitle: gt`Stops what Aside is doing and sends this now`,
                      },
                    ],
                    onPick: (id: string) => void send(id === "steer"),
                  },
                }
              : {})}
          />
        </View>
        {running && hasText ? (
          <View style={{ paddingHorizontal: metrics.textInset, paddingBottom: 10 }}>
            <MText variant="footnote" color="secondaryLabel">
              {gt`Runs after the current turn. Touch and hold to interrupt instead.`}
            </MText>
          </View>
        ) : null}
      </ComposerSurface>
    </Animated.View>
  );
}

/**
 * A subagent's foot in place of a composer: it takes its instructions from the chat that started
 * it, so one compact row leads back there.
 */
export function AsideSubagentFooter(props: {
  readonly parentTitle: string | null;
  readonly onOpenParent: () => void;
}) {
  const gt = useGT();
  const margin = useLayoutMargin();
  const bottom = useCardBottomPadding();
  const scale = useMatterGlyphScale();
  const tint = useMatterTint();
  const lead = gt`Continue in the parent chat`;
  return (
    <Animated.View
      style={[{ paddingHorizontal: margin, paddingBottom: bottom.paddingBottom }, bottom.lift]}
    >
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={props.parentTitle === null ? lead : `${lead}, ${props.parentTitle}`}
        onPress={() => {
          selectionHaptic();
          props.onOpenParent();
        }}
        style={({ pressed }) => [styles.subagentFoot, pressed ? { opacity: 0.6 } : null]}
      >
        <MSymbol name="arrow.turn.left.up" size={13 * Math.min(scale, 1.6)} tintColor={tint} />
        <MText variant="subheadline" numberOfLines={2} style={styles.subagentText}>
          {props.parentTitle === null ? (
            <MText variant="subheadline" style={{ color: tint }}>
              {lead}
            </MText>
          ) : (
            <>
              <MText variant="subheadline" color="secondaryLabel">
                {gt`Continue in the parent chat:`}{" "}
              </MText>
              <MText variant="subheadline" weight="600" style={{ color: tint }}>
                {props.parentTitle}
              </MText>
            </>
          )}
        </MText>
      </Pressable>
    </Animated.View>
  );
}

/**
 * Fixed rest padding plus a GPU translateY lift as the keyboard rises, landing the card
 * `KEYBOARD_GAP` above the keys without triggering per-frame Yoga layout passes.
 */
function useCardBottomPadding() {
  const inset = useComposerBottomInset();
  const keyboard = useReanimatedKeyboardAnimation();
  const closed = useComposerRestPadding();
  const opened = inset + KEYBOARD_GAP;
  const lift = useAnimatedStyle(() => ({
    transform: [{ translateY: (closed - opened) * keyboard.progress.get() }],
  }));
  return { paddingBottom: closed, lift };
}

const styles = StyleSheet.create({
  notice: { paddingBottom: 8 },
  editorRow: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
  field: { flex: 1, minWidth: 0, padding: 0, textAlignVertical: "top" },
  subagentFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  subagentText: { flexShrink: 1, textAlign: "center" },
});
