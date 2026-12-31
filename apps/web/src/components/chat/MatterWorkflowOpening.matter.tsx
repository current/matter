import { useAtomValue } from "@effect/atom-react";
import {
  matterSubagentCounts,
  matterSubagentDetail,
} from "@t3tools/client-runtime/matter/subagent-rows";
import type { SideThreadOpenIntent } from "@t3tools/client-runtime/side-thread";
import {
  isActiveSubagentStatus,
  isTerminalSubagentStatus,
  workflowMemberModelSelection,
  workflowOpeningHeadline,
  type RuntimeSubagent,
} from "@t3tools/client-runtime/state/subagentRuntime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT, useMessages, plural, part } from "gt-react";
import { ChevronRightIcon, WorkflowIcon } from "lucide-react";
import { use, useRef, useState } from "react";

import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { attachPresenceMotion, useMatterPresence } from "../../lib/matterPresence";
import { providersIgnoringCheckedAtAtom } from "../../state/server";
import { formatShortTimestamp } from "../../timestampFormat";
import { MatterLiveText } from "../matter/MatterLiveText";
import { ThreadHoverCardPopup } from "../ThreadHoverCard";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Tooltip, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed } from "./AgentElapsed";
import { findRevealRef, MarkdownFindContext } from "./markdownFindContext";
import {
  batchOpensFromRest,
  endBatchMotion,
  MATTER_SUBAGENT_ROWS,
  MatterSubagentRowContent,
  MatterSubagentTally,
} from "./MatterSubagentRows.matter";
import { SubagentTooltipContent } from "./SubagentTooltipContent";
import { TimelineRowCtx } from "./timelineRowContext";
import { WorkflowOpeningBlock, WorkflowScript } from "./WorkflowOpeningBlock";

type Props = Parameters<typeof WorkflowOpeningBlock>[0] & { readonly anchorKey: string };

/** Matter's workflow opening outside tests; upstream's block under them. */
export function MatterWorkflowOpening({ anchorKey, ...props }: Props) {
  return MATTER_SUBAGENT_ROWS ? (
    <MatterWorkflowOpeningBlock anchorKey={anchorKey} {...props} />
  ) : (
    <WorkflowOpeningBlock {...props} />
  );
}

/**
 * The workflow thread's opening read like a subagent batch: one work row (workflow glyph, name,
 * agent count and tally, duration) that opens to its phases' one-line agent rows and the script.
 * It starts open, since it is the thread's plan; a fold is remembered while the row remounts.
 */
