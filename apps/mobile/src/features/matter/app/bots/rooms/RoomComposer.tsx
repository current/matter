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
import {
  completeMention,
  mentionOptions,
  mentionQuery,
  nearestMember,
  replaceMention,
  roomDraftRouting,
} from "./roomText";

const RADIUS = 22;
const SEND = 32;
/** One line of the field: its 22 pt line and 5 pt above and below. */
const LINE = 32;
const MAX_INPUT = 140;

/**
 * The room's field. Its first line names who the draft reaches, by the server's own rule. An
 * @handle that matches nobody would reach everyone, so Send waits until it is fixed, removed, or
 * sent on purpose from the note above the card. Return sends nothing; Send does.
 */
export function RoomComposer(props: {
  /** The room's members still on the machine, paused ones included. */
  readonly members: ReadonlyArray<MatterBotWithActivity>;
  /** Members the machine no longer lists. */
  readonly retired: number;
  /** False until the bots are read: who a send reaches isn't known before that. */
  readonly ready: boolean;
  readonly stopped: boolean;
  readonly sending: boolean;
  /** Sends the text to the bots the card named; the machine refuses it if they changed. */
  readonly onSend: (text: string, recipientIds: ReadonlyArray<string>) => Promise<boolean>;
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
  const body = text.trim();
  const routing = roomDraftRouting(body, props.members, props.retired);
  const { active, paused, unknown, nobody } = routing;
  // "Everyone" is only true while every member can receive.
  const skips = paused.length > 0 || props.retired > 0;
  const options = nobody
    ? []
    : mentionOptions(mentionQuery(text, caret), active, skips ? gt`All active bots` : gt`Everyone`);
  const names = routing.recipients.map((bot) => bot.name).join(", ");
  const skipped = [
    paused.length > 0 ? gt`Paused: ${{ names: paused.map((bot) => bot.name).join(", ") }}` : null,
    props.retired > 0 ? gt`Retired: ${{ count: props.retired }}` : null,
  ]
    .filter((note) => note !== null)
    .join(" · ");
  const to = !props.ready
    ? gt`Reading this room’s bots…`
    : nobody
      ? props.retired === 0
        ? gt`No one to send to: every bot is paused`
        : paused.length === 0
          ? gt`No one to send to: every bot was retired`
          : gt`No one to send to: every bot is paused or retired`
      : routing.everyone
        ? gt`To: Everyone`
        : routing.recipients.length >= active.length && skipped
          ? `${gt`To: ${{ names }}`} · ${skipped}`
          : gt`To: ${{ names }}`;
  // The handle at the caret is still being typed while the list above offers its endings; any
  // other unknown handle is flagged at once, list or no list.
  const typing = options.length > 0 ? mentionQuery(text, caret) : null;
  const flagged = nobody
    ? []
    : typing === null
      ? unknown
      : // The draft without the handle at the caret: the same typo earlier in it still counts.
        roomDraftRouting(
          text.slice(0, caret - typing.length - 1) + text.slice(caret),
          props.members,
          props.retired,
        ).unknown;
  const held = flagged.length > 0;
  const named = held ? flagged : unknown;
  const handles = named.map((handle) => `@${handle}`).join(", ");
  // A paused member's handle is spelled right; the room just skips it.
  const pausedHandles = named.filter((handle) =>
    paused.some((bot) => bot.handle.toLowerCase() === handle),
  ).length;
  // Says what this send does, not what a bot may read later in the room.
  const heldTitle =
    pausedHandles === named.length
      ? gt`Paused: ${{ handles }}`
      : pausedHandles === 0
        ? gt`Can’t find ${{ handles }} in this room`
        : gt`Not sending to ${{ handles }}`;
  const heldDetail =
    pausedHandles === named.length
      ? gt`Paused bots don’t hear the room. Remove the handle, or turn the bot back on.`
      : gt`Fix the handle, or remove it.`;
  const fixes = flagged.flatMap((handle) => {
    const bot = nearestMember(handle, active);
    return bot ? [{ from: handle, bot }] : [];
  });
  const sendable = !props.sending && props.ready && body.length > 0 && !nobody;
  const ready = sendable && unknown.length === 0;
  const ground = dark ? "#1C1C1E" : "#FFFFFF";

  const complete = (handle: string) => {
    selectionHaptic();
    const next = completeMention(text, caret, handle);
    setText(next.text);
    setCaret(next.caret);
    setSelection({ start: next.caret, end: next.caret });
  };
  const fix = (from: string, to: string) => {
    selectionHaptic();
    setText(replaceMention(text, from, to));
  };
  /** `anyway` sends a draft whose @handle matches nobody, to the bots the card names. */
  const send = (anyway = false) => {
    if (anyway ? !sendable : !ready) return;
    tapHaptic();
    // Cleared at once, so a follow-up typed while this one sends is never wiped; a failed send
    // comes back unless something new was typed.
    setText("");
    setCaret(0);
    void props.onSend(body, routing.recipientIds).then((sent) => {
      if (!sent) setText((current) => (current.length === 0 ? body : current));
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
      {held ? (
        <Animated.View
          entering={FadeIn.duration(160).reduceMotion(ReduceMotion.Never)}
          exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.Never)}
        >
          <GlassLayer radius={RADIUS} clip style={styles.mentions}>
            <View accessible accessibilityRole="alert" style={styles.heldNote}>
              <View style={styles.lead}>
                <MSymbol
                  name="exclamationmark.triangle.fill"
                  size={17}
                  tintColor={MatterColors.orange}
                />
              </View>
              <View style={styles.heldText}>
                <MText variant="subheadline" weight="600">
                  {heldTitle}
                </MText>
                <MText variant="footnote" color="secondaryLabel">
                  {heldDetail}
                </MText>
              </View>
            </View>
            {/* Three fixes and a half show; a draft with more typos scrolls them. */}
            <ScrollView keyboardShouldPersistTaps="always" style={styles.fixList}>
              {fixes.map(({ from, bot }) => (
                <Pressable
                  key={from}
                  accessibilityRole="button"
                  accessibilityLabel={gt`Replace @${{ from }} with @${{ handle: bot.handle }}`}
                  onPress={() => fix(from, bot.handle)}
                  style={({ pressed }) => [
                    styles.option,
                    styles.optionRule,
                    pressed ? styles.optionPressed : null,
                  ]}
                >
                  <MatterBotAvatar
                    avatar={bot.avatar}
                    identity={bot.id}
                    size={26}
                    activity="idle"
                    motion="static"
                    ground={ground}
                  />
                  <MText weight="500" numberOfLines={1} style={styles.optionName}>
                    {gt`Use @${{ handle: bot.handle }}`}
                  </MText>
                  <MText color="secondaryLabel" numberOfLines={1}>
                    {bot.name}
                  </MText>
                </Pressable>
              ))}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !sendable }}
              disabled={!sendable}
              onPress={() => send(true)}
              style={({ pressed }) => [
                styles.option,
                styles.optionRule,
                pressed ? styles.optionPressed : null,
              ]}
            >
              <View style={styles.lead}>
                <MSymbol name="arrow.up.circle.fill" size={22} tintColor={tint} />
              </View>
              {/* Every name shows, however many lines it takes: this row is the send. */}
              <MText weight="500" style={[styles.optionName, { color: tint }]}>
                {routing.everyone ? gt`Send to Everyone Anyway` : gt`Send to ${{ names }} Anyway`}
              </MText>
            </Pressable>
          </GlassLayer>
        </Animated.View>
      ) : null}
      {/* The card alone sets the log's end; the lists above it float over the log. */}
      <View onLayout={props.onLayout}>
        <GlassLayer radius={RADIUS} style={styles.card}>
          <MText
            variant="caption1"
            style={[
              styles.to,
              // Label, not secondary: this is the line read before sending.
              { color: nobody ? MatterColors.orange : MatterColors.label },
            ]}
          >
            {to}
          </MText>
          <View style={styles.field}>
            <TextInput
              ref={input}
              value={text}
              multiline
              placeholder={
                nobody
                  ? gt`Message the room`
                  : props.stopped
                    ? gt`Message to start the room again`
                    : skips
                      ? gt`Message the room`
                      : gt`Message, or @mention a bot`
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
              // Why Send is off, or who it reaches: VoiceOver reads neither line otherwise.
              accessibilityHint={unknown.length > 0 && !nobody ? heldTitle : to}
              accessibilityState={{ disabled: !ready, busy: props.sending }}
              disabled={!ready}
              hitSlop={6}
              onPress={() => send()}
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
          </View>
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
  fixList: { flexGrow: 0, maxHeight: 44 * 3.5 },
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
  heldNote: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  heldText: { flex: 1, gap: 1 },
  // The note's glyphs stand in the faces' column, so its three rows share one text edge.
  lead: { width: 26, minHeight: 20, alignItems: "center", justifyContent: "center" },
  card: { paddingLeft: 16, paddingRight: 6, paddingVertical: 6, minHeight: RADIUS * 2 },
  // The line that addresses the message, as a mail header sits over its body.
  to: { paddingTop: 4, paddingRight: 10 },
  field: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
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
