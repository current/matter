/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*` classes come from matter/timeline-sidebar.css, which loads outside Tailwind. */
import { matterSubagentDetail } from "@t3tools/client-runtime/matter/subagent-rows";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useMessages } from "gt-react";

import { deriveIslandThreadActivity } from "../../../island/islandThreadActivity";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { MATTER_AI_STATUS_PHASES } from "../../../matterAiStatus";
import { useQuietThreadProjection } from "../../../state/entities";

const IDLE_ACTIVITY = { awaitingUser: false, preparingWorktree: false } as const;

/**
 * What a running subagent is doing now, read from its own thread as the Island reads a main
 * thread: the current tool's subject, else the phase ("Thinking", "Writing"). Pass null for a
 * subagent that isn't running, so no thread detail is subscribed for it.
 */
export function useMatterSubagentStep(ref: ScopedThreadRef | null, title: string): string | null {
  const m = useMessages();
  const structure = useQuietThreadProjection(ref);
  if (ref === null || structure === null) return null;
  const activity = deriveIslandThreadActivity(structure.projection, IDLE_ACTIVITY);
  return (
    matterSubagentDetail(activity.detail, title) ??
    (activity.phase === null ? null : m(MATTER_AI_STATUS_PHASES[activity.phase].label))
  );
}

/** A subagent row's step: swaps and glints as `MatterLiveText` does. */
export function MatterSubagentStepText(props: {
  readonly text: string;
  readonly live: boolean;
  readonly tone: string;
  readonly hold?: boolean;
}) {
  return (
    <MatterLiveText
      className="mts-step"
      text={props.text}
      live={props.live}
      hold={props.hold === true}
      data-tone={props.tone}
      aria-hidden
    />
  );
}
