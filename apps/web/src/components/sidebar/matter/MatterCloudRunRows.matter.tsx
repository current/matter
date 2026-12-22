/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*` classes come from the fork stylesheet matter/timeline-sidebar.css, which loads outside Tailwind. */
import { CloudMachineIcon } from "../../EnvironmentMachineIcon";
import type { MatterCloudRun } from "@t3tools/client-runtime/matter/cloud-runs";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import type { AnimationEvent } from "react";

import type { MatterPresencePhase } from "../../../lib/matterPresence";
import { attachSidebarRowMotion } from "./matterSidebarMotion";
import { compactAge } from "./matterFinalSidebar.logic";
import { SubagentConnectorGlyph } from "./MatterTimelineIcons";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { shortenSubagentTitle } from "./matterSubagentShortTitle";
import { MatterSubagentStepText } from "./MatterTimelineSubagentStep.matter";

/**
 * A Claude Cloud run nested under the chat that started it, like a running subagent. It opens the
 * cloud session's page; finished runs leave the tree, as finished subagents do.
 */

function useCloudRunRow(run: MatterCloudRun, nowMs: number) {
  const gt = useGT();
  const pathname = useLocation({ select: (location) => location.pathname });
  // Only a run no live chat owns needs the user; one waiting on its chat's agent reads as work.
  const needsInput = run.waitsOn === "user";
  const age = compactAge(run.startedAt, nowMs);
  return {
    active: pathname === `/cloud/${encodeURIComponent(run.id)}`,
    needsInput,
    step: needsInput
      ? gt`Needs you`
      : run.waitsOn === "agent"
        ? gt`Waiting on this chat`
        : gt({ context: "a Claude Cloud run is working" })`Working in the cloud`,
    label: needsInput
      ? gt`${{ title: run.title }}, cloud run, needs you`
      : run.waitsOn === "agent"
        ? gt`${{ title: run.title }}, cloud run, waiting on this chat`
        : gt`${{ title: run.title }}, cloud run, working for ${{ duration: age }}`,
  };
}

const linkProps = (run: MatterCloudRun) =>
  ({
    to: "/cloud/$sessionId",
    params: { sessionId: run.id },
    search: { instanceId: run.instanceId },
  }) as const;

export function onTimelineSubRowAnimationEnd(
  event: AnimationEvent<HTMLLIElement>,
  phase: MatterPresencePhase | undefined,
  onPresenceEnd?: (phase: "enter" | "exit") => void,
) {
  if (event.target !== event.currentTarget) return;
  if (phase === "exit" && event.animationName === "mts-sub-close") {
    onPresenceEnd?.("exit");
  } else if (phase === "enter" && event.animationName === "mts-sub-open") {
    onPresenceEnd?.("enter");
  }
}

/** The Timeline's active subagent row. */
export function MatterTimelineCloudRunRow({
  run,
  nowMs,
  presence,
  onPresenceEnd,
}: {
  run: MatterCloudRun;
  nowMs: number;
  presence?: MatterPresencePhase;
  onPresenceEnd?: (phase: MatterPresencePhase) => void;
}) {
  const row = useCloudRunRow(run, nowMs);
  const leaving = presence === "exit";
  const shortTitle = shortenSubagentTitle(run.title);
  return (
    <li
      ref={(element) =>
        attachSidebarRowMotion(element, presence, "mts-sub-open", "mts-sub-close", onPresenceEnd)
      }
      className="mts-sub"
      data-matter-cloud-run={run.id}
      data-state={run.state}
      data-active={row.active ? "" : undefined}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      onAnimationEnd={(event) => onTimelineSubRowAnimationEnd(event, presence, onPresenceEnd)}
    >
      <SharedTooltipTrigger
        label={run.title}
        disabled={shortTitle === run.title}
        side="right"
        render={
          <Link
            {...linkProps(run)}
            className="mts-hit"
            aria-current={row.active ? "page" : undefined}
            aria-label={row.label}
          />
        }
      />
      <SubagentConnectorGlyph className="mts-conn" />
      <span className="mts-pi">
        <CloudMachineIcon aria-hidden />
      </span>
      <span className="mts-st">{shortTitle}</span>
      <MatterSubagentStepText
        text={row.step}
        live={!leaving && !row.needsInput && run.waitsOn !== "agent"}
        tone={row.needsInput ? "needs" : "running"}
        hold={leaving}
      />
    </li>
  );
}
