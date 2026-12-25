import { useMessages, useGT } from "gt-react-native";
import { OrchestrateChip } from "../orchestrate/OrchestrateChip";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Platform, Pressable, StyleSheet, useColorScheme, View } from "react-native";
import Animated, {
  LayoutAnimationConfig,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { ComposerEditor, type ComposerEditorHandle } from "../../../../components/ComposerEditor";
import { useComposerBottomInset } from "../../../../components/ComposerSurface";
import { FilePreviewModal } from "../../../../components/ui/FilePreviewModal";
import { VideoPreviewModal } from "../../../../components/ui/VideoPreviewModal";
import { ComposerAddSecretSheet } from "../../../threads/ComposerAddSecretSheet";
import type { DraftComposerFileAttachment } from "../../../../lib/composerImages";
import { useDuoBottomBarInset } from "../../../../native/native-layout-metrics";
import { subscribeMatterReplyRequests, useMatterReply } from "../../replies/matterReplies";
import { selectionHaptic, tapHaptic } from "../ui/haptics";
import { useInterfaceFontFamilies } from "../ui/interfaceFontStore";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useLayoutMargin } from "../ui/tokens";
import { useComposerKeyboardButton } from "../ui/useSoftwareKeyboard";
import { ComposerAttachments } from "./ComposerAttachments";
import { ComposerDictation } from "./ComposerDictation";
import { ComposerPad } from "./ComposerPad";
import { ComposerFold } from "./ComposerFold";
import {
  COMPOSER_MODE_COPY,
  botPillMetrics,
  composerEditorMetrics,
  composerRowChips,
} from "./composerLogic";
import { ComposerNotices } from "./ComposerNotices";
import {
  ComposerCircle,
  ComposerCompactChip,
  ComposerHideKeyboard,
  ComposerMic,
  ComposerPlus,
  ComposerQuietChip,
  ComposerVoiceBesideStop,
  COMPOSER_QUIET_INK,
  useComposerQuietInk,
} from "./ComposerRow";
import { MATTER_QUICK_SPRING } from "../ui/motion";
import { useBotChat } from "../chat/bot/BotChatContext";
import { DUO_STAGE, useDuoStage } from "../chat/bot/duoStage";
import { ComposerSuggestions } from "./ComposerSuggestions";
import { ComposerSurface } from "./ComposerSurface";
import type { ComposerController } from "./useComposerController";
import { oneRowDown, useOneRowBox, useShortKeyboardPage, type OneRowBox } from "./oneRowBox";
import { CIRCLE_INSET, useComposerMetrics, type ComposerMetrics } from "./useComposerMetrics";

// Row 1 starts this far below the card's top edge. Row 2 tucks ROW_TUCK under row 1 and keeps
// ROW_FOOT under it, so as in Sleeve the placeholder's caps start 20pt down, row 2's centres sit
// 25pt in from the bottom, and the empty card is 88.5pt tall.
const CARD_PAD = 4;
const FIELD_START = { start: 0, end: 0 };
const ROW_TUCK = 6.5;
const ROW_FOOT = 3;
// In one row the buttons stand on the field's own line, in targets that close up to the mic's.
const MIC_TUCK = 1.5;
const FIELD_GAP = 4;
// Words this close to the buttons take the whole width, before the field wraps them itself; once
// they have it they keep it until they are clearly shorter, so one letter never turns the box.
const ONE_ROW_SPARE = 14;
const ONE_ROW_RETURN = 44;
// The read-only card is one short line; at the card's 28pt corner it would read as a capsule.
const READ_ONLY_RADIUS = 20;
// Above the keyboard the card keeps this gap.
const KEYBOARD_GAP = 8;
// Without the keyboard, Sleeve's card ends 25pt above the bottom of a Face ID iPhone.
const HOME_INDICATOR_TUCK = 9;
// The mode and model chips fit between + and the mic by their own measured width, roughly.
const COMPACT_CHIP_WIDTH = 102;
/** Row 2's width when it last laid out, so a new composer's chips show on its first frame. */
let lastRowWidth = 0;
// Plan and Goal read in full ink beside the quiet chips.
const MODE_INK = { light: "#1A1A1C", dark: "#EDEDEF" } as const;
export type ComposerVariant = "default" | "bot-pill";

export interface ComposerPrediction {
  readonly text: string | null;
  readonly accept: () => void;
}

