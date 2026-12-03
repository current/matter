import { useAtomValue } from "@effect/atom-react";
import {
  extractReplyExcerpt,
  resolveReplyRole,
} from "@t3tools/client-runtime/matter/message-reply";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type { MessageId, TurnItemId } from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { renderCodexInlineDirectivesAsMarkdown } from "@t3tools/shared/codexMarkdownDirectives";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { hasThreadLinks, threadLinkRefs } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { useGT, useMessages, plural, part, n } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Share, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  useAnimatedStyle,
  withSpring,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { splitMarkdownDetails } from "../../../../lib/markdownDetails";
import { SelectableMarkdownText } from "../../../../native/SelectableMarkdownText";
import { withChipIcon } from "../../../../native/useEnrichedLinkVariants";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { useLiveThreadLinkLabels, useThreadChipIcons } from "../../../../state/entities";
import { useModelMentions } from "../../../../state/model-mentions";
import { useLinkedEnvironments } from "../../../../state/peerLinks";
import { environmentThreadDetails } from "../../../../state/threads";
import { MatterReplyHighlight } from "../../replies/MatterReplyHighlight.matter";
import {
  jumpToMatterReplyTarget,
  matterLeadingReply,
  matterReplyBubbleText,
  replyToMatterMessage,
} from "../../replies/matterReplies";
import { useMatterTextScale } from "../../kit/useMatterTextScale";
import { MatterStreamingMessageScope } from "../../streaming/MatterStreamingMessageScope.matter";
import { MATTER_CHAT_CARDS } from "./cards";
import { WORK_STEP_GLYPHS } from "./cards/WorkStepRow";
import { ChatAttachments } from "./ChatAttachments";
import { ChatEnterRow, ChatFadeRow, ChatFoldBody } from "./ChatMotionHeight";
import { BUBBLE_COLOR, BUBBLE_HEX } from "./chatColors";
import {
  ChatMessageMenu,
  chatMessageAccessibility,
  chatMessageActionsElement,
  type ChatMessageMenuItem,
} from "./ChatMessageMenu";
import {
  PREVIEW_SOURCE_CHARS,
  chatPreviewRuns,
  chatPreviewSource,
  type ChatPreviewRun,
} from "./chatReplyExcerpt";
import { textExceedsHeight } from "./chatTextMetrics";
import { useChatTranscript } from "./ChatTranscriptContext";
import {
  MATTER_ASSISTANT_FADE,
  MATTER_REDUCED_FADE_MS,
  MATTER_SPRING,
  useMatterMotion,
} from "./chatMotion";
import type {
  ChatAssistantItem,
  ChatPendingMessage,
  ChatRow,
  ChatTurnEntry,
  ChatUserItem,
  ChatWorkGroup,
} from "./chatTranscriptRows";
import { chatWorkLabel } from "./chatWorkLabel";
import { selectionHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace } from "../ui/tokens";

const BUBBLE_MAX_FRACTION = 0.8;
const BUBBLE_FOLD_LINES = 14;
const BUBBLE_FOLD_CHARS = 900;

const NO_TEXT_ATOM = Atom.make<string | null>(null);

