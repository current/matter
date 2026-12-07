import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";

import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { environmentThreadDetails, environmentThreadShells } from "../../../state/threads";

// A bot's Talk: Voice Mode in the bot's chat, where each heard turn is sent to the bot as a message
// and the bot's answer to it is spoken back. This module decides when that answer is ready.

/** Where the chat stood when the words were sent. */
export interface BotTalkBaseline {
  /** The last timeline position before the message. */
  readonly position: number;
  readonly runId: string | null;
  /** A run was going: the message steers it or waits behind it. */
  readonly busy: boolean;
}

type TalkShell = Pick<
  EnvironmentThreadShell,
  "latestRun" | "runtime" | "hasPendingApprovals" | "hasPendingUserInput"
>;

const ENDED = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);
const WAIT_MS = 10 * 60_000;

export function botTalkBaseline(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  shell: TalkShell | null,
): BotTalkBaseline {
  return {
    position: items.reduce((max, entry) => Math.max(max, entry.position), -1),
    runId: shell?.latestRun?.runId ?? null,
    busy: (shell?.runtime?.activeRunId ?? null) !== null,
  };
}

/**
 * The bot's answer to the message sent after `baseline`: `undefined` while it is still coming, the
 * text once its run has ended, or null when there is nothing to say (no text, or it needs you).
 */
export function botTalkReply(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  shell: TalkShell | null,
  baseline: BotTalkBaseline,
): string | null | undefined {
  if (shell === null) return undefined;
  // An approval or a question waits on screen, and the voice briefing says so.
  if (shell.hasPendingApprovals || shell.hasPendingUserInput) return null;
  const run = shell.latestRun;
  const ended =
    (shell.runtime?.activeRunId ?? null) === null &&
    run !== null &&
    ENDED.has(run.status) &&
    (run.runId !== baseline.runId || baseline.busy);
  if (!ended) return undefined;
  const sent = items.find(
    (entry) => entry.position > baseline.position && entry.item.type === "user_message",
  );
  // Queued behind a run that just ended: the message has not started yet.
  if (sent === undefined) return undefined;
  const answers = items.flatMap((entry) =>
    entry.position > sent.position && entry.item.type === "assistant_message" ? [entry.item] : [],
  );
  if (answers.some((answer) => answer.streaming)) return undefined;
  const spoken = answers.filter((answer) => answer.text.trim() && answer.delivery !== "async");
  const answer =
    spoken.findLast((candidate) => candidate.phase === "final_answer") ?? spoken.at(-1);
  return answer?.text.trim() ?? null;
}

export function readBotTalkBaseline(ref: ScopedThreadRef): BotTalkBaseline {
  return botTalkBaseline(
    appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(ref)),
    appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref)),
  );
}

/** Resolves with the bot's answer once its run ends; null after ten minutes or when aborted. */
export function waitForBotTalkReply(
  ref: ScopedThreadRef,
  baseline: BotTalkBaseline,
  signal: AbortSignal,
): Promise<string | null> {
  const itemsAtom = environmentThreadDetails.visibleTurnItemsAtom(ref);
  const shellAtom = environmentThreadShells.threadShellAtom(ref);
  return new Promise((resolve) => {
    const unsubscribes: Array<() => void> = [];
    let done = false;
    const finish = (reply: string | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      for (const unsubscribe of unsubscribes) unsubscribe();
      resolve(reply);
    };
    const check = () => {
      const reply = botTalkReply(
        appAtomRegistry.get(itemsAtom),
        appAtomRegistry.get(shellAtom),
        baseline,
      );
      if (reply !== undefined) finish(reply);
    };
    const onAbort = () => finish(null);
    const timer = setTimeout(() => finish(null), WAIT_MS);
    const keep = (unsubscribe: () => void) => {
      if (done) unsubscribe();
      else unsubscribes.push(unsubscribe);
    };
    signal.addEventListener("abort", onAbort);
    keep(appAtomRegistry.subscribe(itemsAtom, check));
    keep(appAtomRegistry.subscribe(shellAtom, check));
    if (signal.aborted) onAbort();
    else check();
  });
}
