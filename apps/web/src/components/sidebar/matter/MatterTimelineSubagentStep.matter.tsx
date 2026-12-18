/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*` classes come from matter/timeline-sidebar.css, which loads outside Tailwind. */
import { matterSubagentDetail } from "@t3tools/client-runtime/matter/subagent-rows";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState } from "react";

import { deriveIslandThreadActivity } from "../../../island/islandThreadActivity";
import { observeVisibleAnimation } from "../../../lib/visibleAnimation";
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

/**
 * A subagent row's step: a new step rises into place once the last one has lifted away, and a
 * live step glints (shimmer.css). The first step shows without motion; the row itself fades in.
 */
export function MatterSubagentStepText(props: {
  readonly text: string;
  readonly live: boolean;
  readonly tone: string;
}) {
  const [shown, setShown] = useState(props.text);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [swaps, setSwaps] = useState(0);
  if (props.text !== shown) {
    setLeaving(shown);
    setShown(props.text);
    setSwaps(swaps + 1);
  }
  return (
    // The observer sits on the wrapper: it drops the animations of the element it observes until
    // that element is on screen, which would cut a step's entrance.
    <span
      ref={props.live ? observeVisibleAnimation : undefined}
      className="mts-step"
      data-tone={props.tone}
      aria-hidden
    >
      {leaving !== null ? (
        <span key={`out:${swaps}`} className="mts-step-out" onAnimationEnd={() => setLeaving(null)}>
          {leaving}
        </span>
      ) : null}
      <span
        key={`in:${swaps}`}
        className={swaps > 0 ? "mts-step-in" : undefined}
        data-matter-shimmer={props.live || undefined}
      >
        {shown}
      </span>
    </span>
  );
}