/** One transcript row. Only a streaming reply re-renders per token; every other row is stable. */
export function ChatRowView(props: { readonly row: ChatRow }) {
  const { row } = props;
  const { margin, columnWidth, arrived, environmentId, threadId } = useChatTranscript();
  const grows = useEntersOnce(
    `${environmentId}:${threadId}:${row.key}`,
    row.kind === "pending" || arrived.has(row.key),
  );
  const frame = { paddingHorizontal: margin };
  const column = { width: columnWidth, alignSelf: "center" as const };
  switch (row.kind) {
    // A sent message keeps its full height from its first frame, so the list knows at once where
    // its end is and glides there in one move while the bubble itself rises in.
    case "user":
      return (
        <View style={[frame, styles.userFrame]}>
          <View style={column}>
            <ChatUserRow
              messageId={row.item.messageId}
              itemId={row.item.id}
              text={row.item.text}
              context={row.item.context}
              attachments={row.item.attachments}
              scheduledTaskId={row.item.scheduledTaskId}
              startedAtMs={DateTime.toEpochMillis(row.item.startedAt ?? row.item.updatedAt)}
              grows={grows}
              pending={null}
            />
          </View>
        </View>
      );
    case "pending":
      return (
        <View style={[frame, styles.userFrame]}>
          <View style={column}>
            <ChatUserRow
              messageId={row.message.messageId as MessageId}
              itemId={null}
              text={row.message.text}
              context={row.message.context}
              attachments={[]}
              scheduledTaskId={undefined}
              startedAtMs={row.message.createdAtMs}
              grows={grows}
              pending={row.message}
            />
          </View>
        </View>
      );
    case "assistant":
      return (
        // The reply fades in on its own (ChatAssistantRow).
        <View style={[frame, styles.assistantFrame]}>
          <View style={column}>
            <ChatAssistantRow item={row.item} final={row.final} grows={grows} />
          </View>
        </View>
      );
    case "card":
      return (
        // A card rises in when it is new; as it resolves it springs to its new height.
        <ChatEnterRow enter={grows}>
          <View style={[frame, styles.cardFrame]}>
            <View style={column}>
              <ChatCard entry={row.entry} />
            </View>
          </View>
        </ChatEnterRow>
      );
    case "work-group":
      return (
        <ChatEnterRow enter={grows}>
          <View style={frame}>
            <View style={column}>
              <ChatWorkGroupHeader group={row.group} />
            </View>
          </View>
        </ChatEnterRow>
      );
    case "work":
      return <ChatWorkStep row={row} frame={frame} column={column} />;
  }
}

/** How long after its group opens a step still grows in, rather than drawing at rest. */
const STEP_APPEAR_MS = 700;

/** A step of an open group: it grows in as the group opens or as it starts, and folds with it. */
function ChatWorkStep(props: {
  readonly row: Extract<ChatRow, { kind: "work" }>;
  readonly frame: { readonly paddingHorizontal: number };
  readonly column: { readonly width: number; readonly alignSelf: "center" };
}) {
  const transcript = useChatTranscript();
  const { row } = props;
  const openedAt = transcript.workOpenedAtMs.get(row.groupKey);
  // oxlint-disable-next-line react/purity -- read once, as the step mounts.
  const opening = openedAt !== undefined && Date.now() - openedAt < STEP_APPEAR_MS;
  const appear = useEntersOnce(
    // Each opening of its group is a new entrance; scrolling back to an open group is not.
    `${transcript.environmentId}:${transcript.threadId}:${row.key}:${openedAt ?? 0}`,
    opening || transcript.arrived.has(row.key),
  );
  return (
    <ChatFadeRow open={!row.closing} enter={appear}>
      <View style={[props.frame, row.last ? styles.workLast : null]}>
        <View style={props.column}>
          <ChatWorkRow entry={row.entry} />
        </View>
      </View>
    </ChatFadeRow>
  );
}

/**
 * A sent message rises into place from where the composer was and settles; under Reduce Motion
 * it fades. It animates only when it is new, never when scrolled back into view.
 */
function userEntering(reduced: boolean) {
  if (reduced) return FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
  const rise: EntryExitAnimationFunction = () => {
    "worklet";
    return {
      initialValues: { opacity: 0, transform: [{ translateY: 18 }, { scale: 0.98 }] },
      animations: {
        opacity: withTiming(1, { duration: 160, reduceMotion: ReduceMotion.Never }),
        transform: [
          { translateY: withSpring(0, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never }) },
          { scale: withSpring(1, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never }) },
        ],
      },
    };
  };
  return rise;
}

