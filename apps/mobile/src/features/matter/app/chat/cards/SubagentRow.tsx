import { useAtomValue } from "@effect/atom-react";
import {
  matterSubagentBatchNames,
  matterSubagentCounts,
  matterSubagentDetail,
  matterSubagentTone,
} from "@t3tools/client-runtime/matter/subagent-rows";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import * as DateTime from "effect/DateTime";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../../../../components/ProviderIcon";
import { childThreadApprovalsAtom } from "../../../../../state/threads";
import { useSubagentProvider } from "../../../../threads/SubagentRow";
import { MatterProviderMark } from "../../../timeline/MatterProviderMark";
import { useOpenLinkedChat } from "../../navigation/useOpenChat";
import { useChatThread } from "../ChatThreadContext";
import type { MatterColorName } from "../../ui/tokens";
import { SettledRow } from "./SettledRow";
import type { MatterChatCardProps } from "./index";
import { useWorkLane } from "./workLane";

type TurnItem = MatterChatCardProps["entry"]["item"];
export type SubagentItem = Extract<TurnItem, { type: "subagent" }>;

const clock = (at: DateTime.Utc) =>
  new Date(DateTime.toEpochMillis(at)).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

/** The provider's mark, in colour only while its agent works. */
function SubagentMark(props: { readonly item: SubagentItem; readonly live: boolean }) {
  const thread = useChatThread();
  const { provider, driver } = useSubagentProvider(thread.environmentId, props.item);
  const { lane } = useWorkLane();
  return (
    <View style={{ width: lane, height: lane }}>
      {props.live ? (
        <ProviderIcon provider={driver} iconUrl={provider?.iconUrl} size={lane} />
      ) : (
        <MatterProviderMark
          provider={driver}
          iconUrl={provider?.iconUrl}
          size={lane}
          fillClassName="bg-foreground-muted"
        />
      )}
    </View>
  );
}

/** The chat's children that wait on an approval, as one string so a row renders only on a change. */
function useWaitingChildren(): (item: SubagentItem) => boolean {
  const waiting = useAtomValue(childThreadApprovalsAtom(useChatThread()), (approvals) =>
    approvals.map((entry) => entry.thread.threadId).join("\n"),
  );
  return (item) => item.childThreadId !== null && waiting.split("\n").includes(item.childThreadId);
}

export function SubagentRow(props: MatterChatCardProps) {
  const item = props.entry.item;
  if (item.type !== "subagent") return null;
  return <SubagentLine item={item} member={props.member === true} />;
}

/**
 * One subagent on one line: its mark, its task, then when it started, how long it took or how it
 * ended. In an open batch a running one also says its live step; alone, the pill over the
 * composer says it. `event` draws the notice that it finished, with the time it did.
 */
export function SubagentLine(props: {
  readonly item: SubagentItem;
  readonly member?: boolean;
  readonly event?: { readonly outcome: string; readonly at: DateTime.Utc };
}) {
  const gt = useGT();
  const m = useMessages();
  const thread = useChatThread();
  const openLinked = useOpenLinkedChat();
  const { item, event } = props;
  const needsYou = useWaitingChildren()(item) && event === undefined;
  const tone = matterSubagentTone(event ? outcomeStatus(event.outcome) : item.status);
  const running = tone === "running";
  const title = formatSubagentDisplayTitle(item.title?.trim() || gt`Subagent`);
  const durationMs =
    item.startedAt && item.completedAt
      ? DateTime.toEpochMillis(item.completedAt) - DateTime.toEpochMillis(item.startedAt)
      : null;
  const word =
    tone === "failed"
      ? gt({ context: "subagent status" })`Failed`
      : tone === "stopped"
        ? gt({ context: "subagent status" })`Stopped`
        : tone === "idle"
          ? gt({ context: "subagent status" })`Idle`
          : null;
  const time = event
    ? clock(event.at)
    : running
      ? props.member || item.startedAt === null
        ? gt({ context: "subagent status" })`Running`
        : `${gt({ context: "subagent status" })`Started`} ${clock(item.startedAt)}`
      : durationMs === null
        ? null
        : formatDuration(Math.max(0, durationMs), m);
  const state: { text: string; color?: MatterColorName } = needsYou
    ? { text: gt`Needs approval`, color: "orange" }
    : {
        text: [word, time].filter(Boolean).join(" "),
        ...(tone === "failed" ? { color: "red" as const } : {}),
      };
  const reply = running ? null : matterSubagentDetail(item.result ?? item.progress);
  const child = item.childThreadId;
  return (
    <SettledRow
      lead={<SubagentMark item={item} live={running} />}
      label={title}
      detail={props.member && running ? matterSubagentDetail(item.progress, title) : null}
      state={state.text ? state : null}
      accessibilityLabel={[title, state.text, reply].filter(Boolean).join(", ")}
      accessibilityHint={child === null ? undefined : gt`Opens the subagent's chat`}
      onPress={
        child === null
          ? undefined
          : () =>
              openLinked({ environmentId: String(thread.environmentId), threadId: String(child) })
      }
    />
  );
}

