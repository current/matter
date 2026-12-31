import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { decisionHasHeadline, decisionHeading, decisionKindLabel } from "../decisions/decisionCopy";
import { type DecisionInput, MatterDecisionRow } from "../decisions/MatterDecisionRow";
import type { MatterSidebarProject } from "../sidebar/matter/useMatterSidebarModel";
import { Button } from "../ui/button";
import { NeedsYouChatRequest } from "./NeedsYouChatRequest";
import { NeedsYouProjectMark } from "./NeedsYouChatRow";
import { NeedsYouItem, snoozeLabel } from "./NeedsYouItem";
import type { NeedsYouWebEntry } from "./needsYouStore";

export type NeedsYouDecisionEntry = Extract<NeedsYouWebEntry, { kind: "decision" }>;

/** The decision's own controls, against the host that made it. */
export function NeedsYouDecision({
  entry,
  canOperate,
  onOpen,
  onAct,
}: {
  readonly entry: NeedsYouDecisionEntry;
  readonly canOperate: boolean;
  readonly onOpen: () => void;
  readonly onAct: (input: DecisionInput) => Promise<boolean>;
}) {
  const gt = useGT();
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput);
  const { settleThread } = useThreadActions();
  const { decision, environmentId, chat } = entry;
  const { source } = decision;
  const row = (
    <MatterDecisionRow
      key={decision.revision + String(!!decision.failedDraft)}
      item={canOperate ? decision : { ...decision, allowedActions: ["open"] }}
      thread={chat.title}
      environmentId={environmentId}
      onOpen={onOpen}
      onAct={onAct}
      onArchive={async () =>
        (await settleThread(scopeThreadRef(environmentId, decision.targetThreadId)))._tag ===
        "Success"
      }
      onAnswer={async (text) => {
        if (source.kind !== "user_input" || !source.questionId) return false;
        const result = await respond({
          environmentId,
          input: {
            threadId: decision.targetThreadId,
            requestId: source.requestId,
            answers: { [source.questionId]: text },
          },
        });
        return AsyncResult.isSuccess(result);
      }}
    />
  );
  // A decision only describes an approval; the chat's own request can be answered.
  if (source.kind !== "approval" || decision.pendingDispatch) return row;
  return (
    <NeedsYouChatRequest
      environmentId={environmentId}
      threadId={decision.targetThreadId}
      requestId={source.requestId}
      canOperate={canOperate}
      note={decision.approvalPreview?.risk === "elevated" ? gt`Elevated access` : null}
      utilities={
        <>
          <Button variant="outline" size="sm" onClick={onOpen}>
            {gt`Open chat`}
          </Button>
          {canOperate && decision.allowedActions.includes("snooze") ? (
            <Button
              variant="outline"
              size="sm"
              data-decision-action="snooze"
              onClick={() => void onAct({ action: "snooze" })}
            >
              {gt`Snooze 1h`}
            </Button>
          ) : null}
        </>
      }
      fallback={row}
    />
  );
}

export function NeedsYouDecisionRow({
  project,
  host,
  nowMs,
  selected,
  onSelect,
  ...detail
}: Parameters<typeof NeedsYouDecision>[0] & {
  readonly project: MatterSidebarProject | undefined;
  readonly host: string | null;
  readonly nowMs: number;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const { decision, chat, key } = detail.entry;
  const heading = decisionHeading(decision, gt);
  const worded = decisionHasHeadline(decision);
  return (
    <NeedsYouItem
      id={key}
      lead={<NeedsYouProjectMark project={project} />}
      name={decision.meta?.projectName ?? chat.projectName ?? gt`No project`}
      host={host}
      age={
        decision.snoozedUntil
          ? gt`Until ${{ time: snoozeLabel(decision.snoozedUntil, nowMs) }}`
          : decision.dismissed
            ? gt`Dismissed`
            : compactAge(decision.createdAt, nowMs)
      }
      title={worded ? heading : chat.title}
      kind={decisionKindLabel(decision, gt)}
      detail={worded ? chat.title : decision.source.kind === "approval" ? null : heading}
      selected={selected}
      parked={decision.snoozedUntil !== null || decision.dismissed}
      onSelect={onSelect}
    >
      <NeedsYouDecision {...detail} />
    </NeedsYouItem>
  );
}