function assistantEntering(reduced: boolean) {
  return reduced
    ? FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never)
    : FadeIn.duration(MATTER_ASSISTANT_FADE.duration)
        .easing(MATTER_ASSISTANT_FADE.easing)
        .reduceMotion(ReduceMotion.Never);
}

function plainMessageText(text: string): string {
  return composerFileLinksToPlainText(
    replaceComposerContextReferences(text, (reference) => reference.label),
  );
}

/**
 * The reader's own message, or one the outbox still holds. Both draw here so the row stays
 * mounted when the server takes the message, and its entrance never replays.
 */
function ChatUserRow(props: {
  readonly messageId: MessageId;
  readonly itemId: TurnItemId | null;
  readonly text: string;
  readonly context: ChatUserItem["context"];
  readonly attachments: ChatUserItem["attachments"];
  readonly scheduledTaskId: ChatUserItem["scheduledTaskId"];
  readonly startedAtMs: number;
  /** It came in while the chat showed, so it enters rather than drawing at rest. */
  readonly grows: boolean;
  readonly pending: ChatPendingMessage | null;
}) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const { reduced } = useMatterMotion();
  const [enters] = useState(() => {
    if (ENTERED_MESSAGES.has(props.messageId)) return false;
    const fresh = props.pending !== null || props.grows;
    if (fresh) rememberEntered(props.messageId);
    return fresh;
  });
  const [expanded, setExpanded] = useState(false);
  const presentation = resolveUserMessagePresentation({
    role: "user",
    text: props.text,
    context: props.context,
    scheduledTaskId: props.scheduledTaskId,
  });
  const sender =
    presentation.attribution === "guest"
      ? (presentation.guestName ?? gt`Guest`)
      : presentation.attribution === "automation"
        ? gt({ context: "label above a chat message a scheduled task sent" })`Automation`
        : presentation.attribution === "agent"
          ? gt({ context: "label above a chat message another agent sent" })`Agent`
          : presentation.attribution === "t3code"
            ? gt`Sent by T3 Code`
            : null;
  const bubbleText = plainMessageText(
    matterReplyBubbleText(presentation.text, props.context),
  ).trim();
  const bubbleWidth = Math.round(transcript.columnWidth * BUBBLE_MAX_FRACTION);
  const long =
    bubbleText.length > BUBBLE_FOLD_CHARS || bubbleText.split("\n").length > BUBBLE_FOLD_LINES;
  const folded = long && !expanded;
  const canReply = transcript.canReply && props.pending === null;
  const { itemId } = props;
  const menu = useMessageMenu(
    () => bubbleText,
    false,
    canReply && itemId !== null
      ? {
          disabled: false,
          onPress: () =>
            replyToMatterMessage({
              role: "user",
              environmentId: transcript.environmentId,
              threadId: transcript.threadId,
              messageId: props.messageId,
              itemId,
              text: bubbleText,
            }),
        }
      : null,
  );
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const scale = Math.max(fontScale, 1);
  // Chosen from the whole text, not a layout pass, so the menu's SwiftUI view never switches type.
  const tall = textExceedsHeight(bubbleText, {
    width: bubbleWidth - BUBBLE_INSET_X * 2,
    fontSize: transcript.markdownStyle.fontSize * scale,
    lineHeight: transcript.markdownStyle.lineHeight * scale,
    limit: windowHeight * TALL_FRACTION,
  });
  // The lifted bubble takes the width the bubble has at rest.
  const [shownWidth, setShownWidth] = useState(bubbleWidth);
  const caption =
    props.pending === null || props.pending.acknowledged
      ? null
      : props.pending.queued
        ? gt({ context: "a sent chat message waiting for the running turn to end" })`Queued`
        : gt`Sending…`;
  const pendingAttachments = props.pending?.attachmentCount ?? 0;

  return (
    <Animated.View style={styles.userRow} {...(enters ? { entering: userEntering(reduced) } : {})}>
      <MatterReplyHighlight messageId={props.messageId} />
      {props.attachments.length > 0 ? (
        <ChatAttachments
          environmentId={transcript.environmentId}
          attachments={props.attachments}
          width={Math.min(bubbleWidth, 300)}
          align="trailing"
          onPreview={transcript.onPreview}
          reply={bubbleText.length > 0 ? (menu.find((item) => item.id === "reply") ?? null) : null}
        />
      ) : null}
      {sender !== null ? (
        <MText
          accessibilityElementsHidden
          variant="footnote"
          color="secondaryLabel"
          numberOfLines={1}
          style={styles.caption}
        >
          {sender}
        </MText>
      ) : null}
      <ChatReplyHeader text={props.text} context={props.context} maxWidth={bubbleWidth} />
      {bubbleText.length > 0 ? (
        <ChatMessageMenu
          items={menu}
          preview={
            tall
              ? {
                  runs: [{ kind: "text", text: bubbleText.slice(0, PREVIEW_SOURCE_CHARS) }],
                  width: Math.min(shownWidth, bubbleWidth),
                  fontSize: transcript.markdownStyle.fontSize,
                  fontFamily: transcript.markdownStyle.fontFamily,
                  bubble: BUBBLE_HEX,
                }
              : null
          }
          style={{ maxWidth: bubbleWidth }}
        >
          <View
            onLayout={(event) => setShownWidth(Math.ceil(event.nativeEvent.layout.width))}
            {...chatMessageAccessibility(
              gt`${{ sender: sender ?? gt({ context: "who sent a chat message, read by VoiceOver" })`You` }}: ${{ message: bubbleText }}`,
              long
                ? [
                    ...menu,
                    {
                      id: "fold",
                      title: folded ? gt`Show more` : gt`Show less`,
                      onPress: () => setExpanded((open) => !open),
                    },
                  ]
                : menu,
            )}
            style={[styles.bubble, { maxWidth: bubbleWidth }]}
          >
            <Text
              // Fabric re-measures scaled text only when a prop changes, so a live text size
              // change would leave the bubble at its old size.
              key={fontScale}
              style={[
                styles.bubbleText,
                {
                  fontSize: transcript.markdownStyle.fontSize,
                  lineHeight: transcript.markdownStyle.lineHeight,
                  fontFamily: transcript.markdownStyle.fontFamily,
                },
              ]}
              {...(folded ? { numberOfLines: BUBBLE_FOLD_LINES - 2 } : {})}
            >
              {bubbleText}
            </Text>
            {long ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={{ top: 12, bottom: 12, left: 16, right: 16 }}
                onPress={() => {
                  selectionHaptic();
                  setExpanded((open) => !open);
                }}
                style={styles.foldButton}
              >
                <MText variant="subheadline" weight="600" color="blue">
                  {folded ? gt`Show more` : gt`Show less`}
                </MText>
              </Pressable>
            ) : null}
          </View>
        </ChatMessageMenu>
      ) : null}
      <ChatPendingCaption
        sinceMs={props.startedAtMs}
        text={
          caption !== null && pendingAttachments > 0
            ? gt`${{ status: caption }} · ${plural(
                { count: pendingAttachments },
                { one: part`${n} attachment`, other: part`${n} attachments` },
              )}`
            : caption
        }
      />
    </Animated.View>
  );
}

