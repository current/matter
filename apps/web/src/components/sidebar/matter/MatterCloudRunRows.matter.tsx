/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*` classes come from the fork stylesheet matter/timeline-sidebar.css, which loads outside Tailwind. */
import type { MatterCloudRun } from "@t3tools/client-runtime/matter/cloud-runs";
import { Link, useLocation } from "@tanstack/react-router";
import { useGT } from "gt-react";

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

/** The Timeline's active subagent row. */
export function MatterTimelineCloudRunRow({ run, nowMs }: { run: MatterCloudRun; nowMs: number }) {
  const row = useCloudRunRow(run, nowMs);
  return (
    <li
      className="mts-sub"
      data-matter-cloud-run={run.id}
      data-state={run.state}
      data-active={row.active ? "" : undefined}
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
        live={!row.needsInput && run.waitsOn !== "agent"}
        tone={row.needsInput ? "needs" : "running"}
      />
    </li>
  );
}
