import {
  MATTER_ROOM_FILE_LIMIT,
  insertMatterRoomDictation,
  type MatterBotRoomMessage,
} from "@t3tools/contracts/matterBotRooms";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { useGT } from "gt-react-native";
import {
  use,
  useRef,
  useState,
  useImperativeHandle,
  type ReactNode,
  type Ref,
  type ComponentRef,
} from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useColorScheme,
  View,
  type StyleProp,
  type TextInputInstance,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import * as Dialog from "../../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../../lib/useStableCallback";
import { ComposerDictationError } from "../../../../voice-input/ComposerDictationControl";
import { ComposerDictation } from "../../composer/ComposerDictation";
import { MATTER_REDUCED_FADE_MS } from "../../ui/motion";
import { botPillMetrics } from "../../composer/composerLogic";
import {
  ComposerCircle,
  ComposerHideKeyboard,
  ComposerMic,
  ComposerPlus,
  useComposerQuietInk,
} from "../../composer/ComposerRow";
import { ComposerSurface } from "../../composer/ComposerSurface";
import { useComposerMetrics } from "../../composer/useComposerMetrics";
import { MatterBotAvatar } from "../avatar/MatterBotAvatar";
import { GlassLayer } from "../../ui/GlassMaterial";
import { GlassOpaqueContext } from "../../ui/GlassSurface";
import { selectionHaptic, tapHaptic } from "../../ui/haptics";
import { MMeasured } from "../../ui/MMeasured";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, useMatterTint } from "../../ui/tokens";
import { useComposerKeyboardButton } from "../../ui/useSoftwareKeyboard";
import type { RoomDraftContext } from "../../api/matterBotRooms";
import { RoomFileStrip, useRoomFileActions, useRoomFiles } from "./RoomFiles";
import { roomStopShortcut, type RoomSubmission } from "./roomSubmission";
import { useRoomDictation } from "./useRoomDictation";
import { RoomQuote } from "./RoomQuote";
import { RoomFaces } from "./RoomFaces";
import {
  completeMention,
  giveBackDraft,
  mentionOptions,
  mentionQuery,
  nearestMember,
  putBackDraft,
  replaceMention,
  roomDraftRouting,
  roomSendGate,
  roomStackHeights,
} from "./roomText";

export interface DiscussionDraft {
  readonly text: string;
  readonly unsent: readonly string[];
  readonly quote: MatterBotRoomMessage | null;
  readonly files: RoomDraftContext["files"];
}

export interface RoomReplyHandle {
  park: () => DiscussionDraft | null;
  replyTo: (message: MatterBotRoomMessage) => void;
}

const RADIUS = 22;
/** The pill's corners once its draft wraps or it holds more than the field, as a bot chat's. */
const GROWN_RADIUS = 18;
const MAX_LINES = 6;
/** Only a list's first row is measured. */
const unread = () => {};

/**
 * Keeps floating glass panels dematerialized until their entering fade reaches full opacity so
 * UIKit on iOS 26 installs Liquid Glass cleanly.
 */