/** Rows that already played their entrance, so one scrolled away and back draws at rest. */
const ENTERED_ROWS = new Set<string>();

/** Whether a row mounting now plays its entrance: once per row, the first time it wants to. */
function useEntersOnce(key: string, wants: boolean): boolean {
  const [enters] = useState(() => {
    if (!wants || ENTERED_ROWS.has(key)) return false;
    if (ENTERED_ROWS.size > 2000) ENTERED_ROWS.clear();
    ENTERED_ROWS.add(key);
    return true;
  });
  return enters;
}

/** Messages whose row already played its entrance, so a remounted row shows them still. */
const ENTERED_MESSAGES = new Set<string>();

function rememberEntered(messageId: string) {
  if (ENTERED_MESSAGES.size > 500) ENTERED_MESSAGES.clear();
  ENTERED_MESSAGES.add(messageId);
}

/** A send that lands sooner than this never shows "Sending…", so the row doesn't grow and fold. */
const CAPTION_DELAY_MS = 700;
const CAPTION_IN = FadeIn.duration(200).reduceMotion(ReduceMotion.Never);
const CAPTION_OUT = FadeOut.duration(160).reduceMotion(ReduceMotion.Never);

/**
 * "Sending…" or "Queued" under a sent bubble, shown only when sending takes a while. It fades in
 * and out; the list glides the rows below it.
 */
