/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*` classes come from the fork stylesheet matter/timeline-sidebar.css, which loads outside Tailwind. */
import type { MatterCloudRun } from "@t3tools/client-runtime/matter/cloud-runs";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";
import type { AnimationEvent } from "react";

import { attachPresenceMotion, type MatterPresencePhase } from "../../../lib/matterPresence";
import { compactAge } from "./matterFinalSidebar.logic";
import { CloudGlyph } from "./MatterTimelineIcons";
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
  if (phase === "exit") {
    if (event.target === event.currentTarget && event.animationName === "mts-sub-close") {
      onPresenceEnd?.("exit");
    }
    return;
  }
  if (phase !== "enter") return;
  if (
    event.animationName === "mts-sub-pop" &&
    event.target instanceof Element &&
    event.target.parentElement === event.currentTarget
  ) {
    onPresenceEnd?.("enter");
    return;
  }
  if (event.target === event.currentTarget && event.animationName === "mts-sub-open") {
    const popRunning = Array.from(event.currentTarget.children).some((child) =>
      child
        .getAnimations()
        .some(
          (animation) =>
            animation instanceof CSSAnimation && animation.animationName === "mts-sub-pop",
        ),
    );
    if (!popRunning) onPresenceEnd?.("enter");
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
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : presence === "exit" ? "close" : null,
          presence === "enter" ? "mts-sub-open" : "mts-sub-close",
          presence === "enter" || presence === "exit" ? () => onPresenceEnd?.(presence) : undefined,
        )
      }
      className="mts-sub"
      data-matter-cloud-run={run.id}
      data-state={run.state}
      data-active={row.active ? "" : undefined}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      onAnimationEnd={(event) => onTimelineSubRowAnimationEnd(event, presence, onPresenceEnd)}
    >
      <Link
        {...linkProps(run)}
        className="mts-hit"
        aria-current={row.active ? "page" : undefined}
        aria-label={row.label}
      />
      <span className="mts-conn" aria-hidden />
      <span className="mts-pi">
        <CloudGlyph />
      </span>
      <span className="mts-st">{run.title}</span>
      <MatterSubagentStepText
        text={row.step}
        live={!leaving && !row.needsInput && run.waitsOn !== "agent"}
        tone={row.needsInput ? "needs" : "running"}
      />
    </li>
  );
}
