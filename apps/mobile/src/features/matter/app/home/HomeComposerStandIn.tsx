import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, TextInput, View } from "react-native";

import { useChatsTimeline } from "../chats/useChatsTimeline";
import type { ChatParams } from "../navigation/matterRoutes";
import { useShellPalette } from "../navigation/shellPalette";
import { MSymbol } from "../ui/MSymbol";
import { MatterSpace } from "../ui/tokens";

/** The props package G's composer takes; Home mounts it without `threadId` to start a chat. */
export interface MatterComposerProps {
  readonly environmentId: string | null;
  readonly threadId?: string;
  readonly readOnly?: boolean;
  readonly hidden?: boolean;
  readonly onSendStart?: () => void;
  readonly onSent?: (createdThreadRef: ChatParams) => void;
}

/** The empty card's height; Home rests the greeting above it. */
export const HOME_COMPOSER_EMPTY_HEIGHT = 91;
const SEND_CIRCLE = 36;
const MAX_LINES = 6;
const LINE_HEIGHT = 22;

/**
 * STAND-IN until package G's composer lands: Sleeve's two-row card with a real text field, so
 * Home's layout and keyboard choreography are real. It does not send. To exercise the push, Send
 * hands back the newest chat as if it had just been created.
 */
export function HomeComposerStandIn(props: MatterComposerProps) {
  const gt = useGT();
  const palette = useShellPalette();
  const [text, setText] = useState("");
  const { entries } = useChatsTimeline();
  if (props.hidden) return null;
  const hasText = text.trim().length > 0;
  const send = () => {
    if (!hasText || props.readOnly) return;
    props.onSendStart?.();
    const newest = entries.find(
      (entry) =>
        entry.type === "chat" &&
        (props.environmentId === null || entry.item.ref.environmentId === props.environmentId),
    );
    setText("");
    Keyboard.dismiss();
    if (newest?.type === "chat") {
      props.onSent?.({
        environmentId: newest.item.ref.environmentId,
        threadId: newest.item.ref.threadId,
      });
    }
  };
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: palette.composer,
          experimental_backgroundImage: palette.composerGradient,
          boxShadow: palette.composerShadow,
        },
      ]}
    >
      <TextInput
        value={text}
        onChangeText={setText}
        editable={!props.readOnly}
        multiline
        placeholder={gt("Ask Matter anything")}
        placeholderTextColor={palette.secondaryInk}
        accessibilityLabel={gt("Message")}
        style={[styles.field, { color: palette.ink }]}
      />
      <View style={styles.bar}>
        <IconTarget label={gt("Add")} onPress={() => {}}>
          <MSymbol name="plus" size={21} weight="regular" tintColor={palette.ink} />
        </IconTarget>
        <View style={styles.fill} />
        {hasText ? null : (
          <IconTarget label={gt("Dictate")} onPress={() => {}}>
            <MSymbol name="mic" size={21} weight="regular" tintColor={palette.ink} />
          </IconTarget>
        )}
        <IconTarget label={hasText ? gt("Send") : gt("Voice Mode")} onPress={send}>
          <View style={[styles.circle, { backgroundColor: palette.voice }]}>
            <MSymbol
              name={hasText ? "arrow.up" : "waveform"}
              size={17}
              weight={hasText ? "bold" : "semibold"}
              tintColor="#FFFFFF"
            />
          </View>
        </IconTarget>
      </View>
    </View>
  );
}

function IconTarget(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={({ pressed }) => [styles.target, { opacity: pressed ? 0.6 : 1 }]}
    >
      {props.children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: {
    minHeight: HOME_COMPOSER_EMPTY_HEIGHT,
    borderRadius: 28,
    borderCurve: "continuous",
    paddingTop: 13,
    paddingBottom: 4,
  },
  field: {
    marginHorizontal: 20,
    minHeight: LINE_HEIGHT + 8,
    maxHeight: LINE_HEIGHT * MAX_LINES + 8,
    paddingTop: 4,
    paddingBottom: 4,
    fontSize: 17,
    lineHeight: LINE_HEIGHT,
  },
  bar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 4 },
  target: {
    minWidth: MatterSpace.hit,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
  circle: {
    width: SEND_CIRCLE,
    height: SEND_CIRCLE,
    borderRadius: SEND_CIRCLE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
