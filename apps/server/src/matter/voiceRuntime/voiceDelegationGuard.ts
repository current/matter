// Voice once started coding agents from "Is it going to rain tomorrow?" and a clipped "Launch, er".
// A thread starts only when the words themselves ask for one.
const EXPLICIT_INTENT = [
  /\b(start|open|create|launch|spin up|kick off|make) (a |an |another |one |two |three |four |some |a few |a couple of |\d+ )?(new )?((claude|codex|coding|background) )?(threads?|chats?|agents?|tasks? for (claude|codex|an agent))\b/,
  /\bnew (thread|agent)\b/,
  /\b(have|ask|get|tell|let) (claude|codex|an agent|the agent|a coding agent|agents?)\b/,
  /\b(delegate|hand (this|that|it) (off|over|to))\b/,
  /\b(claude|codex),? (please )?(can you |could you )?(fix|write|build|implement|refactor|look|investigate|run|add|update|make)\b/,
];

/** True when the utterance explicitly asks for a coding thread or agent. */
export function hasExplicitDelegationIntent(utterance: string): boolean {
  const text = utterance
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s,]/gu, " ")
    .replace(/\s+/g, " ");
  return EXPLICIT_INTENT.some((pattern) => pattern.test(text));
}

export interface VoiceDelegationCandidate {
  readonly instanceId: string;
  readonly driverKind: string;
  readonly enabled: boolean;
}

export type VoiceDelegationTarget =
  | { readonly ok: true; readonly instanceId: string }
  | { readonly ok: false; readonly reason: "excluded" | "none" };

/**
 * Chooses the instance a voice-started thread runs on. Candidates come in pool-rank order.
 * Instances excluded from delegation or from account fallback are never chosen, even when the
 * user names their provider. Voice picks Codex only when the words name it.
 */
export function chooseVoiceDelegationInstance(input: {
  readonly candidates: ReadonlyArray<VoiceDelegationCandidate>;
  readonly excludedInstanceIds: ReadonlyArray<string>;
  readonly requestedDriver: string | null;
  readonly threadInstanceId: string | null;
}): VoiceDelegationTarget {
  const excluded = new Set(input.excludedInstanceIds);
  const usable = input.candidates.filter((c) => c.enabled && !excluded.has(c.instanceId));
  if (input.requestedDriver !== null) {
    const requested = usable.find((c) => c.driverKind === input.requestedDriver);
    if (requested) return { ok: true, instanceId: requested.instanceId };
    const existsButExcluded = input.candidates.some(
      (c) => c.enabled && c.driverKind === input.requestedDriver,
    );
    return { ok: false, reason: existsButExcluded ? "excluded" : "none" };
  }
  const autoPickable = usable.filter((c) => c.driverKind !== "codex");
  const chosen =
    autoPickable.find((c) => c.instanceId === input.threadInstanceId) ??
    autoPickable.find((c) => c.driverKind === "claudeAgent") ??
    autoPickable[0];
  return chosen ? { ok: true, instanceId: chosen.instanceId } : { ok: false, reason: "none" };
}

/** Driver a spoken request names, if any. */
export function requestedVoiceDriver(utterance: string): string | null {
  if (/\bcodex\b/i.test(utterance)) return "codex";
  if (/\bclaude\b/i.test(utterance)) return "claudeAgent";
  return null;
}