/** Sleeve's two-row composer card, or a one-line glass pill in bot chats, with notices above it. */
export function ComposerCard(props: {
  readonly controller: ComposerController;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  /** The reader can't write here, so the card says so instead of offering a field. */
  readonly readOnly: boolean;
  readonly hidden: boolean;
  readonly prediction: ComposerPrediction | null;
  /** Where the reply bar's reply is kept: the thread's key, or null for a new chat. */
  readonly replyKey: string | null;
  /** The field takes the keyboard as it joins the window. */
  readonly autoFocus: boolean;
  /** The card fills its parent's height, its empty part focusing the field (the tabletop deck). */
  readonly grow?: boolean;
  /** Closes to one row while the keyboard is up on a short page. */
  readonly box: OneRowBox;
  /** Voice Mode runs in this chat: the field is for typing beside it, as the desktop says. */
  readonly voice?: boolean;
  /** Bot chats use the one-line glass pill; agent chats and drafts keep the two-row card. */
  readonly variant?: ComposerVariant;
}) {
  // A question that takes only its card's choices leaves no message to write, so the box makes way,
  // its draft kept. Voice Mode keeps it: the box holds its End.
  const stopsOnly = props.controller.thread?.choosesAbove === true && props.voice !== true;
  const hidden = props.hidden || stopsOnly;
  const pill = props.variant === "bot-pill";
  const stage = useDuoStage() !== null && pill;
  const metrics = useComposerMetrics(pill, stage);
  const [expanded, setExpanded] = useState(false);
  const bottom = { paddingBottom: useComposerRestPadding(stage) };
  // The card's edges line up with the header's discs and the transcript's text, as in Sleeve.
  const layoutMargin = useLayoutMargin();
  const margin = stage ? DUO_STAGE.composer.leading : layoutMargin;
  const { controller } = props;
  const replying = useMatterReply(props.replyKey) !== null;
  const pillMetrics = botPillMetrics(metrics.target);
  const { box } = props;
  const [rowWidth, setRowWidth] = useState(() => lastRowWidth);
  const [words, setWords] = useState({ width: 0, height: 0 });
  const { chips } = controller;
  const lead = metrics.edgeInset + metrics.target;
  const trail =
    metrics.edgeInset +
    metrics.target * 2 -
    MIC_TUCK +
    (controller.voice.showsMic ? metrics.target - MIC_TUCK : 0) +
    FIELD_GAP;
  const room = rowWidth - lead - trail - ONE_ROW_SPARE;
  const [wide, setWide] = useState(false);
  const wraps =
    controller.draft.text.length > 0 &&
    (words.height > metrics.text.lineHeight * 1.5 ||
      words.width > (wide ? room - ONE_ROW_RETURN : room));
  if (wraps !== wide) setWide(wraps);
  const short = useShortKeyboardPage() && !pill && props.grow !== true;
  // What needs a row of its own keeps the two: a mode to leave, a suggestion to take, dictation.
  const oneRow = useOneRowBox(box, {
    short,
    fits:
      !props.readOnly &&
      !hidden &&
      !wraps &&
      !metrics.accessibilitySize &&
      chips.mode === null &&
      chips.orchestrate === null &&
      (props.prediction?.text ?? null) === null &&
      (controller.thread?.approvalPlaceholder ?? null) === null &&
      props.voice !== true &&
      !isDictationShown(controller),
    saving: oneRowSaving(metrics),
  });
  const { strip, queued, pendingImageCount } = controller.attachments;
  const empty =
    controller.draft.text.length === 0 && strip.length + queued.length + pendingImageCount === 0;
  const extra = useRef({ lines: 0, photos: 0 });
  // Measured in the same layouts as the dock, so the two never disagree on where the box ends.
  const measureExtra = (part: "lines" | "photos", height: number) => {
    extra.current[part] = Math.max(0, height);
    if (empty) box.emptying.set(extra.current.lines + extra.current.photos);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the UI thread how much of the box leaves as a send empties it
  useLayoutEffect(() => {
    box.emptying.set(empty ? extra.current.lines + extra.current.photos : 0);
  }, [box, empty]);
  const lowered = useAnimatedStyle(() => ({ transform: [{ translateY: oneRowDown(box) }] }));
  const slot = useAnimatedStyle(() => ({ marginTop: oneRowDown(box) }));
  if (props.readOnly && controller.source.connectionState === "connected") {
    return (
      <Animated.View style={[{ paddingHorizontal: margin }, bottom]}>
        <ReadOnlyCard metrics={metrics} />
      </Animated.View>
    );
  }
  const menu = controller.composerMenu;
  const suggestionsOpen =
    !controller.locked &&
    menu.trigger !== null &&
    (menu.items.length > 0 || menu.trigger.kind === "pull-request");
  return (
    <Animated.View
      pointerEvents={short ? "box-none" : "auto"}
      style={[
        { paddingHorizontal: margin },
        bottom,
        props.grow ? styles.grow : null,
        props.hidden ? styles.hidden : null,
      ]}
    >
      {/* A restored menu needs its entering callback to materialize the glass. */}
      {suggestionsOpen ? (
        <Animated.View
          style={[styles.suggestions, { left: margin, right: margin }, lowered]}
          pointerEvents="box-none"
        >
          <ComposerSuggestions
            items={menu.items}
            triggerKind={menu.trigger?.kind ?? null}
            isLoading={menu.isLoading}
            error={menu.error}
            rowHeight={metrics.control}
            onSelect={(item) => {
              selectionHaptic();
              menu.onSelect(item);
            }}
          />
        </Animated.View>
      ) : null}
      <LayoutAnimationConfig skipEntering>
        <Animated.View pointerEvents="box-none" style={lowered}>
          <ComposerNotices controller={controller} suggestionsOpen={suggestionsOpen} />
        </Animated.View>
        {stopsOnly && !props.hidden ? (
          <BareStop controller={controller} metrics={metrics} grow={props.grow === true} />
        ) : null}
        <Animated.View
          style={[props.grow ? styles.grow : null, slot, stopsOnly ? styles.hidden : null]}
        >
          <ComposerSurface
            radius={
              pill
                ? expanded
                  ? 18
                  : pillMetrics.radius
                : oneRow
                  ? metrics.control / 2
                  : metrics.radius
            }
            style={props.grow ? styles.grow : undefined}
          >
            {props.replyKey === null ? null : (
              <ReplyFocusBridge replyKey={props.replyKey} editorRef={props.editorRef} />
            )}
            {pill ? (
              <View
                style={props.grow ? styles.grow : undefined}
                onLayout={(event) =>
                  setExpanded(event.nativeEvent.layout.height > pillMetrics.height + 0.5)
                }
              >
                <Attachments
                  controller={controller}
                  metrics={metrics}
                  onHeight={(height) => measureExtra("photos", height)}
                />
                <BotPillBody
                  onExtra={(height) => measureExtra("lines", height)}
                  controller={controller}
                  metrics={metrics}
                  editorRef={props.editorRef}
                  hidden={hidden}
                  prediction={props.prediction}
                  autoFocus={props.autoFocus}
                  voice={props.voice === true}
                  replying={replying}
                  grow={props.grow === true}
                />
              </View>
            ) : (
              <>
                {/* Everything in the card that isn't a control is the message box. */}
                <Pressable
                  accessible={false}
                  style={StyleSheet.absoluteFill}
                  onPress={() => props.editorRef.current?.focus()}
                />
                <Attachments
                  controller={controller}
                  metrics={metrics}
                  onHeight={(height) => measureExtra("photos", height)}
                />
                <EditorRow
                  box={box}
                  oneRow={oneRow ? { lead, trail } : null}
                  lead={lead}
                  trail={trail}
                  onWords={short ? setWords : undefined}
                  onExtra={(height) => measureExtra("lines", height)}
                  controller={controller}
                  metrics={metrics}
                  editorRef={props.editorRef}
                  hidden={hidden}
                  prediction={props.prediction}
                  autoFocus={props.autoFocus}
                  voice={props.voice === true}
                  replying={replying}
                />
                {props.grow ? (
                  <ComposerPad
                    controller={controller}
                    onType={() => props.editorRef.current?.focus()}
                  />
                ) : null}
                <ControlRow
                  controller={controller}
                  metrics={metrics}
                  padMic={props.grow === true}
                  hidden={hidden}
                  box={box}
                  short={short}
                  rowWidth={rowWidth}
                  onRowWidth={setRowWidth}
                />
              </>
            )}
          </ComposerSurface>
        </Animated.View>
        <Previews controller={controller} />
      </LayoutAnimationConfig>
    </Animated.View>
  );
}

/** Stop alone, where the message box ends, while the card above takes the answer. */
function BareStop(props: {
  readonly controller: ComposerController;
  readonly metrics: ComposerMetrics;
  readonly grow: boolean;
}) {
  const gt = useGT();
  const { thread } = props.controller;
  const bot = useBotChat() !== null;
  if (!thread?.canStop) return null;
  return (
    <View
      pointerEvents="box-none"
      style={[styles.bareStop, props.grow ? styles.grow : null, { marginRight: -CIRCLE_INSET }]}
    >
      <ComposerCircle
        kind="stop"
        metrics={props.metrics}
        accessibilityLabel={bot ? gt`Stop` : gt`Stop agent`}
        disabled={!thread.canOperate}
        onPress={() => {
          tapHaptic();
          thread.stop();
        }}
      />
    </View>
  );
}

/** What the card gives back in one row. */
export function oneRowSaving(metrics: Pick<ComposerMetrics, "target">): number {
  return CARD_PAD + metrics.target + ROW_FOOT - ROW_TUCK;
}

/** The card's gap to the screen's bottom edge without the keyboard, for a bottom inset. */
export function composerRestPadding(inset: number): number {
  return Platform.OS === "ios" && !Platform.isPad
    ? Math.max(12, inset - HOME_INDICATOR_TUCK)
    : inset;
}

/**
 * The card's gap to the screen's bottom edge without the keyboard. On the Duo it rests where UIKit
 * floats a bottom bar, level with the last button of the vertical bar beside it. On a bot's `stage` it has its own.
 */
export function useComposerRestPadding(stage = false): number {
  const inset = useComposerBottomInset();
  const bar = useDuoBottomBarInset();
  return stage ? DUO_STAGE.composer.bottom : (bar ?? composerRestPadding(inset));
}

/** KeyboardStickyView translates the whole dock, keeping the measured card and its lanes together. */
export function composerKeyboardOffset(restPadding: number, stage = false) {
  // On the Duo's stage the pill keeps its resting gap over the keys.
  return stage ? 0 : restPadding - KEYBOARD_GAP;
}

function ReplyFocusBridge(props: {
  readonly replyKey: string;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
}) {
  const { replyKey, editorRef } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a Reply triggered in the transcript focuses the native field so the user can type the answer
  useEffect(
    () => subscribeMatterReplyRequests(replyKey, () => editorRef.current?.focus()),
    [replyKey, editorRef],
  );
  return null;
}

function Attachments(props: {
  readonly controller: ComposerController;
  readonly metrics: ComposerMetrics;
  readonly onHeight: (height: number) => void;
}) {
  const { controller } = props;
  const { attachments, environmentId } = controller;
  const openDocumentTile = (attachment: DraftComposerFileAttachment) =>
    attachments.openDocument?.({
      attachmentId: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
    });
  const open =
    environmentId !== null &&
    (attachments.strip.length > 0 ||
      attachments.queued.length > 0 ||
      attachments.pendingImageCount > 0);
  return (
    <View onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}>
      <ComposerFold open={open} anchor="top">
        {environmentId === null ? null : (
          <ComposerAttachments
            environmentId={environmentId}
            attachments={attachments.strip}
            queuedAttachments={attachments.queued}
            pendingImageCount={attachments.pendingImageCount}
            locked={controller.locked}
            onRemove={attachments.remove}
            onRemoveQueued={attachments.removeQueued}
            onPressPreview={attachments.onPressPreview}
            onPressVideo={attachments.onPressVideo}
            {...(attachments.openDocument ? { onPressDocument: openDocumentTile } : {})}
          />
        )}
      </ComposerFold>
    </View>
  );
}