export function MatterWorkflowOpeningBlock(props: Props) {
  const gt = useGT();
  const m = useMessages();
  const ctx = use(TimelineRowCtx);
  const { opening } = props;
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(props.environmentId));
  const headline = workflowOpeningHeadline(opening, m);
  const searching = use(MarkdownFindContext);
  // The opening starts open, so the shared view state records a fold rather than an expansion.
  const foldKey = `workflow-opening-folded:${opening.messageId}`;
  const [expanded, setExpanded] = useState(
    () => !ctx.workGroupViewState.expandedEntries.has(foldKey),
  );
  const [motion, setMotion] = useState<"opening" | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const toggleExpanded = (open: boolean, panel: HTMLElement | null = null) => {
    if (open) ctx.workGroupViewState.expandedEntries.delete(foldKey);
    else ctx.workGroupViewState.expandedEntries.add(foldKey);
    if (open && batchOpensFromRest(panel)) setMotion("opening");
    setExpanded(open);
  };
  const revealRef = findRevealRef(() => toggleExpanded(true));
  const group = opening.group;
  const phases = group?.phases.filter((phase) => phase.members.length > 0) ?? [];
  const members = group
    ? [...phases.flatMap((phase) => phase.members), ...group.unphasedMembers]
    : [];
  const memberStatuses = members.map((member) => member.status);
  const memberCounts = matterSubagentCounts(memberStatuses);
  const hasAlertTally = memberCounts.failed > 0 || memberCounts.stopped > 0;
  const live = group !== null && !isTerminalSubagentStatus(group.workflow.status);
  const workflowActive = group !== null && isActiveSubagentStatus(group.workflow.status);
  const workflowStartedIso = group?.workflow.startedAt ?? group?.workflow.firstSeenAt ?? null;
  const workflowStartedTimestamp = workflowStartedIso
    ? formatShortTimestamp(workflowStartedIso, ctx.timestampFormat)
    : null;
  // The name already heads the row; a description that only repeats it adds nothing.
  const description = headline.description === headline.title ? null : headline.description;
  // "Workflow" is the row's verb; a workflow with neither name nor description has no target.
  const target = opening.name ?? opening.description;
  return (
    <section
      aria-label={gt`Workflow started: ${{ title: headline.title }}`}
      className="pb-2"
      data-workflow-opening
    >
      <Collapsible
        open={expanded}
        onOpenChange={(open) => toggleExpanded(open, panelRef.current)}
        data-subagent-group
        data-matter-batch-motion={motion ?? undefined}
      >
        <CollapsibleTrigger>
          <span data-matter-subagent-marks>
            <span aria-hidden data-matter-subagent-mark data-live={live || undefined}>
              <WorkflowIcon className="size-3.5" />
            </span>
          </span>
          <span
            data-matter-subagent-heading
            data-matter-workflow-alerts={hasAlertTally || undefined}
          >
            <span data-matter-wl-verb>{gt`Workflow`}</span>
            {target === null ? null : (
              <span data-matter-wl-target data-matter-workflow-name data-thread-find-text="true">
                {target}
              </span>
            )}
            {members.length > 0 ? (
              <span aria-live="polite" data-matter-workflow-tally>
                <span data-matter-subagent-count data-matter-workflow-total>
                  <MatterLiveText
                    text={gt`${plural(
                      { count: members.length },
                      {
                        one: part`${{ count: members.length }} agent`,
                        other: part`${{ count: members.length }} agents`,
                      },
                    )}`}
                  />
                </span>
                <MatterSubagentTally statuses={memberStatuses} />
              </span>
            ) : null}
            <ChevronRightIcon
              aria-hidden
              data-matter-subagent-chevron
              className="size-3.5 shrink-0"
            />
          </span>
          {workflowActive ? (
            <span data-matter-subagent-state data-tone="event">
              <MatterLiveText
                data-matter-subagent-state-label
                text={
                  group.workflow.status === "pending"
                    ? gt({ context: "subagent status" })`Queued`
                    : gt({ context: "subagent status" })`Started`
                }
              />
              {workflowStartedTimestamp ? (
                <span data-matter-subagent-time>{workflowStartedTimestamp}</span>
              ) : null}
            </span>
          ) : (
            <span data-matter-wl-duration>
              {group?.workflow.startedAt ? (
                <AgentElapsed environmentId={props.environmentId} agent={group.workflow} />
              ) : null}
            </span>
          )}
        </CollapsibleTrigger>
        <CollapsiblePanel
          ref={(element) => {
            panelRef.current = element;
            return revealRef(element);
          }}
          hiddenUntilFound={searching}
          onTransitionEnd={(event) => endBatchMotion(event, () => setMotion(null))}
          onTransitionCancel={(event) => endBatchMotion(event, () => setMotion(null))}
        >
          {description ? (
            <p data-matter-workflow-lane data-thread-find-text="true">
              {description}
            </p>
          ) : null}
          {members.length > 0 ? (
            <MatterWorkflowSteps
              phases={phases}
              unphasedMembers={group?.unphasedMembers ?? []}
              environmentId={props.environmentId}
              providerInstanceId={opening.providerInstanceId}
              providers={providers}
              driver={opening.driver ?? undefined}
              onOpenThread={props.onOpenThread}
            />
          ) : null}
          <div data-matter-workflow-lane data-matter-workflow-script>
            <WorkflowScript script={opening.script} />
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

type WorkflowPhase = NonNullable<Props["opening"]["group"]>["phases"][number];

function MatterWorkflowSteps(props: {
  readonly phases: ReadonlyArray<WorkflowPhase>;
  readonly unphasedMembers: ReadonlyArray<RuntimeSubagent>;
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly driver: ProviderDriverKind | undefined;
  readonly onOpenThread: (threadId: string, intent?: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const phasePresence = useMatterPresence(props.phases, (phase) => String(phase.index));
  return (
    <div data-matter-workflow-steps>
      {phasePresence.entries.map(({ key, item: phase, phase: presencePhase }) => {
        const leaving = presencePhase === "exit";
        return (
          <section
            key={key}
            ref={(element) =>
              attachPresenceMotion(
                element,
                presencePhase === "enter" ? "open" : leaving ? "close" : null,
                presencePhase === "enter" ? "matter-sub-row-open" : "matter-sub-row-close",
                presencePhase === "enter" || leaving
                  ? () => (leaving ? phasePresence.exited(key) : phasePresence.entered(key))
                  : undefined,
                {
                  endName:
                    presencePhase === "enter" ? "matter-sub-enter-done" : "matter-sub-row-close",
                },
              )
            }
            aria-label={gt`${{ title: phase.title }} phase`}
            data-matter-workflow-phase
            data-presence={presencePhase === "steady" ? undefined : presencePhase}
            inert={leaving || undefined}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget) return;
              if (presencePhase === "enter" && event.animationName === "matter-sub-enter-done") {
                phasePresence.entered(key);
              } else if (leaving && event.animationName === "matter-sub-row-close") {
                phasePresence.exited(key);
              }
            }}
          >
            <h4 data-matter-workflow-phase-heading>
              <span data-matter-workflow-phase-title data-thread-find-text="true">
                {phase.title}
              </span>
              <MatterLiveText
                data-matter-workflow-phase-count
                text={`${phase.settledCount}/${phase.members.length}`}
                hold={leaving}
              />
            </h4>
            <MatterWorkflowMemberList
              members={phase.members}
              environmentId={props.environmentId}
              providerInstanceId={props.providerInstanceId}
              providers={props.providers}
              driver={props.driver}
              onOpenThread={props.onOpenThread}
            />
          </section>
        );
      })}
      {props.unphasedMembers.length > 0 ? (
        <MatterWorkflowMemberList
          members={props.unphasedMembers}
          environmentId={props.environmentId}
          providerInstanceId={props.providerInstanceId}
          providers={props.providers}
          driver={props.driver}
          onOpenThread={props.onOpenThread}
        />
      ) : null}
    </div>
  );
}

