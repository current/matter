import type {
  MatterPullRequestState,
  MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { msg, useGT, useLocale, useMessages } from "gt-react-native";
import {
  DynamicColorIOS,
  Platform,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type TextStyle,
} from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { createContext, use, type ReactNode } from "react";

import { chatPreviewDetail, chatStateWord, subagentCountText } from "../drawer/chatPreviewText";
import { useLiveStep } from "../drawer/useLiveStep";
import { useOrchestrateLabel } from "../orchestrate/OrchestrateMark";
import { MatterStatusText } from "../ui/MatterStatusText";
import type { MatterGlyphName } from "../ui/matterGlyphs";
import { MGlyph } from "../ui/MGlyph";
import type { MatterState } from "../ui/MStateMark";
import { MText, type MatterTextVariant } from "../ui/MText";
import { MatterColors, useMatterGlyphScale, type MatterColorName } from "../ui/tokens";
import { useChatRowTimeLabel } from "./chatRowTime";
import type { ChatsListEntry } from "./chatsTimeline";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

/**
 * Whether the list's rows can be seen, so a working row's step is worth reading. A context, so a
 * page covered by a chat redraws only the rows that work.
 */
export const RowsShowContext = createContext(true);

/** The rows of a page: they show while it is in front. */
export function PageRows(props: { readonly children: ReactNode }) {
  return <RowsShowContext value={useIsFocused()}>{props.children}</RowsShowContext>;
}

const PULL_REQUEST: Record<MatterPullRequestState, MatterGlyphName> = {
  open: "pullRequests",
  draft: "pullRequests",
  merged: "pullRequestMerged",
  closed: "pullRequestClosed",
};

/** The Mac's pull request inks (timeline-sidebar.css). */
const PULL_REQUEST_INK: Record<MatterPullRequestState, ColorValue> =
  Platform.OS === "ios"
    ? {
        open: DynamicColorIOS({ light: "#047857", dark: "#4EC27A" }),
        draft: MatterColors.secondaryLabel,
        merged: DynamicColorIOS({ light: "#6D48D6", dark: "#A58BFA" }),
        closed: DynamicColorIOS({ light: "#C42536", dark: "#F2727F" }),
      }
    : {
        open: MatterColors.runningInk,
        draft: MatterColors.secondaryLabel,
        merged: MatterColors.secondaryLabel,
        closed: MatterColors.errorInk,
      };

/** A state word's ink. */
export const STATE_INK: Record<MatterState, MatterColorName> = {
  needs: "needsInk",
  failed: "errorInk",
  running: "runningInk",
  background: "secondaryLabel",
  quiet: "secondaryLabel",
  unread: "label",
};

/** The mark a chat's row wears; null at rest. */
export function chatMark(entry: Pick<ChatEntry, "item" | "state" | "preview">): MatterState | null {
  if (entry.preview.kind === "quiet") return "quiet";
  if (entry.state.tone !== "idle") return entry.state.tone;
  return entry.item.unread ? "unread" : null;
}

/** The state word at line two's end, as the Mac sets it; none at rest. */
export interface RowState {
  readonly word: string;
  readonly state: MatterState;
}

interface LineLook {
  readonly variant: MatterTextVariant;
  readonly style?: StyleProp<TextStyle>;
  /** The resting words' ink. */
  readonly color?: ColorValue | undefined;
  /** At accessibility sizes the state leads and the words wrap. */
  readonly stacked: boolean;
}

/** Line two: the words, then the state in its ink at the row's end. */
export function RowLine(
  props: LineLook & { readonly text: string; readonly state: RowState | null },
) {
  const { variant, style, state, stacked, color = MatterColors.secondaryLabel } = props;
  const word = state ? (
    <MText
      variant={variant}
      weight="500"
      color={STATE_INK[state.state]}
      numberOfLines={stacked ? undefined : 1}
      style={[style, styles.fixed]}
    >
      {state.word}
    </MText>
  ) : null;
  if (stacked) {
    return (
      <MText variant={variant} numberOfLines={4} style={[style, { color }]}>
        {word}
        {word && props.text ? " · " : null}
        {props.text}
      </MText>
    );
  }
  return (
    <View style={styles.line}>
      <MText variant={variant} numberOfLines={1} style={[style, styles.words, { color }]}>
        {props.text}
      </MText>
      {word}
    </View>
  );
}

/** The marks that follow a title, in the Mac Timeline's order: its goal, Orchestrate and its pin. */
export function ChatTitleMarks(props: { readonly item: MatterThreadItem }) {
  const { item } = props;
  const size = 13 * Math.min(1.5, useMatterGlyphScale());
  if (!hasTitleMarks(item)) return null;
  const mark = (name: MatterGlyphName) => (
    <MGlyph name={name} size={size} color="secondaryLabel" weight="medium" />
  );
  return (
    <>
      {item.interactionMode === "goal" ? mark("goal") : null}
      {item.orchestrator === true ? mark("orchestrate") : null}
      {item.pinned ? mark("pin") : null}
      {/* The title hugs its words so the marks follow them; this takes the rest. */}
      <View style={styles.rest} />
    </>
  );
}

export function hasTitleMarks(item: MatterThreadItem): boolean {
  return item.interactionMode === "goal" || item.orchestrator === true || item.pinned;
}

/** What names a chat besides its title, when another chat in the list has the same one. */
function useTell(entry: Pick<ChatEntry, "tell">): string | null {
  const gt = useGT();
  const locale = useLocale();
  const { tell } = entry;
  if (tell === null) return null;
  if (tell.kind === "name") return tell.name;
  const at = new Date(tell.at);
  const time = tell.today
    ? at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
    : at.toLocaleDateString(locale, { day: "numeric", month: "short" });
  return gt({ context: "tells a chat from another of the same title" })`Started ${{ time }}`;
}

/**
 * A chat's second line, by the Mac Timeline's rule: what it needs, that it failed, or its run's
 * live step and how many subagents work; at rest its reply or project, and its pull request.
 */
export function ChatRowLine(
  props: LineLook & {
    readonly entry: ChatEntry;
    /** Under its project's header, which names it. */
    readonly projectNamed?: boolean;
  },
) {
  const { entry, variant, style, stacked, color = MatterColors.secondaryLabel } = props;
  const { item, preview, state } = entry;
  const m = useMessages();
  const gt = useGT();
  const tell = useTell(entry);
  const word = chatStateWord(preview, m);
  if (state.tone === "running" || state.tone === "background") {
    return (
      <RunningLine {...props} tell={tell} word={word ?? ""} live={preview.kind === "working"} />
    );
  }
  const said = chatPreviewDetail(preview, m);
  const project = props.projectNamed ? null : (item.projectName ?? gt`No Project`);
  const text = [tell, said ?? (tell === item.projectName ? null : project)]
    .filter(Boolean)
    .join(" · ");
  if (word !== null) {
    return (
      <RowLine
        {...props}
        text={text}
        state={{ word, state: state.tone === "failed" ? "failed" : "needs" }}
      />
    );
  }
  const pr = item.pullRequest;
  if (pr === null || stacked) return <RowLine {...props} text={text} state={null} />;
  const pullInk = PULL_REQUEST_INK[pr.state];
  return (
    <View style={styles.line}>
      <MText variant={variant} numberOfLines={1} style={[style, styles.words, { color }]}>
        {text}
      </MText>
      <View style={styles.pull}>
        <MGlyph name={PULL_REQUEST[pr.state]} size={14} tintColor={pullInk} />
        <MText
          variant={variant}
          tabular
          numberOfLines={1}
          style={[style, styles.fixed, { color: pullInk }]}
        >
          {`#${pr.number}`}
        </MText>
      </View>
    </View>
  );
}

function RunningLine(
  props: Omit<LineLook, "color"> & {
    readonly color?: ColorValue | undefined;
    readonly entry: ChatEntry;
    readonly tell: string | null;
    readonly word: string;
    /** Its run has steps to say; setting up, quiet and waiting say only their word. */
    readonly live: boolean;
  },
) {
  const { entry, variant, style, tell, live, color = MatterColors.secondaryLabel } = props;
  const shows = use(RowsShowContext);
  const step = useLiveStep(entry.item, shows && live);
  const text = (live ? step : null) ?? props.word;
  const count = entry.workingSubagents;
  // A quiet run's count stays out: "+3" after No activity reads as activity.
  const more = count > 0 && entry.preview.kind !== "quiet" ? `+${count}` : null;
  if (props.stacked) {
    return (
      <MText variant={variant} numberOfLines={4} style={[style, { color }]}>
        {[tell, text, more].filter(Boolean).join(" · ")}
      </MText>
    );
  }
  return (
    <View style={styles.line}>
      {tell === null ? null : (
        <MText variant={variant} numberOfLines={1} style={[style, styles.tell, { color }]}>
          {tell}
        </MText>
      )}
      <MatterStatusText
        text={text}
        variant={variant}
        color={color}
        glint={MatterColors.label}
        style={style}
        animate={shows}
        live={entry.preview.kind !== "quiet"}
      />
      {more === null ? null : (
        <MText variant={variant} tabular style={[style, styles.fixed, { color }]}>
          {more}
        </MText>
      )}
    </View>
  );
}

/** What VoiceOver reads for a chat's row: everything its two lines and its marks show. */
export function useChatRowLabel(
  entry: ChatEntry,
  extra: { readonly said?: string | undefined; readonly place?: string | null } = {},
): string {
  const gt = useGT();
  const m = useMessages();
  const orchestrate = useOrchestrateLabel();
  const tell = useTell(entry);
  const timeLabel = useChatRowTimeLabel();
  const { item, preview, state } = entry;
  const word = chatStateWord(preview, m);
  const detail = extra.said ?? chatPreviewDetail(preview, m);
  return [
    item.title,
    item.interactionMode === "goal" ? gt`Goal mode` : null,
    item.orchestrator === true ? orchestrate : null,
    word !== null && state.tone === "needs" ? m(msg`Needs you: ${{ reason: word }}`) : word,
    state.tone === "idle" && item.unread ? gt`Unread` : null,
    entry.workingSubagents > 0 && (state.tone === "running" || state.tone === "background")
      ? subagentCountText(entry.workingSubagents, m)
      : null,
    tell,
    detail === null ? null : extra.said ? detail : firstSentence(detail),
    tell === item.projectName ? null : item.projectName,
    timeLabel(entry.time),
    item.pinned ? gt`Pinned` : null,
    extra.place,
  ]
    .filter(Boolean)
    .join(", ");
}

/** VoiceOver reads a reply's opening, as Mail reads a message's first line, not all of it. */
function firstSentence(text: string): string {
  const end = text.search(/[.!?](\s|$)/);
  // Without its full stop, which VoiceOver would read as a pause before the time.
  return (end === -1 ? text : text.slice(0, end)).replace(/[.!?…]+$/, "");
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  words: { flex: 1, minWidth: 0 },
  rest: { flex: 1 },
  fixed: { flexShrink: 0 },
  tell: { flexShrink: 0, maxWidth: "45%" },
  pull: { flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 },
});
