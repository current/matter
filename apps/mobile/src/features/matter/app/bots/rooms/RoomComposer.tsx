import type { MatterBotWithActivity } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useColorScheme,
  View,
  type LayoutChangeEvent,
  type TextInputInstance,
} from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";

import { MatterBotAvatar } from "../avatar/MatterBotAvatar";
import { GlassLayer } from "../../ui/GlassMaterial";
import { selectionHaptic, tapHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, useMatterTint, useMatterTintFill } from "../../ui/tokens";
import { RoomFaces } from "./RoomFaces";
import { completeMention, mentionOptions, mentionQuery } from "./roomText";

const RADIUS = 22;
const SEND = 32;
/** One line of the field: its 22 pt line and 5 pt above and below. */
const LINE = 32;
const MAX_INPUT = 140;

/**
 * The room's field, on the composer's glass card: a message to everyone, or @handle for one bot,
 * with the members offered above it as the handle is typed. Return sends nothing; Send does.
 */
export function RoomComposer(props: {
  readonly members: ReadonlyArray<MatterBotWithActivity>;
  readonly stopped: boolean;
  readonly sending: boolean;
  readonly onSend: (text: string) => Promise<boolean>;
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const tintFill = useMatterTintFill();
  const dark = useColorScheme() === "dark";
  const input = useRef<TextInputInstance>(null);
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  // Set after a completion, so the field's caret follows the inserted handle.
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>();
  // The field's height follows its text, so it shrinks back to one line once a message is sent.
  const [contentHeight, setContentHeight] = useState(LINE);
  const options = mentionOptions(mentionQuery(text, caret), props.members, gt`Everyone`);
  const ready = !props.sending && text.trim().length > 0;
  const ground = dark ? "#1C1C1E" : "#FFFFFF";

  const complete = (handle: string) => {
    selectionHaptic();
    const next = completeMention(text, caret, handle);
    setText(next.text);
    setCaret(next.caret);
    setSelection({ start: next.caret, end: next.caret });
  };
  const send = () => {
    if (!ready) return;
    tapHaptic();
    // Cleared at once, so a follow-up typed while this one sends is never wiped; a failed send
    // comes back unless something new was typed.
    const message = text.trim();
    setText("");
    setCaret(0);
    void props.onSend(message).then((sent) => {
      if (!sent) setText((current) => (current.length === 0 ? message : current));
    });
  };

  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      {options.length > 0 ? (
        <Animated.View
          entering={FadeIn.duration(160).reduceMotion(ReduceMotion.Never)}
          exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.Never)}
        >
          <GlassLayer radius={RADIUS} clip style={styles.mentions}>
            <ScrollView
              accessibilityRole="menu"
              accessibilityLabel={gt`Mention`}
              keyboardShouldPersistTaps="always"
              style={styles.mentionList}
            >
              {options.map((option, index) => (
                <Pressable
                  key={option.handle}
                  accessibilityRole="menuitem"
                  accessibilityLabel={`${option.label}, @${option.handle}`}
                  onPress={() => complete(option.handle)}
                  style={({ pressed }) => [
                    styles.option,
                    index > 0 ? styles.optionRule : null,
                    pressed ? styles.optionPressed : null,
                  ]}
                >
                  {option.bot ? (
                    <MatterBotAvatar
                      avatar={option.bot.avatar}
                      identity={option.bot.id}
                      size={26}
                      activity="idle"
                      motion="static"
                      ground={ground}
                    />
                  ) : (
                    <RoomFaces bots={props.members} size={26} ground={ground} />
                  )}
                  <MText weight="500" numberOfLines={1} style={styles.optionName}>
                    {option.label}
                  </MText>
                  <MText color="secondaryLabel" numberOfLines={1}>
                    {`@${option.handle}`}
                  </MText>
                </Pressable>
              ))}
            </ScrollView>
          </GlassLayer>
        </Animated.View>
      ) : null}
      {/* The card alone sets the log's end; the mention list floats over the log. */}
      <View onLayout={props.onLayout}>
        <GlassLayer radius={RADIUS} style={styles.card}>
          <TextInput
            ref={input}
            value={text}
            multiline
            placeholder={
              props.stopped
                ? gt`Message to start the room again`
                : gt`Message everyone, or @mention`
            }
            placeholderTextColor={MatterColors.placeholder}
            accessibilityLabel={gt`Message the room`}
            cursorColor={tint}
            selectionColor={tint}
            selection={selection}
            onChangeText={(next) => {
              setText(next);
              setSelection(undefined);
            }}
            onContentSizeChange={(event) =>
              setContentHeight(Math.round(event.nativeEvent.contentSize.height))
            }
            onSelectionChange={(event) => {
              setCaret(event.nativeEvent.selection.end);
              setSelection(undefined);
            }}
            allowFontScaling
            style={[
              styles.input,
              {
                color: MatterColors.label,
                height:
                  text.length === 0 ? LINE : Math.min(MAX_INPUT, Math.max(LINE, contentHeight)),
              },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Send`}
            accessibilityState={{ disabled: !ready, busy: props.sending }}
            disabled={!ready}
            hitSlop={6}
            onPress={send}
            style={[styles.send, { backgroundColor: ready ? tintFill : MatterColors.fill }]}
          >
            {props.sending ? (
              <ActivityIndicator size="small" color={MatterColors.white} />
            ) : (
              <MSymbol
                name="arrow.up"
                size={15}
                weight="bold"
                tintColor={ready ? MatterColors.white : MatterColors.tertiaryLabel}
              />
            )}
          </Pressable>
        </GlassLayer>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  mentions: { overflow: "hidden" },
  // Four rows and a half, so a longer list shows it scrolls and the log stays in view.
  mentionList: { maxHeight: 44 * 4.5 + 4 },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  optionRule: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: MatterColors.separator,
  },
  optionPressed: { backgroundColor: MatterColors.fill },
  optionName: { flexShrink: 1 },
  card: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
    minHeight: RADIUS * 2,
  },
  input: {
    flex: 1,
    fontSize: 17,
    letterSpacing: -0.43,
    lineHeight: 22,
    paddingTop: 5,
    paddingBottom: 5,
    paddingHorizontal: 0,
  },
  send: {
    width: SEND,
    height: SEND,
    borderRadius: SEND / 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