function isDictationShown(controller: ComposerController): boolean {
  const { voice } = controller;
  return (
    voice.dictating ||
    voice.controller.state.phase === "transcribing" ||
    voice.controller.state.phase === "post-processing" ||
    voice.controller.state.phase === "preparing"
  );
}

/**
 * The bot chat's one-line glass pill: leading + disc, growing field, trailing mic disc and
 * accented Voice / Send / Stop circle. Multi-line text grows the capsule upward while keeping
 * the discs anchored at the bottom; dictation swaps the row in place.
 */
function BotPillBody(props: {
  readonly controller: ComposerController;
  readonly metrics: ComposerMetrics;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly hidden: boolean;
  readonly prediction: ComposerPrediction | null;
  readonly autoFocus: boolean;
  readonly voice: boolean;
  readonly replying: boolean;
  readonly grow: boolean;
  readonly onExtra: (height: number) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const dark = useColorScheme() === "dark";
  const { controller, metrics } = props;
  const { voice, circle, chips } = controller;
  const pill = botPillMetrics(metrics.target);
  const dictationShown = isDictationShown(controller);
  const rowMic = voice.showsMic && !props.grow;
  const keyboardUp = useComposerKeyboardButton(!props.hidden);
  return (
    <>
      {chips.mode !== null ? (
        <View style={[styles.pillModeRow, { paddingHorizontal: pill.pad + 4 }]}>
          <ComposerQuietChip
            metrics={metrics}
            label={messages(COMPOSER_MODE_COPY[chips.mode.mode].label)}
            accessibilityLabel={gt`Mode: ${{ mode: messages(COMPOSER_MODE_COPY[chips.mode.mode].label) }}`}
            accessibilityHint={gt`Changes how the agent works on your next message`}
            symbol={COMPOSER_MODE_COPY[chips.mode.mode].symbol}
            ink={dark ? MODE_INK.dark : MODE_INK.light}
            actions={chips.mode.actions}
            disabled={!chips.mode.canChange}
            onPick={(id) => {
              selectionHaptic();
              chips.mode?.onPick(id);
            }}
          />
        </View>
      ) : null}
      <View style={styles.pillRow}>
        {dictationShown ? (
          <View style={styles.fill}>
            <ComposerDictation
              pill
              metrics={metrics}
              state={voice.controller.state}
              statusLabel={voice.presentation.statusLabel}
              elapsedSeconds={voice.controller.elapsedSeconds}
              audioLevels={voice.controller.audioLevels}
              canConfirm={voice.controller.state.phase === "recording"}
              onCancel={voice.controller.cancel}
              onConfirm={() => void voice.controller.stop()}
              canSend={voice.canSend}
              sendPending={voice.sendPending}
              sendLabel={voice.sendLabel}
              onSend={voice.send}
            />
          </View>
        ) : (
          <>
            <ComposerPlus
              pill
              metrics={metrics}
              actions={controller.plus.actions}
              disabled={controller.plus.disabled}
              onPick={(id) => {
                selectionHaptic();
                controller.plus.onPick(id);
              }}
            />
            <EditorRow
              pill
              onExtra={props.onExtra}
              controller={controller}
              metrics={metrics}
              editorRef={props.editorRef}
              hidden={props.hidden}
              prediction={props.prediction}
              autoFocus={props.autoFocus}
              voice={props.voice}
              replying={props.replying}
            />
            <View style={[styles.pillTrailing, { paddingRight: pill.pad / 2 }]}>
              {keyboardUp ? <ComposerHideKeyboard pill metrics={metrics} /> : null}
              {rowMic ? (
                <ComposerMic
                  pill
                  metrics={metrics}
                  disabled={!controller.source.canOperate || controller.locked || voice.micBusy}
                  rawAudio={voice.rawAudio}
                  openSettings={
                    voice.controller.state.phase === "error" &&
                    voice.controller.state.errorAction === "settings"
                  }
                  onPress={() => void voice.start()}
                />
              ) : null}
              <ComposerCircle
                pill
                kind={circle.kind}
                metrics={metrics}
                accessibilityLabel={circle.label}
                {...(circle.hint ? { accessibilityHint: circle.hint } : {})}
                disabled={circle.disabled}
                busy={circle.busy}
                onPress={circle.onPress}
                {...(circle.menu ? { menu: circle.menu } : {})}
              />
            </View>
          </>
        )}
      </View>
      {props.grow ? (
        <ComposerPad controller={controller} onType={() => props.editorRef.current?.focus()} />
      ) : null}
    </>
  );
}

/** Row 1: the field, and the predicted next message as ghost text while the draft is empty. */
function EditorRow(props: {
  readonly controller: ComposerController;
  readonly metrics: ComposerMetrics;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly hidden: boolean;
  readonly prediction: ComposerPrediction | null;
  readonly autoFocus: boolean;
  readonly voice: boolean;
  readonly replying: boolean;
  readonly pill?: boolean;
  /** How much taller than one line the field stands. */
  readonly onExtra: (height: number) => void;
  /** The two-row card's, which can close to one row with these insets. */
  readonly box?: OneRowBox;
  readonly lead?: number;
  readonly trail?: number;
  readonly oneRow?: { readonly lead: number; readonly trail: number } | null;
  readonly onWords?:
    | ((size: { readonly width: number; readonly height: number }) => void)
    | undefined;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const quietInk = useComposerQuietInk();
  const stage = useDuoStage();
  const stagePlaceholder = stage?.colors?.placeholder;
  const fontFamily = useInterfaceFontFamilies().regular;
  const { controller, metrics, editorRef, hidden, prediction } = props;
  const pill = props.pill === true;
  const [contentHeight, setContentHeight] = useState<number>(metrics.text.lineHeight);
  const [ghostHeight, setGhostHeight] = useState(0);
  const ghost = prediction?.text ?? null;
  const editorFor = (height: number) =>
    composerEditorMetrics({
      lineHeight: metrics.text.lineHeight,
      contentHeight: height,
      inset: metrics.editorInset,
      minHeight: metrics.control,
      maxLines: metrics.maxLines,
      maxHeight: metrics.maxEditorHeight,
    });
  const editor = editorFor(contentHeight);
  // Scrolled text clips where a line rests unscrolled, so no part-line shows above or below.
  const editorClip = Math.floor(metrics.editorInset);
  // The native placeholder is one line; at the largest text sizes the full copy would truncate.
  const [placeholderWraps, setPlaceholderWraps] = useState(false);
  const approvalPlaceholder = controller.thread?.approvalPlaceholder ?? null;
  const choosesAbove = controller.thread?.choosesAbove ?? false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a question that rests the field also puts the native keyboard away
  useEffect(() => {
    if (choosesAbove) void editorRef.current?.blur();
  }, [choosesAbove, editorRef]);
  const botChat = useBotChat();
  const botName = pill && controller.thread !== null ? botChat?.name.trim() || null : null;
  const shortPlaceholder = pill
    ? botName !== null
      ? gt`Ask ${{ name: botName }}`
      : gt({ context: "composer placeholder in a bot's chat at the largest text sizes" })`Ask`
    : gt({ context: "composer placeholder at the largest text sizes" })`Ask Matter`;
  const fullPlaceholder = pill
    ? botName !== null
      ? stage
        ? gt`Ask ${{ name: botName }}`
        : gt({ context: "composer placeholder in a bot's chat" })`Message ${{ name: botName }}`
      : shortPlaceholder
    : gt({ context: "composer" })`Ask Matter anything`;
  const placeholder =
    approvalPlaceholder ??
    (choosesAbove
      ? gt`Choose an option above`
      : props.replying
        ? gt`Reply`
        : props.voice
          ? gt({ context: "composer placeholder while Voice Mode runs in the chat" })`Type`
          : placeholderWraps || (pill && botName === null)
            ? shortPlaceholder
            : fullPlaceholder);
  const field = useFieldHeight(editor.height - editorClip * 2);
  const measuresPlaceholder =
    approvalPlaceholder === null &&
    !choosesAbove &&
    ghost === null &&
    controller.draft.text.length === 0 &&
    (!pill || botName !== null);
  const { box, lead = 0, trail = 0 } = props;
  const fieldPaddingLeft = pill ? 0 : (props.oneRow?.lead ?? metrics.textInset);
  const fieldPaddingRight = pill ? 4 : (props.oneRow?.trail ?? metrics.textInset);
  const { textInset } = metrics;
  const insets = useAnimatedStyle(() => {
    if (box === undefined) return { paddingTop: 0, paddingLeft: 0, paddingRight: 4 };
    const one = box.up.get() * box.fits.get();
    return {
      paddingTop: CARD_PAD * (1 - one),
      paddingLeft: interpolate(one, [0, 1], [textInset, lead]),
      paddingRight: interpolate(one, [0, 1], [textInset, trail]),
    };
  });
  return (
    <Animated.View
      style={[
        pill ? styles.pillField : null,
        insets,
        {
          minHeight:
            ghost === null
              ? undefined
              : (pill ? 0 : CARD_PAD) + Math.max(editor.height, ghostHeight),
        },
      ]}
    >
      <Animated.View
        onLayout={(event) =>
          props.onExtra(
            event.nativeEvent.layout.height -
              (editorFor(metrics.text.lineHeight).height - editorClip * 2),
          )
        }
        style={[styles.editorClip, { marginVertical: editorClip }, field.style]}
      >
        <ComposerEditor
          ref={editorRef}
          hidden={hidden}
          autoFocus={props.autoFocus}
          draftKey={controller.draftKey}
          {...(controller.environmentId === null
            ? {}
            : { environmentId: controller.environmentId })}
          {...(controller.openMention ? { onOpenMention: controller.openMention } : {})}
          {...(controller.attachments.openDocument
            ? { onOpenAttachment: controller.attachments.openDocument }
            : {})}
          multiline
          value={choosesAbove ? "" : controller.draft.text}
          editable={!choosesAbove}
          readOnly={!controller.editable}
          skills={controller.composerMenu.skills}
          selection={choosesAbove ? FIELD_START : controller.composerMenu.selection}
          onChangeText={(text) => {
            if (controller.editable) controller.onEditorChangeText(text);
          }}
          onSelectionChange={(selection) => {
            if (!choosesAbove) controller.composerMenu.onSelectionChange(selection);
          }}
          onPasteImages={controller.pasteImages}
          onPasteImagesPending={controller.addPendingImages}
          onPasteText={controller.pasteText}
          placeholder={ghost === null ? placeholder : ""}
          onSubmit={controller.submitFromKeyboard}
          submitTitle={controller.followUpLabels.submit}
          alternateSubmitTitle={controller.followUpLabels.alternate}
          scrollEnabled={editor.scrollEnabled}
          contentInsetVertical={metrics.editorInset}
          maxLines={metrics.maxLines}
          caretColor={(pill && stage?.neutral.caret) || (dark ? "#FFFFFF" : "#000000")}
          placeholderColor={
            stagePlaceholder ?? (dark ? COMPOSER_QUIET_INK.dark : COMPOSER_QUIET_INK.light)
          }
          onContentSizeChange={({ width, height }) => {
            props.onWords?.({ width, height });
            field.drive(editorFor(height).height - editorClip * 2);
            setContentHeight(height);
          }}
          style={[styles.editor, { height: editor.frameHeight, top: -editorClip }]}
          textStyle={{
            fontFamily,
            fontSize: metrics.text.fontSize,
            lineHeight: metrics.text.lineHeight,
            color: dark ? "#FFFFFF" : "#000000",
          }}
        />
      </Animated.View>
      {measuresPlaceholder ? (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.measure, { left: fieldPaddingLeft, right: fieldPaddingRight }]}
        >
          <MText
            allowFontScaling={false}
            style={metrics.text}
            onTextLayout={(event) => setPlaceholderWraps(event.nativeEvent.lines.length > 1)}
          >
            {fullPlaceholder}
          </MText>
        </View>
      ) : null}
      {ghost === null ? null : (
        <View
          pointerEvents="box-none"
          onLayout={(event) => setGhostHeight(Math.ceil(event.nativeEvent.layout.height))}
          style={[
            styles.ghost,
            {
              top: pill ? 0 : CARD_PAD,
              paddingVertical: metrics.editorInset,
              paddingLeft: fieldPaddingLeft,
              paddingRight: fieldPaddingRight,
            },
          ]}
        >
          <MText
            numberOfLines={3}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            allowFontScaling={false}
            style={[styles.ghostText, metrics.text, { color: quietInk }]}
          >
            {ghost}
          </MText>
          <View style={[styles.ghostChipLine, { height: metrics.text.lineHeight }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Use suggested prompt: ${{ prompt: ghost }}`}
              hitSlop={{ top: 11, bottom: 11, left: 8, right: 12 }}
              onPress={() => {
                selectionHaptic();
                prediction?.accept();
              }}
              style={({ pressed }) => [styles.ghostChip, { opacity: pressed ? 0.55 : 1 }]}
            >
              <MText
                variant="footnote"
                weight="600"
                maxFontSizeMultiplier={1.6}
                style={{ color: quietInk }}
              >
                {gt({ context: "button, fills the suggested message into the composer" })`Use`}
              </MText>
            </Pressable>
          </View>
        </View>
      )}
    </Animated.View>
  );
}

/**
 * Row 2: + on the leading edge; the mode and model as quiet chips while they fit; the mic and the
 * ink circle on the trailing edge. Dictation takes the row over until it ends. Over the tabletop
 * pad, whose own mic dictates, the row leaves its mic out.
 */
function ControlRow(props: {
  readonly controller: ComposerController;
  readonly metrics: ComposerMetrics;
  readonly padMic: boolean;
  readonly hidden: boolean;
  readonly box: OneRowBox;
  /** With the keyboard up the row keeps to what one row holds; the rest stays in the + menu. */
  readonly short: boolean;
  readonly rowWidth: number;
  readonly onRowWidth: (width: number) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const dark = useColorScheme() === "dark";
  const { controller, metrics, box, rowWidth } = props;
  const { voice, circle, chips } = controller;
  const rowMic = voice.showsMic && !props.padMic;
  const dictationShown = isDictationShown(controller);
  const keyboardUp = useComposerKeyboardButton(!props.hidden);
  const typing = keyboardUp && props.short;
  const voiceBeside = typing ? null : controller.voiceBesideStop;
  const { target } = metrics;
  const place = useAnimatedStyle(() => {
    const one = box.up.get() * box.fits.get();
    return {
      marginTop: interpolate(one, [0, 1], [-ROW_TUCK, -target]),
      paddingBottom: ROW_FOOT * (1 - one),
    };
  });
  // Gone before the field's words come down over them, and back once those have left.
  const restingInk = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - 4 * box.up.get()) }));
  const resting = {
    pointerEvents: typing ? "none" : "auto",
    accessibilityElementsHidden: typing,
  } as const;
  const rowTargets =
    2 +
    (rowMic ? 1 : 0) +
    (controller.voiceBesideStop ? 1 : 0) +
    (keyboardUp && !props.short ? 1 : 0);
  const freeWidth = rowWidth - metrics.edgeInset * 2 - metrics.target * rowTargets;
  const fitted = composerRowChips({
    freeWidth,
    textScale: metrics.textScale,
    hasModePill: chips.mode !== null,
    hasOrchestrateChip: chips.orchestrate !== null,
    hasModelChip: chips.model !== null,
    compactWidth: chips.compact ? COMPACT_CHIP_WIDTH : 0,
  });
  return (
    <Animated.View
      pointerEvents="box-none"
      onLayout={(event) => {
        lastRowWidth = event.nativeEvent.layout.width;
        props.onRowWidth(lastRowWidth);
      }}
      style={[
        styles.controlRow,
        { minHeight: metrics.target, paddingHorizontal: metrics.edgeInset },
        place,
      ]}
    >
      {dictationShown ? (
        <View style={styles.fill}>
          <ComposerDictation
            metrics={metrics}
            state={voice.controller.state}
            statusLabel={voice.presentation.statusLabel}
            elapsedSeconds={voice.controller.elapsedSeconds}
            audioLevels={voice.controller.audioLevels}
            canConfirm={voice.controller.state.phase === "recording"}
            onCancel={voice.controller.cancel}
            onConfirm={() => void voice.controller.stop()}
            canSend={voice.canSend}
            sendPending={voice.sendPending}
            sendLabel={voice.sendLabel}
            onSend={voice.send}
          />
        </View>
      ) : (
        <>
          <ComposerPlus
            metrics={metrics}
            actions={controller.plus.actions}
            disabled={controller.plus.disabled}
            onPick={(id) => {
              selectionHaptic();
              controller.plus.onPick(id);
            }}
          />
          <View style={styles.chips} pointerEvents="box-none">
            {chips.mode !== null && fitted.modePill ? (
              <ComposerQuietChip
                metrics={metrics}
                label={messages(COMPOSER_MODE_COPY[chips.mode.mode].label)}
                accessibilityLabel={gt`Mode: ${{ mode: messages(COMPOSER_MODE_COPY[chips.mode.mode].label) }}`}
                accessibilityHint={gt`Changes how the agent works on your next message`}
                symbol={COMPOSER_MODE_COPY[chips.mode.mode].symbol}
                ink={dark ? MODE_INK.dark : MODE_INK.light}
                actions={chips.mode.actions}
                disabled={!chips.mode.canChange}
                onPick={(id) => {
                  selectionHaptic();
                  chips.mode?.onPick(id);
                }}
              />
            ) : null}
            {chips.orchestrate !== null && fitted.orchestrateChip ? (
              <OrchestrateChip
                metrics={metrics}
                ink={dark ? MODE_INK.dark : MODE_INK.light}
                besidePlus={!(chips.mode !== null && fitted.modePill)}
                disabled={!chips.orchestrate.canChange}
                onTurnOff={() => {
                  selectionHaptic();
                  chips.orchestrate?.turnOff();
                }}
              />
            ) : null}
            {chips.model !== null && fitted.modelChip ? (
              <Animated.View {...resting} style={[styles.chipSlot, restingInk]}>
                <ComposerQuietChip
                  metrics={metrics}
                  label={chips.model.label}
                  detail={chips.model.effort}
                  accessibilityLabel={gt`Model: ${{ model: chips.model.fullLabel }}`}
                  indicator={false}
                  besidePlus={
                    !(chips.mode !== null && fitted.modePill) &&
                    !(chips.orchestrate !== null && fitted.orchestrateChip)
                  }
                  actions={chips.model.actions}
                  disabled={!chips.model.canChange}
                  onPick={(id) => {
                    selectionHaptic();
                    chips.model?.onPick(id);
                  }}
                />
              </Animated.View>
            ) : null}
            {chips.compact !== null && fitted.compactChip ? (
              <Animated.View {...resting} style={restingInk}>
                <ComposerCompactChip
                  metrics={metrics}
                  tokens={chips.compact.tokens}
                  compacts={chips.compact.compacts}
                  disabled={controller.locked}
                  onToggle={() => {
                    selectionHaptic();
                    chips.compact?.toggle();
                  }}
                />
              </Animated.View>
            ) : null}
          </View>
          <View style={styles.controlTrailing}>
            {keyboardUp ? <ComposerHideKeyboard metrics={metrics} /> : null}
            {rowMic ? (
              <ComposerMic
                metrics={metrics}
                disabled={!controller.source.canOperate || controller.locked || voice.micBusy}
                rawAudio={voice.rawAudio}
                openSettings={
                  voice.controller.state.phase === "error" &&
                  voice.controller.state.errorAction === "settings"
                }
                onPress={() => void voice.start()}
              />
            ) : null}
            {voiceBeside ? (
              <ComposerVoiceBesideStop
                metrics={metrics}
                accessibilityLabel={voiceBeside.label}
                accessibilityHint={voiceBeside.hint}
                disabled={voiceBeside.disabled || controller.locked}
                onPress={() => {
                  selectionHaptic();
                  voiceBeside.onPress();
                }}
              />
            ) : null}
            <ComposerCircle
              kind={circle.kind}
              metrics={metrics}
              accessibilityLabel={circle.label}
              {...(circle.hint ? { accessibilityHint: circle.hint } : {})}
              disabled={circle.disabled}
              busy={circle.busy}
              onPress={circle.onPress}
              {...(circle.menu ? { menu: circle.menu } : {})}
            />
          </View>
        </>
      )}
    </Animated.View>
  );
}

/**
 * The field's visible height, which follows its lines on a quick critically damped spring, so a
 * new line lifts the card instead of snapping it. The editor is pinned to the top of this clip, so
 * the lines already written ride up with the card's top edge and the new line is uncovered below
 * them; pinned to the bottom, the first line would vanish and slide back in on every wrap.
 */
function useFieldHeight(target: number) {
  const reduced = useReducedMotion();
  const height = useSharedValue(target);
  const driven = useRef(target);
  // The content-size event drives the spring itself, a render and an effect sooner than state
  // would; re-aiming a running spring at the same target would restart its duration.
  const drive = (next: number) => {
    if (next === driven.current) return;
    driven.current = next;
    height.set(reduced ? next : withSpring(next, MATTER_QUICK_SPRING));
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows target changes the content-size event didn't drive (text size, window height)
  useEffect(() => drive(target));
  return { style: useAnimatedStyle(() => ({ height: height.get() })), drive };
}

function ReadOnlyCard(props: { readonly metrics: ComposerMetrics }) {
  const gt = useGT();
  const quietInk = useComposerQuietInk();
  return (
    <ComposerSurface radius={READ_ONLY_RADIUS}>
      <View
        accessible
        style={[styles.readOnly, { minHeight: props.metrics.target + CARD_PAD * 2 }]}
      >
        <MSymbol name="lock" size={props.metrics.smallGlyph + 2} tintColor={quietInk} />
        <MText variant="subheadline" style={[styles.readOnlyText, { color: quietInk }]}>
          {gt`You can read this chat but not reply.`}
        </MText>
      </View>
    </ComposerSurface>
  );
}

function Previews(props: { readonly controller: ComposerController }) {
  const { previews, addSecret } = props.controller;
  return (
    <>
      <VideoPreviewModal source={previews.video} onRequestClose={previews.close} />
      <FilePreviewModal source={previews.file} onRequestClose={previews.close} />
      {addSecret ? (
        <ComposerAddSecretSheet
          environmentId={addSecret.environmentId}
          threadId={addSecret.threadId}
          takenNames={addSecret.takenNames}
          onAdded={addSecret.onAdded}
          onClose={addSecret.onClose}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  hidden: { display: "none" },
  bareStop: { flexDirection: "row", justifyContent: "flex-end", alignItems: "flex-end" },
  suggestions: { position: "absolute", bottom: "100%", paddingBottom: 8 },
  grow: { flexGrow: 1 },
  editorClip: { overflow: "hidden" },
  editor: { position: "absolute", left: 0, right: 0 },
  measure: { position: "absolute", top: 0, opacity: 0 },
  ghost: {
    position: "absolute",
    top: CARD_PAD,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  ghostText: { flex: 1, minWidth: 0 },
  ghostChipLine: { justifyContent: "center" },
  ghostChip: {
    height: 22,
    paddingHorizontal: 9,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(120, 120, 128, 0.16)",
  },
  controlRow: { flexDirection: "row", alignItems: "center" },
  pillModeRow: { flexDirection: "row", alignItems: "center", paddingTop: 2, marginBottom: -8 },
  pillRow: { flexDirection: "row", alignItems: "flex-end" },
  pillField: { flex: 1, minWidth: 0 },
  pillTrailing: { flexDirection: "row", alignItems: "center" },
  controlTrailing: { flexDirection: "row", alignItems: "center" },
  chips: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center" },
  chipSlot: { flexShrink: 1, minWidth: 0 },
  fill: { flex: 1, minWidth: 0 },
  readOnly: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  readOnlyText: { flex: 1, minWidth: 0 },
});
