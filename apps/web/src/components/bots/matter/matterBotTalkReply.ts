import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  MatterBotActivity,
  MatterVoiceList,
  OrchestrationV2ProjectedTurnItem,
  ScopedThreadRef,
} from "@t3tools/contracts";

import type { VoiceRelayOutcome, VoiceRelayProgress } from "../../../island/voiceThreadRelay";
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
  /**
   * The message the send put in the chat, once its host has said: the answer is the one to exactly
   * that message. Null on a host too old to say, where the next message after `position` stands in.
   */
  readonly messageId: string | null;
}

type TalkShell = Pick<
  EnvironmentThreadShell,
  "latestRun" | "runtime" | "hasPendingApprovals" | "hasPendingUserInput"
>;

const ENDED = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);
/** How long Talk waits on a working bot; time it spends waiting on you doesn't count. */
const BOT_TALK_WAIT_MS = 5 * 60_000;
/**
 * A run can be reported ended a moment before its last message arrives (they travel separately).
 * An ended run with only progress notes, or nothing, gets this long for its answer to land; text
 * its model doesn't mark as final gets the short wait, since it usually is the answer.
 */
const BOT_TALK_ANSWER_GRACE_MS = 4000;
const BOT_TALK_UNMARKED_GRACE_MS = 500;

export function botTalkBaseline(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  shell: TalkShell | null,
): BotTalkBaseline {
  return {
    position: items.reduce((max, entry) => Math.max(max, entry.position), -1),
    runId: shell?.latestRun?.runId ?? null,
    busy: (shell?.runtime?.activeRunId ?? null) !== null,
    messageId: null,
  };
}

/** A bot's own voice speaks only where its host has ElevenLabs; otherwise Voice Mode's does. */
export function matterBotTalkVoice(
  voice: string | null,
  list: MatterVoiceList | null,
): { readonly voice: string | null; readonly unavailable: boolean } {
  if (voice === null || list === null) return { voice, unavailable: false };
  return list.available ? { voice, unavailable: false } : { voice: null, unavailable: true };
}

/**
 * The bot's state as its chat shows it right now: a run in its main chat is live before the bots
 * list hears of it, so the page's badge follows the chat while it works or waits on you.
 */
export function botChatActivity(
  shell: TalkShell | null,
  reported: MatterBotActivity,
): MatterBotActivity {
  if (shell === null || reported === "offline") return reported;
  if (shell.hasPendingApprovals || shell.hasPendingUserInput) return "needs-you";
  if ((shell.runtime?.activeRunId ?? null) !== null) return "working";
  // The chat went quiet: a working or waiting badge from before is stale.
  return reported === "working" || reported === "needs-you" ? "idle" : reported;
}

/** Where the bot stands while Talk waits: working, or waiting on an approval or a question. */
export function botTalkProgress(shell: TalkShell | null): VoiceRelayProgress {
  if (shell?.hasPendingApprovals) return "approval";
  if (shell?.hasPendingUserInput) return "question";
  return "working";
}

/**
 * The bot's answer to the message sent after `baseline`: `undefined` while it is still coming
 * (an approval or a question it waits on included), the text once its run has ended, or null when
 * it ended with nothing to say.
 */
export function botTalkReply(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  shell: TalkShell | null,
  baseline: BotTalkBaseline,
): string | null | undefined {
  const answer = botTalkAnswer(items, shell, baseline);
  return answer === undefined ? undefined : answer.text;
}

/** `botTalkReply`, with whether the text is the run's final answer or only its last words. */
function botTalkAnswer(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  shell: TalkShell | null,
  baseline: BotTalkBaseline,
): TalkAnswer | undefined {
  if (shell === null) return undefined;
  // Answered on the chat's card or by voice, the run goes on: keep waiting for its answer.
  if (shell.hasPendingApprovals || shell.hasPendingUserInput) return undefined;
  const run = shell.latestRun;
  const activeRunId = shell.runtime?.activeRunId ?? null;
  // Another message can land between the snapshot and the send, so the send's own id decides.
  const sent = items.find(
    (entry) =>
      entry.item.type === "user_message" &&
      (baseline.messageId === null
        ? entry.position > baseline.position
        : entry.item.messageId === baseline.messageId),
  );
  // Queued behind a run that just ended: the message has not started yet.
  if (sent === undefined) return undefined;
  const ownRun = sent.item.runId ?? null;
  if (ownRun !== null) {
    // The message names the run that answers it, so a routine starting next can't answer for it.
    if (activeRunId === ownRun) return undefined;
    const own = items.filter(
      (entry) => entry.position > sent.position && entry.item.runId === ownRun,
    );
    // Not the latest run any more, it ended once it wrote something; before that it is queued.
    const finished = run?.runId === ownRun ? ENDED.has(run.status) : own.length > 0;
    if (!finished) return undefined;
    return spokenAnswer(own);
  }
  const ended =
    activeRunId === null &&
    run !== null &&
    ENDED.has(run.status) &&
    (run.runId !== baseline.runId || baseline.busy);
  if (!ended) return undefined;
  return spokenAnswer(items.filter((entry) => entry.position > sent.position));
}

