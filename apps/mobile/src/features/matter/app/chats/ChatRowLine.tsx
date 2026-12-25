import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import { msg, useGT, useLocale, useMessages } from "gt-react-native";
import { StyleSheet, View, type ColorValue, type StyleProp, type TextStyle } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { createContext, use, type ReactNode } from "react";

import {
  agentCountText,
  chatPreviewDetail,
  chatStateWord,
  subagentCountText,
} from "../drawer/chatPreviewText";
import { useLiveStep } from "../drawer/useLiveStep";
import { useOrchestrateLabel } from "../orchestrate/OrchestrateMark";
import { MatterStatusText } from "../ui/MatterStatusText";
import type { MatterGlyphName } from "../ui/matterGlyphs";
import { MGlyph } from "../ui/MGlyph";
import { MATTER_STATE_INK, type MatterState } from "../ui/MStateMark";
import { MText, type MatterTextVariant } from "../ui/MText";
import { PULL_REQUEST_LOOK } from "../ui/pullRequestLook";
import { MatterColors, useMatterGlyphScale } from "../ui/tokens";
import { useChatRowTimeLabel } from "./chatRowTime";
import type { ChatsListEntry } from "./chatsTimeline";
import { RowsOnScreenContext, useRowOnScreen, type RowsOnScreen } from "./rowsOnScreen";

type ChatEntry = Extract<ChatsListEntry, { type: "chat" }>;

/**
 * Whether the list's rows can be seen, so a working row's step is worth reading. A context, so a
 * page covered by a chat redraws only the rows that work.
 */
const RowsShowContext = createContext(true);

interface RowsProps {
  /** The rows of the list inside that are on screen. */
  readonly onScreen: RowsOnScreen;
  readonly children: ReactNode;
}

export function ListRows(props: RowsProps & { readonly shows: boolean }) {
  return (
    <RowsShowContext value={props.shows}>
      <RowsOnScreenContext value={props.onScreen}>{props.children}</RowsOnScreenContext>
    </RowsShowContext>
  );
}

/** The rows of a page: they show while it is in front. */
export function PageRows(props: RowsProps) {
  return <ListRows {...props} shows={useIsFocused()} />;
}

/** The mark a chat's row wears; null at rest. */
export function chatMark(entry: Pick<ChatEntry, "item" | "state" | "preview">): MatterState | null {
  if (entry.preview.kind === "quiet") return "quiet";
  if (entry.state.tone !== "idle") return entry.state.tone;
  return entry.item.unread ? "unread" : null;
}

/** The state word at line two's end, as the Mac sets it; none at rest. */
export interface RowState {
  readonly word: string;
  readonly state: MatterState | "away";
}

export function rowStateInk({ state }: RowState) {
  return state === "away" ? "secondaryLabel" : MATTER_STATE_INK[state];
}

interface LineLook {
  readonly variant: MatterTextVariant;
  readonly style?: StyleProp<TextStyle>;
  /** The resting words' ink. */
  readonly color?: ColorValue | undefined;
  /** At accessibility sizes the state leads and the words wrap. */
  readonly stacked: boolean;
  /**
   * What ends the line where no state word does: the time in a narrow list, whose title has its line
   * to itself, or an agent's model.
   */
  readonly end?: string | null | undefined;
}

/** Line two: the words, then the state in its ink at the row's end. */
export function RowLine(
  props: LineLook & { readonly text: string; readonly state: RowState | null },
) {
  const { variant, style, state, stacked, color = MatterColors.secondaryLabel } = props;
  const word = !state ? (
    <LineEnd end={props.end} />
  ) : (
    <MText
      variant={variant}
      weight="500"
      color={rowStateInk(state)}
      numberOfLines={stacked ? undefined : 1}
      style={[style, styles.fixed]}
    >
      {state.word}
    </MText>
  );
  if (stacked) {
    return (
      <MText variant={variant} numberOfLines={4} style={[style, { color }]}>
        {state ? word : null}
        {state && props.text ? " · " : null}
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

function LineEnd(props: { readonly end: string | null | undefined }) {
  return props.end ? (
    <MText variant="rowTime" numberOfLines={1} style={styles.fixed}>
      {props.end}
    </MText>
  ) : null;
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

export function titleMarkCount(item: MatterThreadItem): number {
  return [item.interactionMode === "goal", item.orchestrator === true, item.pinned].filter(Boolean)
    .length;
}

export function hasTitleMarks(item: MatterThreadItem): boolean {
  return titleMarkCount(item) > 0;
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
  const away = preview.kind === "away";
  // The word at the end is about the machine, so the line names it.
  const text = [
    ...new Set([
      away ? preview.machine : null,
      tell,
      said ?? (tell === item.projectName ? null : project),
    ]),
  ]
    .filter(Boolean)
    .join(" · ");
  if (word !== null) {
    return (
      <RowLine
        {...props}
        text={text}
        state={{ word, state: away ? "away" : state.tone === "failed" ? "failed" : "needs" }}
      />
    );
  }
  const pr = item.pullRequest;
  if (pr === null || stacked) return <RowLine {...props} text={text} state={null} />;
  const pull = PULL_REQUEST_LOOK[pr.state];
  return (
    <View style={styles.line}>
      <MText variant={variant} numberOfLines={1} style={[style, styles.words, { color }]}>
        {text}
      </MText>
      <View style={styles.pull}>
        <MGlyph name={pull.glyph} beside={variant} color={pull.ink} />
        {/* Beside the time its mark says how it stands; the number would leave the words no room. */}
        {props.end ? null : (
          <MText
            variant={variant}
            tabular
            color={pull.ink}
            numberOfLines={1}
            style={[style, styles.fixed]}
          >
            {`#${pr.number}`}
          </MText>
        )}
      </View>
      <LineEnd end={props.end} />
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
  // Only the chat's whole thread has its step, as on the Mac: shells carry none. So a list reads it
  // for the rows on screen, not for the ones it keeps drawn past the edges.
  const onScreen = useRowOnScreen(entry.key);
  const step = useLiveStep(entry.item, shows && onScreen && live);
  const text = (live ? step : null) ?? props.word;
  const count = entry.workingSubagents;
  const m = useMessages();
  // A quiet run's count stays out: "3 agents" after No activity reads as activity.
  const more = count > 0 && entry.preview.kind !== "quiet" ? agentCountText(count, m) : null;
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
        <>
          <MText variant={variant} numberOfLines={1} style={[style, styles.tell, { color }]}>
            {tell}
          </MText>
          <MText variant={variant} style={[style, styles.dot, { color }]}>
            ·
          </MText>
        </>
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
      {more === null ? (
        <LineEnd end={props.end} />
      ) : (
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
  /** A word's space from each side, as the lines that join their parts in one text have. */
  dot: { flexShrink: 0, marginHorizontal: -4 },
  pull: { flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 },
});