function ChatPendingCaption(props: { readonly text: string | null; readonly sinceMs: number }) {
  const [due, setDue] = useState(() => Date.now() - props.sinceMs >= CAPTION_DELAY_MS);
  const waiting = !due && props.text !== null;
  const { sinceMs } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the caption appears only once sending has taken a while
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setDue(true), CAPTION_DELAY_MS - (Date.now() - sinceMs));
    return () => clearTimeout(timer);
  }, [waiting, sinceMs]);
  const text = due ? props.text : null;
  if (text === null) return null;
  return (
    <Animated.View key={text} entering={CAPTION_IN} exiting={CAPTION_OUT} style={styles.captionRow}>
      <MText variant="footnote" color="secondaryLabel" style={styles.caption}>
        {text}
      </MText>
    </Animated.View>
  );
}

/** An assistant reply. While it streams, only this row reads the live text. */
function ChatAssistantRow(props: {
  readonly item: ChatAssistantItem;
  readonly final: boolean;
  readonly grows: boolean;
}) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const { reduced } = useMatterMotion();
  const { item } = props;
  const [enters] = useState(props.grows);
  const liveText = useAtomValue(
    item.streaming
      ? environmentThreadDetails.assistantMessageTextAtom(
          { environmentId: transcript.environmentId, threadId: transcript.threadId },
          item.id,
        )
      : NO_TEXT_ATOM,
  );
  const text = liveText ?? item.text;
  const { environmentId, threadId } = transcript;
  // Actions read the text as they run, so a token never changes the menu's native props.
  const read = () =>
    (item.streaming
      ? appAtomRegistry.get(
          environmentThreadDetails.assistantMessageTextAtom({ environmentId, threadId }, item.id),
        )
      : null) ?? item.text;
  const menu = useMessageMenu(
    read,
    true,
    transcript.canReply
      ? {
          // Listed while it streams, so the open menu keeps its shape when the reply ends.
          disabled: item.streaming,
          onPress: () =>
            replyToMatterMessage({
              role: "assistant",
              environmentId,
              threadId,
              messageId: item.messageId,
              itemId: item.id,
              text: read(),
            }),
        }
      : null,
  );
  const hasText = text.trim().length > 0;
  const source = chatPreviewSource(text, item.streaming);
  const parsed = chatPreviewRuns(source);
  // A reply that is only an image or a rule has no text to lift; its source stands in.
  const runs: ChatPreviewRun[] =
    parsed.length > 0 || !hasText
      ? parsed
      : [{ kind: "quote", text: source.includes("![") ? gt`Image` : source.trim() }];
  return (
    <Animated.View {...(enters ? { entering: assistantEntering(reduced) } : {})}>
      <MatterReplyHighlight messageId={item.messageId} />
      {hasText ? (
        // With no bubble to lift, a reply's text lifts on the platter. It offers Reply once finished.
        <ChatMessageMenu
          items={menu}
          preview={{
            runs,
            width: transcript.columnWidth,
            fontSize: transcript.markdownStyle.fontSize,
            fontFamily: transcript.markdownStyle.fontFamily,
          }}
          style={{ width: transcript.columnWidth }}
        >
          <View style={{ width: transcript.columnWidth }}>
            <MatterStreamingMessageScope
              streaming={item.streaming}
              imageWidth={transcript.columnWidth}
            >
              <ChatAssistantMarkdown markdown={text} />
            </MatterStreamingMessageScope>
          </View>
        </ChatMessageMenu>
      ) : null}
      {(item.attachments?.length ?? 0) > 0 ? (
        <View style={styles.assistantAttachments}>
          <ChatAttachments
            environmentId={transcript.environmentId}
            attachments={item.attachments ?? []}
            width={Math.min(transcript.columnWidth, 360)}
            align="leading"
            onPreview={transcript.onPreview}
            reply={hasText ? (menu.find((entry) => entry.id === "reply") ?? null) : null}
          />
        </View>
      ) : null}
      {hasText ? (
        <View
          {...chatMessageActionsElement(
            gt({
              context: "a VoiceOver button after an agent's chat message that lists its actions",
            })`Actions for this message`,
            gt`Cancel`,
            menu,
          )}
          pointerEvents="none"
          style={styles.voiceOverActions}
        />
      ) : null}
    </Animated.View>
  );
}