function FloatingGlassPanel(props: {
  readonly fade: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const parentOpaque = use(GlassOpaqueContext);
  const [entered, setEntered] = useState(!props.fade);
  const entering = props.fade
    ? FadeIn.duration(reduced ? MATTER_REDUCED_FADE_MS : 160)
        .easing(Easing.out(Easing.cubic))
        .reduceMotion(ReduceMotion.Never)
        .withCallback((finished) => {
          "worklet";
          if (finished) scheduleOnRN(setEntered, true);
        })
    : undefined;
  const exiting = FadeOut.duration(reduced ? MATTER_REDUCED_FADE_MS : 120)
    .easing(Easing.out(Easing.cubic))
    .reduceMotion(ReduceMotion.Never);
  return (
    <Animated.View entering={entering} exiting={exiting} style={props.style}>
      <GlassOpaqueContext value={parentOpaque && entered}>{props.children}</GlassOpaqueContext>
    </Animated.View>
  );
}

/**
 * The room's field. Its first line names who the draft reaches. An @handle that matches nobody
 * would reach everyone, so Send waits until it is fixed, removed, or sent on purpose from the
 * note above the card. The lists and notes above the card share the room over the keyboard, and
 * scroll as one, from the rows nearest the field, where even their shortest form is taller.
 */
export function RoomComposer({
  ref,
  ...props
}: {
  readonly initial: DiscussionDraft | undefined;
  /** False while the screen keeps the composer mounted but out of sight. */
  readonly shown: boolean;
  readonly acceptsContext: boolean;
  readonly onJump: (source: MatterBotRoomMessage) => void;
  readonly ref: Ref<RoomReplyHandle>;
  /** The room's members still on the machine, paused ones included. */
  readonly members: ReadonlyArray<MatterBotWithActivity>;
  /** Members the machine no longer lists. */
  readonly retired: number;
  readonly heldBotIds: readonly string[];
  readonly defaultResponder: string;
  /** False until the bots are read: who a send reaches isn't known before that. */
  readonly ready: boolean;
  readonly dictationAllowed: (() => boolean) | null;
  /** The last read of the bots failed; the room keeps trying. */
  readonly unreachable: boolean;
  readonly stopped: boolean;
  readonly discussion: boolean;
  readonly sending: boolean;
  readonly pending: readonly RoomSubmission[];
  readonly onReview: (item: RoomSubmission) => void;
  readonly stopRevision: string | undefined;
  readonly onStop: (() => Promise<boolean>) | undefined;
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
   * the machine refuses it if either changed. `unsent` are the messages still waiting above it.
   */
  readonly onSend: (
    text: string,
    recipientIds: ReadonlyArray<string>,
    heldIds: ReadonlyArray<string>,
    unsent: ReadonlyArray<string>,
    context?: RoomDraftContext,
  ) => Promise<"sent" | "failed" | "unconfirmed">;
  readonly onHeight: (height: number) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const dark = useColorScheme() === "dark";
  const input = useRef<TextInputInstance>(null);
  const fixList = useRef<ComponentRef<typeof ScrollView>>(null);
  const stack = useRef<ComponentRef<typeof ScrollView>>(null);
  const [text, setText] = useState(props.initial?.text ?? "");
  const uploads = useRoomFiles(props.initial?.files);
  const [quote, setQuote] = useState<MatterBotRoomMessage | null>(props.initial?.quote ?? null);
  const sending = useRef(false);
  const edit = useRef(0);
  const [typed, setTyped] = useState(false);
  const key = useRef("");
  const choice = useRef<((committed: string) => void) | null>(null);
  const contextual = Boolean(quote || uploads.files.length);
  const [caret, setCaret] = useState(text.length);
  // Set after a completion, so the field's caret follows the inserted handle.
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>();
  // A message whose send failed after a follow-up was started: kept above the card, never dropped.
  const [unsent, setUnsent] = useState<ReadonlyArray<string>>(props.initial?.unsent ?? []);
  const [noteHeight, setNoteHeight] = useState(60);
  // The heights the stack keeps whole however short the room: read from the rows themselves,
  // since they grow with the text size.
  const [rows, setRows] = useState({
    pending: 0,
    unsent: 0,
    outdated: 0,
    mention: 0,
    fix: 0,
    anyway: 0,
  });
  const measures = (row: keyof typeof rows) => (size: { readonly height: number }) => {
    const height = Math.ceil(size.height);
    setRows((current) => (current[row] === height ? current : { ...current, [row]: height }));
  };
  const body = text.trim();
  const messageLabel = props.discussion ? gt`Message the discussion` : gt`Message the room`;
  const metrics = useComposerMetrics(true);
  const keyboardUp = useComposerKeyboardButton(props.shown);
  const pill = botPillMetrics(metrics.target);
  const fileActions = useRoomFileActions();
  const quietInk = useComposerQuietInk();
  const inset = metrics.editorInset;
  const [grown, setGrown] = useState(false);
  const insertTranscript = useStableCallback((value: string) => {
    const { text: next } = insertMatterRoomDictation(text, value.slice(text.length));
    edit.current++;
    key.current = "";
    setTyped(false);
    setText(next);
    setCaret(next.length);
    setSelection({ start: next.length, end: next.length });
  });
  const dictation = useRoomDictation({
    allowed:
      props.ready && props.hostChecks && !props.sending && !uploads.picking
        ? props.dictationAllowed
        : null,
    label: messageLabel,
    text,
    onInsert: insertTranscript,
  });
  const routing = roomDraftRouting(
    body,
    props.members,
    props.retired,
    props.heldBotIds,
    props.defaultResponder,
  );
  const { active, paused, onHold, unknown, nobody } = routing;
  useImperativeHandle(ref, () => ({
    park() {
      if (props.sending || sending.current) return null;
      dictation.cancel();
      const files = uploads.park();
      return files ? { text, unsent, quote, files } : null;
    },
    replyTo(message) {
      if (!props.acceptsContext || sending.current || dictation.busyNow()) return;
      const author = active.find((bot) => bot.id === message.speaker);
      if (!text.trim() && author) {
        const prompt = `@${author.handle} `;
        setText(prompt);
        setCaret(prompt.length);
        setSelection({ start: prompt.length, end: prompt.length });
      }
      setQuote(message);
      requestAnimationFrame(() => input.current?.focus());
    },
  }));
  // "Everyone" is only true while every member can receive.
  const skips = onHold.length > 0 || paused.length > 0 || props.retired > 0;
  const options =
    active.length === 0
      ? []
      : mentionOptions(
          mentionQuery(text, caret),
          active,
          skips ? gt`All active bots` : gt`Everyone`,
        );
  const names = routing.recipients.map((bot) => bot.name).join(", ");
  const skipped = [
    onHold.length > 0
      ? gt`On hold here: ${{ names: onHold.map((bot) => bot.name).join(", ") }}`
      : null,
    paused.length > 0 ? gt`Paused: ${{ names: paused.map((bot) => bot.name).join(", ") }}` : null,
    props.retired > 0 ? gt`Retired: ${{ count: props.retired }}` : null,
  ]
    .filter((note) => note !== null)
    .join(" · ");
  const needsMention = nobody && active.length > 0 && props.defaultResponder !== "everyone";
  const to = !props.ready
    ? props.unreachable
      ? gt`Can’t read this room’s bots. Trying again…`
      : gt`Reading this room’s bots…`
    : needsMention
      ? gt`Mention a bot or type @all to send a message.`
      : nobody
        ? onHold.length > 0
          ? gt`No recipients. Resume a bot in Members or change the mention.`
          : props.retired === 0
            ? gt`No one to send to: every bot is paused`
            : paused.length === 0
              ? gt`No one to send to: every bot was retired`
              : gt`No one to send to: every bot is paused or retired`
        : routing.everyone
          ? gt`To: Everyone`
          : routing.unaddressed === 0 && skipped
            ? `${gt`To: ${{ names }}`} · ${skipped}`
            : routing.unaddressed === 0
              ? gt`To: ${{ names }}`
              : // Addressing one bot wakes only that one; it does not hide the message from the rest.
                `${gt`To: ${{ names }}`} · ${routing.readers === 1 ? gt`the other bot can read it` : gt`the other bots can read it`}`;
  // A send while the room is paused drops the replies waiting for Continue: say so first, as web does.
  const replaces = props.waiting !== null && body.length > 0 && !nobody;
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
          props.heldBotIds,
        ).unknown;
  // A machine that can't check a send routes it by its own reading and drops waiting replies
  // unasked: a bot paused or a cap reached there since this page last read the room would
  // change who hears the message, or what it replaces, unseen. Sending waits for its update.
  const { outdated, held, sendable, ready } = roomSendGate({
    ready: props.ready,
    hostChecks: props.hostChecks,
    sending:
      props.sending || uploads.picking || dictation.active || (contextual && !props.acceptsContext),
    empty: body.length === 0,
    nobody,
    unknown: unknown.length,
    flagged: flagged.length,
  });
  const named = held ? flagged : unknown;
  const handles = named.map((handle) => `@${handle}`).join(", ");
  // A paused member's handle is spelled right; the room just skips it.
  const pausedHandles = named.filter((handle) =>
    paused.some((bot) => bot.handle.toLowerCase() === handle),
  ).length;
  // Says what this send does, not what a bot may read later in the room.
  const mentionsHold = named.some((handle) =>
    onHold.some((bot) => bot.handle.toLowerCase() === handle),
  );
  const heldTitle = mentionsHold
    ? gt`Not sending to ${{ handles }}`
    : pausedHandles === named.length
      ? gt`Paused: ${{ handles }}`
      : pausedHandles === 0
        ? gt`Can’t find ${{ handles }} in this room`
        : gt`Not sending to ${{ handles }}`;
  const heldDetail = mentionsHold
    ? gt`Resume held bots in Members or remove their handles.`
    : pausedHandles === named.length
      ? gt`Paused bots don’t hear the room. Remove the handle, or turn the bot back on.`
      : gt`Fix the handle, or remove it.`;
  const fixes = flagged.flatMap((handle) => {
    const bot = nearestMember(handle, active);
    return bot ? [{ from: handle, bot }] : [];
  });
  const outdatedTitle = gt`Matter on ${{ machine: props.machine }} needs an update`;
  // The lists are given their heights: Yoga stops shrinking a stack once one panel reaches a
  // least height.
  const { scrolls, mentionHeight, fixHeight } = roomStackHeights({
    room: props.maxStack,
    unsent: unsent.length > 0 ? rows.unsent : 0,
    pending: props.pending.length ? rows.pending : 0,
    outdated: outdated ? rows.outdated : 0,
    mentions: options.length,
    mentionRow: rows.mention || 44,
    held,
    note: noteHeight,
    fixes: fixes.length,
    fixRow: rows.fix || 44,
    anyway: rows.anyway,
  });
  // The rows nearest the field show first; the rest is a scroll up.
  const toField = () => {
    stack.current?.scrollToEnd({ animated: false });
    stack.current?.flashScrollIndicators();
  };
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
    const next = giveBackDraft(text, unsent, failed);
    if (!text) setTyped(false);
    setText(next.text);
    setUnsent(next.unsent);
  });
  const putBack = () => {
    if (sending.current || dictation.busyNow()) return;
    // What is typed now trades places with it: each message keeps its own words and its own bots.
    const next = putBackDraft(text, unsent);
    if (next === null) return;
    selectionHaptic();
    setUnsent(next.unsent);
    setTyped(false);
    setText(next.text);
    setCaret(next.text.length);
    setSelection(undefined);
    input.current?.focus();
  };
  const confirmContext = useStableCallback(
    (version: number, result: "sent" | "failed" | "unconfirmed") => {
      sending.current = false;
      uploads.finish(result);
      if (result === "failed") return;
      setQuote(null);
      if (edit.current === version) {
        setText("");
        setCaret(0);
      }
    },
  );
  /** `anyway` sends a draft whose @handle matches nobody, to the bots the card names. */
  const send = (anyway = false) => {
    if (anyway ? !sendable : !ready) return;
    if (sending.current || dictation.busyNow()) return;
    sending.current = true;
    const version = ++edit.current;
    setTyped(false);
    tapHaptic();
    if (contextual) {
      uploads.start();
      void props
        .onSend(body, routing.recipientIds, props.waiting ?? [], unsent, {
          files: uploads.files,
          ...(quote ? { replyTo: quote.id } : {}),
        })
        .then((result) => confirmContext(version, result));
      return;
    }
    // Cleared at once, so a follow-up typed while this one sends is never wiped.
    setText("");
    setCaret(0);
    void props.onSend(body, routing.recipientIds, props.waiting ?? [], unsent).then((sent) => {
      sending.current = false;
      if (sent === "failed") giveBack(body);
    });
  };

  const offerStop =
    props.ready &&
    props.hostChecks &&
    !props.sending &&
    !uploads.picking &&
    !dictation.active &&
    roomStopShortcut(text, typed, contextual, props.stopRevision);
  const enabled = ready || offerStop;
  const stillCurrent = useStableCallback(
    (version: number, revision: string | undefined) =>
      edit.current === version &&
      offerStop &&
      revision === props.stopRevision &&
      input.current !== null,
  );
  const submit = () => {
    if (sending.current || choice.current || dictation.busyNow()) return;
    const revision = props.stopRevision;
    const stop = props.onStop;
    if (!stop || !offerStop) {
      send();
      return;
    }
    const version = edit.current;
    const offer = (committed: string) => {
      if (committed !== text || !stillCurrent(version, revision)) return;
      Dialog.alert(
        gt`Stop This Discussion?`,
        ready ? gt`Stop the current replies or send “${{ text }}” as a message.` : to,
        [
          { text: gt`Cancel`, style: "cancel" },
          ...(ready
            ? [
                {
                  text: gt`Send as Message`,
                  onPress: () => {
                    if (stillCurrent(version, revision)) send();
                  },
                },
              ]
            : []),
          {
            text: gt`Stop Discussion`,
            style: "destructive",
            onPress: async () => {
              if (!stillCurrent(version, revision)) return;
              sending.current = true;
              const stopped = await stop();
              sending.current = false;
              if (stopped && edit.current === version) {
                setTyped(false);
                setText("");
                setCaret(0);
              }
            },
          },
        ],
      );
    };
    // React Native doesn't expose marked text. Wait for the input method to commit before offering Stop.
    if (input.current?.isFocused()) {
      choice.current = offer;
      input.current.blur();
    } else offer(text);
  };

  // The same panels in either frame: one that shrinks them to fit, or one that scrolls them.
  const panels = dictation.active ? null : (
    <>
      {props.pending.length ? (
        <MMeasured onSize={measures("pending")}>
          <GlassLayer radius={RADIUS} clip>
            {props.pending.map((item, index) => (
              <Pressable
                key={item.nonce}
                accessibilityRole="button"
                accessibilityHint={gt`Check delivery or retry the original message.`}
                disabled={props.sending}
                onPress={() => props.onReview(item)}
                style={({ pressed }) => [
                  styles.option,
                  index ? styles.optionRule : null,
                  pressed && styles.optionPressed,
                ]}
              >
                <View style={styles.lead}>
                  <MSymbol
                    name="exclamationmark.circle.fill"
                    size={17}
                    tintColor={MatterColors.orange}
                  />
                </View>
                <View style={styles.heldText}>
                  <MText variant="subheadline" weight="600">{gt`Delivery Unconfirmed`}</MText>
                  <MText variant="footnote" color="secondaryInk" numberOfLines={1}>
                    {item.text}
                  </MText>
                </View>
                <MSymbol name="chevron.right" size={13} color="secondaryLabel" />
              </Pressable>
            ))}
          </GlassLayer>
        </MMeasured>
      ) : null}
      {unsent.length > 0 ? (
        <FloatingGlassPanel fade={!scrolls}>
          <MMeasured onSize={measures("unsent")}>
            <GlassLayer radius={RADIUS} clip>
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
          </MMeasured>
        </FloatingGlassPanel>
      ) : null}
      {options.length > 0 ? (
        <FloatingGlassPanel fade={!scrolls} style={styles.yields}>
          <GlassLayer radius={RADIUS} clip style={styles.shrinks}>
            <ScrollView
              accessibilityRole="menu"
              accessibilityLabel={gt`Mention`}
              keyboardShouldPersistTaps="always"
              style={{ maxHeight: mentionHeight }}
            >
              {options.map((option, index) => (
                <MMeasured key={option.handle} onSize={index === 0 ? measures("mention") : unread}>
                  <Pressable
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
                </MMeasured>
              ))}
            </ScrollView>
          </GlassLayer>
        </FloatingGlassPanel>
      ) : null}
      {outdated ? (
        <FloatingGlassPanel fade={!scrolls}>
          <MMeasured onSize={measures("outdated")}>
            <GlassLayer radius={RADIUS} clip>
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
          </MMeasured>
        </FloatingGlassPanel>
      ) : null}
      {held ? (
        <FloatingGlassPanel fade={!scrolls} style={styles.shrinks}>
          <GlassLayer radius={RADIUS} clip style={styles.shrinks}>
            {/* The note and three fixes and a half show; more typos, or less room, scroll them,
              down to the note and its first fix. */}
            <ScrollView
              ref={fixList}
              keyboardShouldPersistTaps="always"
              // Fixes that don't fit are below the note: the bar shows there is more.
              onLayout={() => fixList.current?.flashScrollIndicators()}
              style={[styles.fixList, { maxHeight: fixHeight }]}
            >
              <MMeasured
                accessible
                accessibilityRole="alert"
                onSize={(size) => setNoteHeight(Math.round(size.height))}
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
              </MMeasured>
              {fixes.map(({ from, bot }, index) => (
                <MMeasured key={from} onSize={index === 0 ? measures("fix") : unread}>
                  <Pressable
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
                </MMeasured>
              ))}
            </ScrollView>
            <MMeasured onSize={measures("anyway")}>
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
            </MMeasured>
          </GlassLayer>
        </FloatingGlassPanel>
      ) : null}
    </>
  );

  return (
    <View pointerEvents="box-none">
      {/* What floats over the log keeps to the room above the keyboard: the mention list gives
          way first, then the note's own rows scroll, so the card and the send stay in reach.
          Where each panel at its least is still too much, the stack scrolls, ending at the
          field. */}
      {scrolls ? (
        <ScrollView
          ref={stack}
          pointerEvents="box-none"
          keyboardShouldPersistTaps="always"
          bounces={false}
          onLayout={toField}
          onContentSizeChange={toField}
          style={[styles.stackFrame, { maxHeight: props.maxStack }]}
        >
          <View pointerEvents="box-none" style={styles.stack}>
            {panels}
          </View>
        </ScrollView>
      ) : (
        <View pointerEvents="box-none" style={[styles.stack, { maxHeight: props.maxStack }]}>
          {panels}
        </View>
      )}
      {/* The card alone sets the log's end; the lists above it float over the log. */}
      <MMeasured onSize={(size) => props.onHeight(size.height)}>
        <ComposerSurface radius={grown ? GROWN_RADIUS : pill.radius}>
          <MMeasured onSize={(size) => setGrown(size.height > pill.height + 0.5)}>
            {/* An empty field addresses no one yet; its placeholder says who hears a message. */}
            {body || contextual || nobody || !props.ready ? (
              <MText
                variant="caption1"
                style={[
                  styles.to,
                  // Label, not secondary: this is the line read before sending.
                  { color: nobody && !needsMention ? MatterColors.needsInk : MatterColors.label },
                ]}
              >
                {replaces ? `${to} · ${gt`replaces the waiting replies`}` : to}
              </MText>
            ) : null}
            {quote ? (
              <View style={styles.quote}>
                <RoomQuote
                  composing
                  source={quote}
                  author={
                    quote.speaker === "user"
                      ? gt`You`
                      : (props.members.find((bot) => bot.id === quote.speaker)?.name ??
                        gt`Former member`)
                  }
                  onJump={props.onJump}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Cancel reply`}
                  disabled={props.sending || dictation.active}
                  onPress={() => setQuote(null)}
                  style={styles.dismiss}
                >
                  <MSymbol name="xmark.circle.fill" size={18} color="secondaryLabel" />
                </Pressable>
              </View>
            ) : null}
            {uploads.files.length ? (
              <View style={styles.inset}>
                <RoomFileStrip
                  files={uploads.files}
                  locked={props.sending || uploads.picking || dictation.active}
                  onRemove={uploads.remove}
                />
              </View>
            ) : null}
            {contextual && !props.acceptsContext ? (
              <MText
                variant="footnote"
                color="secondaryInk"
                style={styles.inset}
              >{gt`Update this machine or remove the reply and attachments to send.`}</MText>
            ) : null}
            <ComposerDictationError
              error={dictation.voice.state.error}
              code={dictation.voice.state.errorCode}
              onDismiss={dictation.cancel}
            />
            <View style={[styles.field, dictation.active && styles.hidden]}>
              {props.acceptsContext ? (
                <ComposerPlus
                  pill
                  metrics={metrics}
                  actions={fileActions}
                  disabled={
                    props.sending ||
                    dictation.active ||
                    uploads.picking ||
                    uploads.files.length >= MATTER_ROOM_FILE_LIMIT
                  }
                  onPick={(id) => void uploads.pick(id)}
                />
              ) : null}
              <View style={[styles.editor, props.acceptsContext ? null : styles.editorEdge]}>
                <TextInput
                  ref={input}
                  value={text}
                  editable={!dictation.active}
                  multiline
                  placeholder={
                    nobody
                      ? messageLabel
                      : props.stopped
                        ? props.discussion
                          ? gt`Message to restart this discussion`
                          : gt`Message to start the room again`
                        : skips
                          ? messageLabel
                          : gt`Message, or @mention a bot`
                  }
                  placeholderTextColor={quietInk}
                  accessibilityLabel={messageLabel}
                  cursorColor={tint}
                  selectionColor={tint}
                  selection={selection}
                  onKeyPress={(event) => {
                    key.current = event.nativeEvent.key;
                  }}
                  onEndEditing={(event) => {
                    const offer = choice.current;
                    choice.current = null;
                    offer?.(event.nativeEvent.text);
                  }}
                  onChangeText={(next) => {
                    // A final native edit can arrive as the field resigns focus.
                    dictation.cancel();
                    edit.current++;
                    setTyped(key.current.length === 1 || key.current === "Backspace");
                    key.current = "";
                    setText(next);
                    setSelection(undefined);
                  }}
                  onSelectionChange={(event) => {
                    setCaret(event.nativeEvent.selection.end);
                    setSelection(undefined);
                  }}
                  allowFontScaling={false}
                  style={[
                    styles.input,
                    {
                      color: MatterColors.label,
                      fontSize: metrics.text.fontSize,
                      lineHeight: metrics.text.lineHeight,
                      // A margin over the field and a cap of whole lines: a long draft scrolled to
                      // its end is cut between lines, not through one under the To line.
                      marginTop: inset,
                      paddingBottom: inset,
                      minHeight: metrics.control - inset,
                      maxHeight: MAX_LINES * metrics.text.lineHeight + inset,
                    },
                  ]}
                />
              </View>
              <View style={styles.actions}>
                {keyboardUp ? <ComposerHideKeyboard pill metrics={metrics} /> : null}
                {dictation.available && !dictation.active ? (
                  <ComposerMic
                    pill
                    metrics={metrics}
                    disabled={false}
                    onPress={() => {
                      if (!sending.current && !choice.current) dictation.start();
                    }}
                  />
                ) : null}
                <ComposerCircle
                  key={offerStop ? props.stopRevision : "send"}
                  pill
                  kind={offerStop ? "stop" : "send"}
                  metrics={metrics}
                  accessibilityLabel={offerStop ? gt`Stop Discussion…` : gt`Send`}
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
                  disabled={!enabled}
                  busy={props.sending}
                  onPress={submit}
                />
              </View>
            </View>
            {dictation.active ? (
              <ComposerDictation
                pill
                metrics={metrics}
                state={dictation.voice.state}
                statusLabel={dictation.presentation.statusLabel}
                elapsedSeconds={dictation.voice.elapsedSeconds}
                audioLevels={dictation.voice.audioLevels}
                canConfirm={dictation.voice.state.phase === "recording"}
                onCancel={dictation.cancel}
                onConfirm={dictation.stop}
              />
            ) : null}
          </MMeasured>
        </ComposerSurface>
      </MMeasured>
    </View>
  );
}

const styles = StyleSheet.create({
  stackFrame: { flexGrow: 0 },
  stack: { gap: 8, paddingBottom: 8, justifyContent: "flex-end" },
  // With too little room over the keyboard the mention list gives way before the notes do.
  yields: { flexShrink: 3 },
  shrinks: { flexShrink: 1 },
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
  inset: { paddingHorizontal: 16 },
  // The line that addresses the message, as a mail header sits over its body.
  to: { paddingTop: 9, paddingHorizontal: 16 },
  quote: { flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 16, paddingRight: 6 },
  dismiss: { minWidth: 40, minHeight: 40, alignItems: "center", justifyContent: "center" },
  field: { flexDirection: "row", alignItems: "flex-end" },
  hidden: { display: "none" },
  editor: { flex: 1, minWidth: 0 },
  editorEdge: { paddingLeft: 16 },
  actions: { flexDirection: "row", alignItems: "center", paddingRight: 4 },
  input: { letterSpacing: -0.43, paddingTop: 0, paddingHorizontal: 0 },
});
