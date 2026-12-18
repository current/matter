import { useEffect, useState, type CSSProperties } from "react";

// Matter "Tighter" work log motion; upstream tests keep upstream's instant disclosures.
const MOTION = import.meta.env.MODE !== "test";
const OPEN_MS = 220;
export const WORKLOG_DISCLOSURE_CLOSE_MS = 200;
const DECISION_IN_MS = 180;
const CASCADE_WINDOW_MS = 400;
const CASCADE_MAX_ROWS = 8;
const CASCADE_STEP_MS = 24;

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type DisclosurePhase = "opening" | "closing" | null;

/**
 * Keeps details mounted through their 200 ms exit glide, and marks them opening only when this
 * mount opened them, so a virtualized row that remounts already open doesn't replay its entrance.
 * `phase` feeds `data-matter-disclosure`; matter/chat-worklog.css owns the motion.
 */
export function useMatterDisclosure(open: boolean): {
  readonly present: boolean;
  readonly phase: DisclosurePhase;
} {
  const [state, setState] = useState<{ open: boolean; phase: DisclosurePhase }>({
    open,
    phase: null,
  });
  if (state.open !== open) {
    setState({
      open,
      phase: !MOTION || reducedMotion() ? null : open ? "opening" : "closing",
    });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears opening/closing phase once the CSS glide finishes.
  useEffect(() => {
    if (state.phase === null) return;
    const phase = state.phase;
    const timer = setTimeout(
      () => setState((s) => (s.phase === phase ? { ...s, phase: null } : s)),
      phase === "opening" ? OPEN_MS : WORKLOG_DISCLOSURE_CLOSE_MS,
    );
    return () => clearTimeout(timer);
  }, [state.phase]);
  return { present: open || state.phase === "closing", phase: state.phase };
}

const pendingApprovalIds = new Set<string>();

/** Marks an approval row as currently pending so its resolved card plays decision-in once. */
export function notePendingApproval(entryId: string) {
  if (!MOTION || reducedMotion()) return;
  if (pendingApprovalIds.size >= 100) {
    const oldest = pendingApprovalIds.values().next().value;
    if (oldest !== undefined) pendingApprovalIds.delete(oldest);
  }
  pendingApprovalIds.add(entryId);
}

/**
 * True only when `entryId` just transitioned from a pending approval card to its decided row,
 * so virtualized scroll remounts and initial thread opens never replay `decision-in`.
 */
export function useApprovalDecisionArrival(entryId: string, isPending: boolean): boolean {
  if (isPending) notePendingApproval(entryId);
  const [state, setState] = useState<{ entryId: string; arrived: boolean }>(() => ({
    entryId,
    arrived: !isPending && pendingApprovalIds.has(entryId),
  }));
  if (state.entryId !== entryId) {
    setState({ entryId, arrived: !isPending && pendingApprovalIds.has(entryId) });
  } else if (!isPending && !state.arrived && pendingApprovalIds.has(entryId)) {
    setState({ entryId, arrived: true });
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- consumes the one-shot arrival flag after commit so StrictMode and scroll remounts don't replay it.
  useEffect(() => {
    if (!state.arrived) return;
    pendingApprovalIds.delete(state.entryId);
    const timer = setTimeout(
      () => setState((s) => (s.arrived ? { ...s, arrived: false } : s)),
      DECISION_IN_MS,
    );
    return () => clearTimeout(timer);
  }, [state.arrived, state.entryId]);
  return state.entryId === entryId && state.arrived;
}

let workGroupOpenedAt = Number.NEGATIVE_INFINITY;

/** Called by every control that toggles a work group, before it toggles. */
export function noteWorkGroupToggle(wasExpanded: boolean) {
  if (!wasExpanded) workGroupOpenedAt = performance.now();
}

/**
 * Whether a work group's rows should cascade in: only for a group the user just opened, and only
 * for its first moments, so rows scrolled into view later (or recycled) appear still.
 */
export function useWorkGroupCascade(): boolean {
  const [cascade, setCascade] = useState(
    () => MOTION && !reducedMotion() && performance.now() - workGroupOpenedAt < CASCADE_WINDOW_MS,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the cascade ends with wall-clock time, after its last row has landed.
  useEffect(() => {
    if (!cascade) return;
    const timer = setTimeout(
      () => setCascade(false),
      CASCADE_MAX_ROWS * CASCADE_STEP_MS + CASCADE_WINDOW_MS,
    );
    return () => clearTimeout(timer);
  }, [cascade]);
  return cascade;
}

/** Inline style for a cascading row at `index`; rows past the first few land together. */
export function workGroupCascadeStyle(index: number) {
  return {
    "--matter-cascade-delay": `${Math.min(index, CASCADE_MAX_ROWS - 1) * CASCADE_STEP_MS}ms`,
  } as CSSProperties;
}
