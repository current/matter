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

// As the chat composer: the field starts 4pt into the card and the row tucks under it.
const CARD_PAD = 4;
const ROW_TUCK = 6.5;
const ROW_FOOT = 3;
const KEYBOARD_GAP = 8;
const READ_ONLY_RADIUS = 20;

/**
 * An Aside chat's composer: the chat composer's card with a plain field. An idle chat takes the
 * message as a new turn; a running one queues it, and a long press on Send offers to interrupt
 * instead. Empty while a turn runs, the circle is Stop.
 */
export function AsideComposer(props: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  readonly activity: AsideActivity;
  /** The chat is gone from Aside: nothing can be sent to it. */
  readonly readOnly: boolean;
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

  if (props.readOnly) {
    return (
      <Animated.View style={[{ paddingHorizontal: margin }, bottom]}>
        <ComposerSurface radius={READ_ONLY_RADIUS}>
          <View accessible style={[styles.readOnly, { minHeight: metrics.target + CARD_PAD * 2 }]}>
            <MSymbol name="lock" size={metrics.smallGlyph + 2} tintColor={quietInk} />
            <MText variant="subheadline" style={[styles.fill, { color: quietInk }]}>
              {gt`This chat is no longer in Aside.`}
            </MText>
          </View>
        </ComposerSurface>
      </Animated.View>
    );
  }

  const running = props.activity === "running";
  const hasText = text.trim().length > 0;

  const send = async (interrupt: boolean) => {
    const prompt = text.trim();
    if (prompt.length === 0 || sending) return;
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
    if (stopping) return;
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
        label: gt`Send`,
        hint: running ? gt`Runs after the current turn. Touch and hold to interrupt instead.` : "",
        onPress: () => void send(false),
      }
    : running
      ? { kind: "stop" as const, label: gt`Stop`, hint: "", onPress: () => void stop() }
      : { kind: "send" as const, label: gt`Send`, hint: "", onPress: () => undefined };

  const placeholder = gt({ context: "Aside composer placeholder" })`Reply to Aside`;

  return (
    <Animated.View style={[{ paddingHorizontal: margin }, bottom]}>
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
      ) : props.activity === "failed" ? (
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
        <View style={[styles.editorRow, { paddingHorizontal: metrics.textInset }]}>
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
        </View>
        <View
          style={[
            styles.controlRow,
            {
              minHeight: metrics.target,
              paddingHorizontal: metrics.edgeInset,
              marginTop: -ROW_TUCK,
              paddingBottom: ROW_FOOT,
            },
          ]}
        >
          <View style={styles.fill} />
          <ComposerCircle
            kind={circle.kind}
            metrics={metrics}
            accessibilityLabel={circle.label}
            {...(circle.hint.length > 0 ? { accessibilityHint: circle.hint } : {})}
            disabled={circle.kind === "stop" ? stopping : !hasText}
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
    <Animated.View style={[{ paddingHorizontal: margin }, bottom]}>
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

/** The card's gap to the bottom edge, growing to the keyboard gap as the keyboard rises. */
function useCardBottomPadding() {
  const inset = useComposerBottomInset();
  const keyboard = useReanimatedKeyboardAnimation();
  const closed = useComposerRestPadding();
  const opened = inset + KEYBOARD_GAP;
  return useAnimatedStyle(() => ({
    paddingBottom: closed + (opened - closed) * keyboard.progress.value,
  }));
}

const styles = StyleSheet.create({
  fill: { flex: 1, minWidth: 0 },
  notice: { paddingBottom: 8 },
  editorRow: { paddingTop: CARD_PAD },
  field: { padding: 0, textAlignVertical: "top" },
  controlRow: { flexDirection: "row", alignItems: "center" },
  subagentFoot: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
  },
  subagentText: { flexShrink: 1, textAlign: "center" },
  readOnly: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
});
