import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { searchableMessageSegments, searchablePlanSegments } from "@t3tools/shared/threadFindText";
import { countThreadSearchOccurrences } from "@t3tools/shared/threadSearch";
import { htmlRenderFromToolItem, mcpAppFromToolItem } from "@t3tools/shared/toolOutput";
import { useEffect, useEffectEvent, useRef } from "react";
import { useStore } from "zustand";

import { useRenderedAppearance } from "~/hooks/useTheme";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { registerCommands } from "~/shortcuts/dispatcher";
import type { ThemeAppearance } from "~/themePalette";

import type { TimelineFields } from "../chat/useThreadFind";
import type { ThreadFindStart } from "../chat/threadFind";
import {
  closeThreadFindIn,
  openThreadFind,
  setThreadFindQuery,
  threadFindStoreOf,
  type ThreadFindState,
} from "../chat/threadFindStore";
import type { CloudTranscriptRow } from "./claudeCloudTranscript.logic";

interface FindDocument {
  readonly entryId: string;
  readonly runId: OrchestrationV2TurnItem["runId"];
  readonly count: number;
}

// Items keep their identity across transcript refreshes, so each is parsed once per theme.
const segmentsCache = new WeakMap<
  OrchestrationV2TurnItem,
  Map<ThemeAppearance, readonly string[]>
>();

function segmentsOf(item: OrchestrationV2TurnItem, theme: ThemeAppearance): readonly string[] {
  let byTheme = segmentsCache.get(item);
  const cached = byTheme?.get(theme);
  if (cached) return cached;
  const segments =
    item.type === "proposed_plan"
      ? searchablePlanSegments(item.markdown, undefined, theme)
      : item.type === "user_message" || item.type === "assistant_message"
        ? (searchableMessageSegments(
            {
              role: item.type === "user_message" ? "user" : "assistant",
              text: item.text,
              streaming: item.type === "assistant_message" && item.streaming,
              context: item.type === "user_message" ? item.context : undefined,
            },
            undefined,
            [],
            theme,
          ) ?? [])
        : [];
  if (!byTheme) segmentsCache.set(item, (byTheme = new Map()));
  byTheme.set(theme, segments);
  return segments;
}

/**
 * The cloud transcript's find documents, counted as the server counts a thread's (ThreadFind.ts):
 * the same rendered text, without answers folded into question cards or an empty reply's
 * fallback that an HTML render or MCP app replaces.
 */
function cloudFindDocuments(
  rows: ReadonlyArray<CloudTranscriptRow>,
  query: string,
  theme: ThemeAppearance,
): FindDocument[] {
  const foldedAnswers = new Map<string, OrchestrationV2TurnItem["runId"]>();
  const embeddedResultRunIds = new Set<OrchestrationV2TurnItem["runId"]>();
  for (const { item } of rows) {
    if (item.type === "user_input_request" && item.questionAnswer)
      foldedAnswers.set(`async-answer:${item.questionAnswer.requestId}`, item.runId);
    if (
      item.type === "dynamic_tool" &&
      item.runId !== null &&
      ((item.status === "completed" && htmlRenderFromToolItem(item)) || mcpAppFromToolItem(item))
    )
      embeddedResultRunIds.add(item.runId);
  }
  return rows.flatMap(({ item }): FindDocument[] => {
    if (item.type === "proposed_plan") {
      return [{ entryId: item.id, runId: item.runId, count: countIn(segmentsOf(item, theme)) }];
    }
    if (item.type !== "user_message" && item.type !== "assistant_message") return [];
    if (item.type === "user_message" && foldedAnswers.get(item.messageId) === item.runId) return [];
    const hidden =
      item.type === "assistant_message" &&
      item.text.trim() === "" &&
      embeddedResultRunIds.has(item.runId);
    return [
      {
        entryId: item.messageId,
        runId: item.runId,
        count: hidden ? 0 : countIn(segmentsOf(item, theme)),
      },
    ];
  });
  function countIn(segments: readonly string[]) {
    return segments.reduce((sum, text) => sum + countThreadSearchOccurrences(text, query), 0);
  }
}