/** Reply, Copy, Select Text and Share: what touch and hold offers on a message. */
function useMessageMenu(
  read: () => string,
  markdown: boolean,
  reply: { readonly onPress: () => void; readonly disabled: boolean } | null,
): ChatMessageMenuItem[] {
  const gt = useGT();
  const { onSelectText } = useChatTranscript();
  const items: ChatMessageMenuItem[] = [
    {
      id: "copy",
      title: gt`Copy`,
      symbol: "doc.on.doc",
      onPress: () => copyTextWithHaptic(read()),
    },
    {
      id: "select",
      title: gt`Select Text`,
      symbol: "text.cursor",
      onPress: () => onSelectText({ text: read(), markdown }),
    },
    {
      id: "share",
      title: gt`Share`,
      symbol: "square.and.arrow.up",
      onPress: () =>
        void Share.share({ message: read() }).catch((cause: unknown) =>
          console.error("Failed to share message.", cause),
        ),
    },
  ];
  return reply === null
    ? items
    : [
        {
          id: "reply",
          title: gt`Reply`,
          symbol: "arrowshape.turn.up.left",
          onPress: reply.onPress,
          ...(reply.disabled ? { disabled: true } : {}),
        },
        ...items,
      ];
}

/** Past this share of the window a message no longer lifts whole; its opening lines lift instead. */
const TALL_FRACTION = 0.5;

/** A bubble's padding beside its text. */
const BUBBLE_INSET_X = 14;

export function ChatAssistantMarkdown(props: { readonly markdown: string }) {
  const transcript = useChatTranscript();
  const m = useMessages();
  const { environmentId } = transcript;
  const markdown = useLiveThreadLinkLabels(
    props.markdown,
    environmentId,
    useLinkedEnvironments(
      hasThreadLinks(props.markdown) ? environmentId : null,
      hasThreadLinks(props.markdown)
        ? threadLinkRefs(props.markdown, environmentId).map((ref) => ref.environmentId)
        : [],
    ),
  );
  const models = useModelMentions(environmentId, markdown);
  const chipIcons = useThreadChipIcons(environmentId, markdown);
  const links = {
    ...transcript.links,
    linkCustomization: (href: string) =>
      withChipIcon(transcript.links.linkCustomization?.(href), chipIcons.get(href)),
  };
  return splitMarkdownDetails(markdown, m).map((block) =>
    block.kind === "details" ? (
      <ChatDetailsFold
        key={`details:${block.sourceOffset}`}
        summary={block.summary}
        initiallyOpen={block.open}
      >
        <SelectableMarkdownText
          markdown={renderCodexInlineDirectivesAsMarkdown(block.body)}
          textStyle={transcript.markdownStyle}
          models={models}
          {...links}
        />
      </ChatDetailsFold>
    ) : block.markdown.trim().length > 0 ? (
      <SelectableMarkdownText
        key={`markdown:${block.sourceOffset}`}
        markdown={renderCodexInlineDirectivesAsMarkdown(block.markdown)}
        textStyle={transcript.markdownStyle}
        models={models}
        {...links}
      />
    ) : null,
  );
}

