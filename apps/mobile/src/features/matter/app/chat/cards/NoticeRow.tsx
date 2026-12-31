import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runStopReasonLabel } from "@t3tools/client-runtime/contract-labels";
import { resolveHandoffEndpoints } from "@t3tools/client-runtime/handoff";
import { resolveModelShortName } from "@t3tools/client-runtime/provider-clients";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { rebrandTimelineServerText } from "@t3tools/client-runtime/matter/timeline-server-text";
import {
  contextCompactionLabel,
  notificationLabel,
  providerErrorPresentation,
} from "@t3tools/client-runtime/work-log/presentation";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useGT, useLocale, useMessages } from "gt-react-native";
import type { SFSymbol } from "expo-symbols";

import { serverEnvironment } from "../../../../../state/server";
import { environmentThreadDetails } from "../../../../../state/threads";
import { MText } from "../../ui/MText";
import { useOpenLinkedChat } from "../../navigation/useOpenChat";
import { FailedRow } from "./FailedRow";
import { useChatThread } from "../ChatThreadContext";
import { useChatTranscript } from "../ChatTranscriptContext";
import type { MatterChatCardProps } from "./index";
import { SettledRow } from "./SettledRow";
import { SubagentLine, type SubagentItem } from "./SubagentRow";

type TurnItem = MatterChatCardProps["entry"]["item"];
type Of<T extends TurnItem["type"]> = Extract<TurnItem, { type: T }>;

/** What the chat says about itself between messages, each on one quiet line as on the Mac. */
export function NoticeRow({ entry }: MatterChatCardProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { item } = entry;
  switch (item.type) {
    case "notification":
      return <NotificationRow item={item} />;
    case "compaction":
      return (
        <SettledRow
          symbol="arrow.down.forward.and.arrow.up.backward"
          tone={item.status === "failed" ? "red" : "secondary"}
          label={contextCompactionLabel(item, m, locale)}
        />
      );
    case "error": {
      if (item.status === "failed") return <FailedRow item={item} />;
      const { label, detail } = providerErrorPresentation(item, m, locale);
      return (
        <SettledRow
          symbol="arrow.clockwise"
          tone="secondary"
          label={label}
          detail={detail && rebrandTimelineServerText(detail)}
        />
      );
    }
    case "run_interrupt_result":
      return (
        <SettledRow
          symbol="stop.circle"
          label={gt`Run interrupted`}
          detail={runStopReasonLabel(item.message, m)}
        />
      );
    case "handoff":
      return <HandoffRow entry={entry} item={item} />;
    case "fork":
      return (
        <ChatLinkRow
          symbol="arrow.triangle.branch"
          label={item.source.type === "run" ? gt`Forked from conversation` : gt`Conversation fork`}
          hint={item.source.type === "run" ? gt`Open source conversation` : gt`Open fork`}
          threadId={item.source.type === "run" ? item.source.threadId : item.targetThreadId}
        />
      );
    case "thread_created":
      return (
        <ChatLinkRow
          symbol="bubble.left"
          label={gt`Created chat`}
          detail={item.title}
          hint={gt`Open chat`}
          threadId={item.targetThreadId}
        />
      );
    default:
      return null;
  }
}

function ChatLinkRow(props: {
  readonly symbol: SFSymbol;
  readonly label: string;
  readonly detail?: string | null;
  readonly hint: string;
  readonly threadId: ThreadId;
}) {
  const thread = useChatThread();
  const openLinked = useOpenLinkedChat();
  return (
    <SettledRow
      symbol={props.symbol}
      label={props.label}
      detail={props.detail ?? null}
      accessibilityHint={props.hint}
      onPress={() =>
        openLinked({
          environmentId: String(thread.environmentId),
          threadId: String(props.threadId),
        })
      }
    />
  );
}

const NOTICE_GLYPHS: Partial<Record<Of<"notification">["source"]["kind"], SFSymbol>> = {
  command: "apple.terminal.fill",
  subagent: "person.2.fill",
  delegated_task: "person.2.fill",
  monitor: "eye",
};

function NotificationRow({ item }: { readonly item: Of<"notification"> }) {
  const m = useMessages();
  const thread = useChatThread();
  const { externalEntries } = useChatTranscript();
  const { source } = item;
  const agent = useAtomValue(
    externalEntries ?? environmentThreadDetails.timelineVisibleTurnItemsAtom(thread),
    (entries): SubagentItem | null => {
      if (source.kind !== "subagent" && source.kind !== "delegated_task") return null;
      const task = source.kind === "delegated_task" && source.taskIds.length === 1;
      const found = entries.findLast(
        ({ item: other }) =>
          other.type === "subagent" &&
          (task
            ? other.subagentId === source.taskIds[0]
            : source.childThreadId != null && other.childThreadId === source.childThreadId),
      )?.item;
      return found?.type === "subagent" ? found : null;
    },
  );
  if (agent !== null) {
    return <SubagentLine item={agent} event={{ outcome: item.outcome, at: item.updatedAt }} />;
  }
  const detail = item.detail?.trim();
  // The line says the whole notice, so it wraps; what the agent was told opens under it.
  return (
    <SettledRow
      symbol={NOTICE_GLYPHS[source.kind] ?? "bolt"}
      tone={item.outcome === "failed" ? "red" : "secondary"}
      label={rebrandTimelineServerText(notificationLabel(item, m))}
      disclosure
    >
      {detail ? (
        <MText variant="footnote" color="secondaryLabel" selectable>
          {rebrandTimelineServerText(detail)}
        </MText>
      ) : undefined}
    </SettledRow>
  );
}

/** Which model the chat went on with, once it moved to another one. */
function HandoffRow({
  entry,
  item,
}: Pick<MatterChatCardProps, "entry"> & { readonly item: Of<"handoff"> }) {
  const gt = useGT();
  const thread = useChatThread();
  const providers = useAtomValue(serverEnvironment.providersValueAtom(thread.environmentId)) ?? [];
  const name = (endpoint: {
    readonly instanceId: ProviderInstanceId;
    readonly model?: string | undefined;
  }) => {
    const provider = providers.find(({ instanceId }) => instanceId === endpoint.instanceId);
    const model = provider?.models.find(({ slug }) => slug === endpoint.model);
    return (
      (model && (resolveModelShortName(model, provider?.driver) ?? model.name)) ??
      endpoint.model ??
      (provider ? resolveProviderInstanceDisplayName(provider) : endpoint.instanceId)
    );
  };
  // A string compares by value, so a running turn never redraws the row.
  const endpoints = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(thread.environmentId, entry.sourceThreadId)),
    (detail) => {
      const { from, to } = resolveHandoffEndpoints(item, detail?.projection.runs ?? []);
      return [from.map(name).join(", "), name(to)].filter(Boolean).join(" → ");
    },
  );
  return (
    <SettledRow
      symbol="arrow.left.arrow.right"
      tone={item.status === "failed" ? "red" : "secondary"}
      label={gt`Context handoff`}
      detail={endpoints}
    />
  );
}