/** The match `offset` steps from `start`, wrapping, as the server selects one. */
function selectCloudFindMatch(
  documents: ReadonlyArray<FindDocument>,
  start: ThreadFindStart | undefined,
  offset: number,
) {
  const total = documents.reduce((sum, doc) => sum + doc.count, 0);
  if (total === 0) return { total, activeIndex: 0, match: null };
  let requested = 0;
  const startAt = start ? documents.findIndex((doc) => doc.entryId === start.entryId) : -1;
  if (start && startAt >= 0) {
    requested =
      documents.slice(0, startAt).reduce((sum, doc) => sum + doc.count, 0) +
      Math.min(start.occurrence, documents[startAt]!.count);
    if (requested >= total) requested = 0;
  }
  const activeIndex = (((requested + offset) % total) + total) % total;
  let occurrence = activeIndex;
  for (const doc of documents) {
    if (occurrence < doc.count)
      return { total, activeIndex, match: { entryId: doc.entryId, runId: doc.runId, occurrence } };
    occurrence -= doc.count;
  }
  return { total, activeIndex, match: null };
}

/**
 * Thread find over a Claude Cloud transcript. The client holds the whole transcript, so it
 * searches it here instead of asking the server, and drives the same find bar and timeline
 * highlights a thread's find does.
 */
export function useCloudThreadFind({
  threadKey,
  rows,
  onClose,
}: {
  /** The timeline's thread key, which find is opened under. */
  readonly threadKey: string;
  readonly rows: ReadonlyArray<CloudTranscriptRow>;
  readonly onClose: () => void;
}) {
  const store = threadFindStoreOf(useOwnerWindow());
  const stored = useStore(store);
  const theme = useRenderedAppearance();
  const isOpen = stored.threadKey === threadKey;
  const query = isOpen ? stored.query.trim() : "";
  const selected = query
    ? selectCloudFindMatch(cloudFindDocuments(rows, query, theme), stored.start, stored.offset)
    : { total: 0, activeIndex: 0, match: null };
  const { match } = selected;
  const step = (delta: number) => {
    if (match === null) return;
    store.setState((previous: ThreadFindState): ThreadFindState =>
      previous.threadKey === threadKey
        ? {
            ...previous,
            start: { entryId: match.entryId, occurrence: match.occurrence },
            offset: delta,
            localSelection: null,
            navigationId: previous.navigationId + 1,
            requestId: previous.navigationId + 1,
          }
        : previous,
    );
  };
  const navigationId = stored.navigationId;
  const matchEntryId = match?.entryId;
  const matchRunId = match?.runId ?? null;
  const matchOccurrence = match?.occurrence;
  // Built from primitives, so the compiler keeps it while streamed rows leave the match alone.
  const timeline: TimelineFields = {
    findOpen: isOpen,
    findExpanded: query.length > 0,
    findQuery: matchEntryId === undefined ? "" : query,
    activeFindMatch:
      matchEntryId === undefined || matchOccurrence === undefined
        ? null
        : { entryId: matchEntryId, runId: matchRunId, occurrence: matchOccurrence },
    findNavigationId: navigationId,
  };
  const close = () => {
    closeThreadFindIn(threadKey);
    onClose();
  };
  const closeFromEscape = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return false;
    if (store.getState().threadKey !== threadKey) return false;
    event.preventDefault();
    close();
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the cloud chat owns chat's Find key and Escape closing find while it is shown, as ChatView does for threads
  useEffect(
    () =>
      registerCommands(
        {
          "chat.find": (event) => {
            event.preventDefault();
            openThreadFind(threadKey);
          },
        },
        { onKeyDown: (event) => closeFromEscape(event) },
      ),
    [threadKey],
  );
  const stepRef = useRef<(delta: 1 | -1) => void>(null);
  return {
    barProps: {
      open: isOpen,
      query: isOpen ? stored.query : "",
      matchCount: selected.total,
      activeIndex: selected.activeIndex,
      status: null,
      navigationId: stored.navigationId,
      settled: true,
      focusRequestId: stored.focusRequestId,
      onRetry: () => {},
      onQueryChange: (next: string) => setThreadFindQuery(threadKey, next),
      stepRef,
      onStep: step,
      onClose: close,
    },
    timelineProps: timeline,
  };
}