interface TalkAnswer {
  readonly text: string | null;
  /** Marked as the run's final answer; `unmarked` when its model marks no phases at all. */
  readonly final: boolean | "unmarked";
}

/** The answer worth reading out among a run's items: its final answer, else its last words. */
function spokenAnswer(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): TalkAnswer | undefined {
  const answers = items.flatMap((entry) =>
    entry.item.type === "assistant_message" ? [entry.item] : [],
  );
  if (answers.some((answer) => answer.streaming)) return undefined;
  const spoken = answers.filter((answer) => answer.text.trim() && answer.delivery !== "async");
  const final = spoken.findLast((candidate) => candidate.phase === "final_answer");
  const answer = final ?? spoken.at(-1);
  return {
    text: answer?.text.trim() ?? null,
    // A model that doesn't mark phases ends on its answer; progress notes and silence may not be all.
    final: final !== undefined || (answer !== undefined && answer.phase == null && "unmarked"),
  };
}

export function readBotTalkBaseline(ref: ScopedThreadRef): BotTalkBaseline {
  return botTalkBaseline(
    appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(ref)),
    appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref)),
  );
}

/**
 * Follows the bot's run until it answers: the reply once the run ends, a timeout after
 * `waitMs` of it working, or null when aborted. `onProgress` hears each change of where it stands.
 * After a timeout it keeps watching, silently, to say when that run has ended.
 */
export function waitForBotTalkReply(
  ref: ScopedThreadRef,
  baseline: BotTalkBaseline,
  signal: AbortSignal,
  onProgress: (progress: VoiceRelayProgress) => void = () => {},
  waitMs = BOT_TALK_WAIT_MS,
  graceMs = BOT_TALK_ANSWER_GRACE_MS,
): Promise<VoiceRelayOutcome | null> {
  const itemsAtom = environmentThreadDetails.visibleTurnItemsAtom(ref);
  const shellAtom = environmentThreadShells.threadShellAtom(ref);
  return new Promise((resolve) => {
    const unsubscribes: Array<() => void> = [];
    let done = false;
    let progress: VoiceRelayProgress | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let grace: ReturnType<typeof setTimeout> | null = null;
    // Set once the wait timed out: resolves the outcome's `settled` when the run ends after all.
    let settle: (() => void) | null = null;
    const finish = (outcome: VoiceRelayOutcome | null) => {
      if (done) return;
      done = true;
      if (timer !== null) clearTimeout(timer);
      if (grace !== null) clearTimeout(grace);
      signal.removeEventListener("abort", onAbort);
      for (const unsubscribe of unsubscribes) unsubscribe();
      if (settle === null) resolve(outcome);
      else if (outcome !== null) settle();
    };
    const timeOut = () => {
      timer = null;
      resolve({
        kind: "timeout",
        settled: new Promise<void>((resolveSettled) => {
          settle = resolveSettled;
        }),
      });
    };
    const check = () => {
      if (done) return;
      const shell = appAtomRegistry.get(shellAtom);
      const answer = botTalkAnswer(appAtomRegistry.get(itemsAtom), shell, baseline);
      if (answer !== undefined) {
        if (answer.final === true) {
          finish({ kind: "reply", text: answer.text });
          return;
        }
        // Ended with no final answer in the chat yet: one may still be on its way.
        grace ??= setTimeout(
          () => {
            const late = botTalkAnswer(
              appAtomRegistry.get(itemsAtom),
              appAtomRegistry.get(shellAtom),
              baseline,
            );
            finish({ kind: "reply", text: (late ?? answer).text });
          },
          answer.final === "unmarked" ? Math.min(graceMs, BOT_TALK_UNMARKED_GRACE_MS) : graceMs,
        );
        return;
      }
      if (grace !== null) clearTimeout(grace);
      grace = null;
      if (settle !== null) return;
      const next = botTalkProgress(shell);
      if (next === progress) return;
      progress = next;
      // The clock runs only while the bot works; an approval waits on you as long as it takes.
      if (timer !== null) clearTimeout(timer);
      timer = next === "working" ? setTimeout(timeOut, waitMs) : null;
      onProgress(next);
    };
    const onAbort = () => finish(null);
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