/** A `<details>` block in a reply, folded the way the reply asked. */
function ChatDetailsFold(props: {
  readonly summary: string;
  readonly initiallyOpen: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(props.initiallyOpen);
  return (
    <View style={styles.details}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.summary}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          selectionHaptic();
          setOpen((value) => !value);
        }}
        style={({ pressed }) => [styles.detailsSummary, { opacity: pressed ? 0.6 : 1 }]}
      >
        <DisclosureChevron open={open} />
        <MText variant="subheadline" weight="500" style={styles.flexText}>
          {props.summary}
        </MText>
      </Pressable>
      <ChatFoldBody open={open}>{props.children}</ChatFoldBody>
    </View>
  );
}

function ChatCard(props: { readonly entry: ChatTurnEntry }) {
  const transcript = useChatTranscript();
  const Card = MATTER_CHAT_CARDS[props.entry.item.type];
  if (!Card) return null;
  return (
    <Card
      itemId={props.entry.item.id}
      environmentId={transcript.environmentId}
      threadId={transcript.threadId}
      entry={props.entry}
    />
  );
}

/** What a sent message replies to, over its bubble; a tap scrolls to the quoted message. */
function ChatReplyHeader(props: {
  readonly text: string;
  readonly context: ChatUserItem["context"];
  readonly maxWidth: number;
}) {
  const gt = useGT();
  const lines = useAccessibilityLines();
  const glyph = 11 * useMatterTextScale();
  const record = matterLeadingReply(props.text, props.context);
  if (record === null) return null;
  const author = record.subagents?.length
    ? record.subagents.map((subagent) => subagent.title).join(", ")
    : resolveReplyRole(record) === "user"
      ? gt({ context: "author of the message a sent reply quotes" })`You`
      : gt({ context: "author of the message a sent reply quotes" })`Assistant`;
  const excerpt = extractReplyExcerpt(record.citation.text) || record.label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`In reply to ${{ author }}: ${{ excerpt }}`}
      accessibilityHint={gt`Shows the quoted message`}
      hitSlop={{ top: 10, bottom: 6, left: 10, right: 10 }}
      onPress={() => {
        selectionHaptic();
        jumpToMatterReplyTarget(record);
      }}
      style={({ pressed }) => [
        styles.replyHeader,
        { maxWidth: props.maxWidth, opacity: pressed ? 0.55 : 1 },
      ]}
    >
      <MSymbol name="arrowshape.turn.up.left" size={glyph} color="secondaryLabel" />
      <MText
        variant="footnote"
        color="secondaryLabel"
        numberOfLines={lines}
        style={styles.flexText}
      >
        <MText variant="footnote" color="secondaryLabel" weight="600">
          {author}
        </MText>
        {"  "}
        {excerpt}
      </MText>
    </Pressable>
  );
}