function MatterWorkflowMemberList(props: {
  readonly members: ReadonlyArray<RuntimeSubagent>;
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly driver: ProviderDriverKind | undefined;
  readonly onOpenThread: (threadId: string, intent?: SideThreadOpenIntent) => void;
}) {
  const presence = useMatterPresence(props.members, (member) => member.id);
  const { providerInstanceId } = props;
  if (providerInstanceId === null) return <ul role="list" />;
  return (
    <ul role="list">
      {presence.entries.map(({ key, item: member, phase }) => {
        const leaving = phase === "exit";
        return (
          <li
            key={key}
            ref={(element) =>
              attachPresenceMotion(
                element,
                phase === "enter" ? "open" : leaving ? "close" : null,
                phase === "enter" ? "matter-sub-row-open" : "matter-sub-row-close",
                phase === "enter" || leaving
                  ? () => (leaving ? presence.exited(key) : presence.entered(key))
                  : undefined,
                { endName: phase === "enter" ? "matter-sub-enter-done" : "matter-sub-row-close" },
              )
            }
            data-matter-subagent-item
            data-presence={phase === "steady" ? undefined : phase}
            inert={leaving || undefined}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget) return;
              if (phase === "enter" && event.animationName === "matter-sub-enter-done") {
                presence.entered(key);
              } else if (leaving && event.animationName === "matter-sub-row-close") {
                presence.exited(key);
              }
            }}
          >
            <MatterWorkflowMemberRow
              member={member}
              environmentId={props.environmentId}
              providerInstanceId={providerInstanceId}
              providers={props.providers}
              driver={props.driver}
              leaving={leaving}
              onOpenThread={props.onOpenThread}
            />
          </li>
        );
      })}
    </ul>
  );
}

function MatterWorkflowMemberRow(props: {
  readonly member: RuntimeSubagent;
  readonly environmentId: EnvironmentId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly driver: ProviderDriverKind | undefined;
  readonly leaving?: boolean;
  readonly onOpenThread: (threadId: string, intent?: SideThreadOpenIntent) => void;
}) {
  const gt = useGT();
  const trigger = useSideThreadTrigger();
  const { member } = props;
  const threadId = member.childThreadId;
  const settled = isTerminalSubagentStatus(member.status);
  const content = (
    <MatterSubagentRowContent
      childThreadId={threadId}
      environmentId={props.environmentId}
      providerInstanceId={props.providerInstanceId}
      driver={props.driver}
      remote={undefined}
      title={member.title}
      detail={
        settled
          ? matterSubagentDetail(member.error ?? member.result ?? member.progress)
          : member.progress
      }
      status={member.status}
      mode="workflow-member"
      elapsed={
        settled && member.startedAt ? (
          <AgentElapsed environmentId={props.environmentId} agent={member} />
        ) : null
      }
      openable={threadId !== null}
      leaving={props.leaving === true}
    />
  );
  return (
    <Tooltip>
      <TooltipTrigger
        delay={200}
        render={
          threadId === null ? (
            <div
              data-v2-item-type="subagent"
              aria-description={member.status}
              className="group/subagent"
            >
              {content}
            </div>
          ) : (
            <button
              type="button"
              data-v2-item-type="subagent"
              aria-label={gt`Open ${{ title: member.title }}`}
              aria-description={member.status}
              {...trigger((intent) => props.onOpenThread(threadId, intent))}
              className="group/subagent cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
            >
              {content}
            </button>
          )
        }
      />
      <ThreadHoverCardPopup>
        <SubagentTooltipContent
          title={member.title}
          model={member.model}
          providerInstanceId={props.providerInstanceId}
          origin="provider_native"
          modelSelection={workflowMemberModelSelection(member, props.providerInstanceId)}
          provider={props.providers.find(
            (provider) => provider.instanceId === props.providerInstanceId,
          )}
          providers={props.providers}
          driver={props.driver}
          elapsed={<AgentElapsed environmentId={props.environmentId} agent={member} />}
          status={member.status}
          result={member.result ?? member.error}
          progress={member.progress}
        />
      </ThreadHoverCardPopup>
    </Tooltip>
  );
}