function outcomeStatus(outcome: string): SubagentItem["status"] {
  return outcome === "failed" ? "failed" : outcome === "cancelled" ? "cancelled" : "completed";
}

/** Subagents launched together, as one line that opens to a row for each. */
export function SubagentBatchRow(props: {
  readonly items: ReadonlyArray<SubagentItem>;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { items, open } = props;
  const { gap } = useWorkLane();
  const needsYou = useWaitingChildren();
  const waiting = items.filter(needsYou).length;
  const counts = matterSubagentCounts(items.map((item) => item.status));
  const fallbackTitle = gt`Subagent`;
  const names = matterSubagentBatchNames(
    items.map((item) => formatSubagentDisplayTitle(item.title?.trim() || fallbackTitle)),
    { fallbackTitle },
  );
  const starts = items.flatMap((item) => (item.startedAt ? [item.startedAt] : []));
  const ends = items.flatMap((item) => (item.completedAt ? [item.completedAt] : []));
  const startMs = Math.min(...starts.map(DateTime.toEpochMillis));
  const first = starts.find((at) => DateTime.toEpochMillis(at) === startMs);
  const settled = counts.done + counts.failed + counts.stopped;
  const state: { text: string; color?: MatterColorName } | null =
    waiting > 0
      ? {
          text: gt`${plural(
            { count: waiting },
            {
              one: part`${{ count: waiting }} needs you`,
              other: part`${{ count: waiting }} need you`,
            },
          )}`,
          color: "orange",
        }
      : counts.failed > 0
        ? { text: gt`${{ count: counts.failed }} failed`, color: "red" }
        : counts.stopped > 0
          ? { text: gt`${{ count: counts.stopped }} stopped` }
          : settled > 0 && counts.running > 0
            ? { text: gt`${{ done: settled }}/${{ total: items.length }} done` }
            : first === undefined
              ? null
              : counts.running > 0
                ? { text: `${gt({ context: "subagent status" })`Started`} ${clock(first)}` }
                : ends.length === items.length
                  ? {
                      text: formatDuration(
                        Math.max(0, Math.max(...ends.map(DateTime.toEpochMillis)) - startMs),
                        m,
                      ),
                    }
                  : null;
  // One mark per provider in the batch, so four agents of one provider keep the words on the lane.
  const marks = items
    .filter(
      (item, index) =>
        items.findIndex((other) => other.providerInstanceId === item.providerInstanceId) === index,
    )
    .slice(0, 3);
  return (
    <SettledRow
      lead={
        <View style={[styles.marks, { gap: gap / 2 }]}>
          {marks.map((item) => (
            <SubagentMark
              key={item.id}
              item={item}
              live={items.some(
                (other) =>
                  other.providerInstanceId === item.providerInstanceId &&
                  matterSubagentTone(other.status) === "running",
              )}
            />
          ))}
        </View>
      }
      label={gt`${plural(
        { count: items.length },
        {
          one: part`${{ count: items.length }} subagent`,
          other: part`${{ count: items.length }} subagents`,
        },
      )}`}
      detail={
        open || names === null
          ? null
          : `· ${names.names}${names.overflow > 0 ? `, +${names.overflow}` : ""}`
      }
      state={state}
      expanded={open}
      onPress={props.onToggle}
    />
  );
}

const styles = StyleSheet.create({ marks: { flexDirection: "row" } });