/** "Worked for 2m 14s": a turn's thinking and tool calls, folded into one line. */
function ChatWorkGroupHeader(props: { readonly group: ChatWorkGroup }) {
  const gt = useGT();
  const m = useMessages();
  const transcript = useChatTranscript();
  const { group } = props;
  const label = group.live
    ? gt`Working`
    : gt`Worked for ${{ duration: formatDuration(Math.max(0, group.endedAtMs - group.startedAtMs), m) }}`;
  const steps = gt`${plural(
    { count: group.count },
    { one: part`${n} step`, other: part`${n} steps` },
  )}`;
  const lines = useAccessibilityLines();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${steps}`}
      accessibilityState={{ expanded: group.open }}
      onPress={() => {
        selectionHaptic();
        transcript.onToggleGroup(group.key, !group.open);
      }}
      style={({ pressed }) => [styles.groupHeader, { opacity: pressed ? 0.55 : 1 }]}
    >
      <MText
        variant="subheadline"
        color="secondaryLabel"
        numberOfLines={lines}
        style={styles.flexText}
      >
        {label} · {steps}
      </MText>
      <DisclosureChevron open={group.open} />
    </Pressable>
  );
}

/** A disclosure chevron that turns when its fold opens; it rests the rest of the time. */
function DisclosureChevron(props: { readonly open: boolean }) {
  const { reduced } = useMatterMotion();
  const size = 12 * useMatterTextScale();
  const { open } = props;
  const turn = useAnimatedStyle(() => ({
    transform: [
      {
        rotate: reduced
          ? open
            ? "90deg"
            : "0deg"
          : withSpring(open ? "90deg" : "0deg", {
              ...MATTER_SPRING,
              reduceMotion: ReduceMotion.Never,
            }),
      },
    ],
  }));
  return (
    <Animated.View style={[styles.chevron, { width: size, height: size }, turn]}>
      <MSymbol name="chevron.right" size={size} weight="semibold" color="tertiaryLabel" />
    </Animated.View>
  );
}

/** One line, until accessibility text sizes, where a one-line label would keep only a word or two. */
function useAccessibilityLines(): number {
  return useWindowDimensions().fontScale >= 1.6 ? 3 : 1;
}

/** One step inside an open group: package C's card for it, or its title on one line. */
function ChatWorkRow(props: { readonly entry: ChatTurnEntry }) {
  const transcript = useChatTranscript();
  const m = useMessages();
  const glyph = 13 * useMatterTextScale();
  const lines = useAccessibilityLines();
  const { item } = props.entry;
  const Card = MATTER_CHAT_CARDS[item.type];
  if (Card) {
    return (
      <Card
        itemId={item.id}
        environmentId={transcript.environmentId}
        threadId={transcript.threadId}
        entry={props.entry}
      />
    );
  }
  const running = item.status === "pending" || item.status === "running";
  const label = chatWorkLabel(item, transcript.workspaceRoot, m);
  return (
    <View style={styles.workRow} accessible accessibilityLabel={label}>
      <MSymbol
        name={WORK_STEP_GLYPHS[item.type] ?? "circle.dotted"}
        size={glyph}
        color={running ? "label" : "secondaryLabel"}
      />
      <MText
        variant="footnote"
        color={running ? "label" : "secondaryLabel"}
        numberOfLines={lines}
        style={styles.flexText}
      >
        {label}
      </MText>
    </View>
  );
}

const styles = StyleSheet.create({
  userFrame: { paddingTop: 14, paddingBottom: 6 },
  assistantFrame: { paddingTop: 6, paddingBottom: 10 },
  cardFrame: { paddingVertical: 6 },
  workLast: { paddingBottom: 6 },
  userRow: { alignItems: "flex-end", gap: 6, transformOrigin: "right bottom" },
  bubble: {
    backgroundColor: BUBBLE_COLOR,
    borderRadius: 20,
    borderCurve: "continuous",
    paddingHorizontal: BUBBLE_INSET_X,
    paddingVertical: 9,
  },
  bubbleText: { color: MatterColors.label },
  foldButton: { alignSelf: "flex-start", paddingTop: 6 },
  caption: { paddingRight: 4 },
  replyHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 24,
    paddingRight: 4,
  },
  captionRow: { alignItems: "flex-end" },
  assistantAttachments: { paddingTop: 8 },
  // Invisible: VoiceOver finds it after the reply's own text and links.
  voiceOverActions: { position: "absolute", left: 0, right: 0, bottom: 0, height: 1 },
  details: { paddingVertical: 4 },
  detailsSummary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: MatterSpace.hit,
  },
  flexText: { flexShrink: 1 },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: MatterSpace.hit,
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  chevron: { alignItems: "center", justifyContent: "center" },
  workRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 30 },
});
