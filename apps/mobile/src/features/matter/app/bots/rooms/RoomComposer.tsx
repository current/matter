import type { MatterBotWithActivity } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState, type ComponentRef } from "react";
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

import { useStableCallback } from "../../../../../lib/useStableCallback";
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
 * sent on purpose from the note above the card. Return sends nothing; Send does. The lists and
 * notes above the card share the room left over the keyboard, so the card never leaves the screen.
 */
export function RoomComposer(props: {
  /** The room's members still on the machine, paused ones included. */
  readonly members: ReadonlyArray<MatterBotWithActivity>;
  /** Members the machine no longer lists. */
  readonly retired: number;
  /** False until the bots are read: who a send reaches isn't known before that. */
  readonly ready: boolean;
  /** The last read of the bots failed; the room keeps trying. */
  readonly unreachable: boolean;
  readonly stopped: boolean;
  readonly sending: boolean;
  /** The machine refuses a send that would reach other bots than the card named. */
  readonly hostChecks: boolean;
  /** The machine's name, for the note that asks for its update. */
  readonly machine: string;
  /** The held replies a send replaces while the room is paused, else null. */
  readonly waiting: ReadonlyArray<string> | null;
  /** The height left for the lists and notes above the card, over the keyboard. */
  readonly maxStack: number;
  /**
   * Sends the text to the bots the card named, replacing the waiting replies it warned about;
   * the machine refuses it if either changed.
   */
  readonly onSend: (
    text: string,
    recipientIds: ReadonlyArray<string>,
    heldIds: ReadonlyArray<string>,
  ) => Promise<boolean>;
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const tintFill = useMatterTintFill();
  const dark = useColorScheme() === "dark";
  const input = useRef<TextInputInstance>(null);
  const fixList = useRef<ComponentRef<typeof ScrollView>>(null);
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  // Set after a completion, so the field's caret follows the inserted handle.
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>();
  // The field's height follows its text, so it shrinks back to one line once a message is sent.
  const [contentHeight, setContentHeight] = useState(LINE);
  // A message whose send failed after a follow-up was started: kept above the card, never dropped.
  const [unsent, setUnsent] = useState<ReadonlyArray<string>>([]);
  const [noteHeight, setNoteHeight] = useState(60);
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
    ? props.unreachable
      ? gt`Can’t read this room’s bots. Trying again…`
      : gt`Reading this room’s bots…`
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
  // A send while the room is paused drops the replies waiting for Continue: say so first, as web does.
  const replaces = props.waiting !== null && body.length > 0 && !nobody;
  // A machine that can't check a send routes it by its own reading and drops waiting replies
  // unasked: a bot paused or a cap reached there since this page last read the room would
  // change who hears the message, or what it replaces, unseen. Sending waits for its update.
  const outdated = props.ready && !props.hostChecks && !nobody;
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
  const held = flagged.length > 0 && !outdated;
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
  const outdatedTitle = gt`Matter on ${{ machine: props.machine }} needs an update`;
  const sendable = !props.sending && props.ready && body.length > 0 && !nobody && !outdated;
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
  // A failed send comes back to the field; beside a follow-up typed meanwhile it waits above it.
  const giveBack = useStableCallback((failed: string) => {
    if (text.length === 0) setText(failed);
    else setUnsent((earlier) => [...earlier, failed]);
  });
  const putBack = () => {
    const [first, ...rest] = unsent;
    if (first === undefined) return;
    selectionHaptic();
    // What is typed now trades places with it: each message keeps its own words and its own bots.
    setUnsent(text.trim().length === 0 ? rest : [...rest, text]);
    setText(first);
    setCaret(first.length);
    setSelection(undefined);
    input.current?.focus();
  };
  /** `anyway` sends a draft whose @handle matches nobody, to the bots the card names. */
  const send = (anyway = false) => {
    if (anyway ? !sendable : !ready) return;
    tapHaptic();
    // Cleared at once, so a follow-up typed while this one sends is never wiped.
    setText("");
    setCaret(0);
    void props.onSend(body, routing.recipientIds, props.waiting ?? []).then((sent) => {
      if (!sent) giveBack(body);
    });
  };

  return (
    <View pointerEvents="box-none">
      {/* What floats over the log keeps to the room above the keyboard: the mention list gives
          way first, then the note's own rows scroll, so the card and the send stay in reach. */}
      <View pointerEvents="box-none" style={[styles.stack, { maxHeight: props.maxStack }]}>
        {unsent.length > 0 ? (
          <Animated.View
            entering={FadeIn.duration(160).reduceMotion(ReduceMotion.Never)}
            exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.Never)}
          >
            <GlassLayer radius={RADIUS} clip style={styles.mentions}>
              <View accessible accessibilityRole="alert" style={styles.heldNote}>
                <View style={styles.lead}>
                  <MSymbol
                    name="exclamationmark.circle.fill"
                    size={17}
                    tintColor={MatterColors.red}
                  />
                </View>
                <View style={styles.heldText}>
                  <MText variant="subheadline" weight="600">
                    {unsent.length === 1
                      ? gt`Not sent`
                      : gt`Not sent: ${{ count: unsent.length }} messages`}
                  </MText>
                  <MText variant="footnote" color="secondaryInk" numberOfLines={2}>
                    {unsent[0]}
                  </MText>
                </View>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityHint={gt`Moves the unsent message to the field. What you have typed waits here in its place.`}
                onPress={putBack}
                style={({ pressed }) => [
                  styles.option,
                  styles.optionRule,
                  pressed ? styles.optionPressed : null,
                ]}
              >
                <View style={styles.lead}>
                  <MSymbol name="arrow.uturn.backward.circle.fill" size={22} tintColor={tint} />
                </View>
                <MText weight="500" style={[styles.optionName, { color: tint }]}>
                  {gt`Put Back in Message`}
                </MText>
              </Pressable>
            </GlassLayer>
          </Animated.View>
        ) : null}
        {options.length > 0 ? (
          <Animated.View
            entering={FadeIn.duration(160).reduceMotion(ReduceMotion.Never)}
            exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.Never)}
            style={[styles.yields, { minHeight: 44 * Math.min(options.length, 1.5) }]}
          >
            <GlassLayer radius={RADIUS} clip style={[styles.mentions, styles.shrinks]}>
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
                    <MText color="secondaryInk" numberOfLines={1}>
                      {`@${option.handle}`}
                    </MText>
                  </Pressable>
                ))}
              </ScrollView>
            </GlassLayer>
          </Animated.View>
        ) : null}
        {outdated ? (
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
                    {outdatedTitle}
                  </MText>
                  <MText variant="footnote" color="secondaryInk">
                    {gt`It can’t check who a message reaches or which waiting replies it replaces. Update Matter there to send to this room.`}
                  </MText>
                </View>
              </View>
            </GlassLayer>
          </Animated.View>
        ) : null}
        {held ? (
          <Animated.View
            entering={FadeIn.duration(160).reduceMotion(ReduceMotion.Never)}
            exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.Never)}
            style={styles.shrinks}
          >
            <GlassLayer radius={RADIUS} clip style={[styles.mentions, styles.shrinks]}>
              {/* The note and three fixes and a half show; more typos, or less room, scroll them. */}
              <ScrollView
                ref={fixList}
                keyboardShouldPersistTaps="always"
                // Fixes that don't fit are below the note: the bar shows there is more.
                onLayout={() => fixList.current?.flashScrollIndicators()}
                style={[styles.fixList, { maxHeight: noteHeight + 44 * 3.5 }]}
              >
                <View
                  accessible
                  accessibilityRole="alert"
                  onLayout={(event) => setNoteHeight(Math.round(event.nativeEvent.layout.height))}
                  style={styles.heldNote}
                >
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
                    <MText variant="footnote" color="secondaryInk">
                      {heldDetail}
                    </MText>
                  </View>
                </View>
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
                    <MText color="secondaryInk" numberOfLines={1}>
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
      </View>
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
            {replaces ? `${to} · ${gt`replaces the waiting replies`}` : to}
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
              accessibilityHint={
                outdated
                  ? outdatedTitle
                  : unknown.length > 0 && !nobody
                    ? heldTitle
                    : replaces
                      ? `${to}, ${gt`replaces the waiting replies`}`
                      : to
              }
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
  stack: { gap: 8, paddingBottom: 8, justifyContent: "flex-end", overflow: "hidden" },
  mentions: { overflow: "hidden" },
  // With too little room over the keyboard the mention list gives way before the notes do.
  yields: { flexShrink: 3 },
  shrinks: { flexShrink: 1 },
  // Four rows and a half, so a longer list shows it scrolls and the log stays in view.
  mentionList: { maxHeight: 44 * 4.5 + 4 },
  fixList: { flexGrow: 0 },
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
