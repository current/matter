import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  onThreadRequestsResolved,
  type PendingThreadRequests,
  type ThreadRequestsResolved,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  MATTER_BOT_UPKEEP_PROMPT,
  type MatterBotActivity,
  type MatterBotVoiceRefusal,
  type MatterVoiceList,
  type OrchestrationV2ProjectedTurnItem,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import { speechSections } from "../../../island/voiceThreadRelay";
import type {
  VoiceRelayOutcome,
  VoiceRelayProgress,
  VoiceRelayRefusal,
  VoiceRelayRequest,
} from "../../../island/voiceThreadRelay";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import {
  childThreadApprovalsAtom,
  environmentThreadDetails,
  environmentThreadShells,
} from "../../../state/threads";
import { childThreadUserInputsAtom } from "../../chat/matterChildQuestions.matter";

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

/**
 * The chat's own record of its runs. It arrives in order with the chat's items, after them, so a
 * run it shows as ended has nothing more on its way; the shell can report the end well before.
 */
export type BotTalkRuns = ReadonlyArray<{ readonly id: string; readonly status: string }>;

const ENDED = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);
/** How long Talk waits on a working bot; time it spends waiting on you doesn't count. */
const BOT_TALK_WAIT_MS = 5 * 60_000;
/**
 * A run can be reported ended before its last message arrives (they travel separately). A finished
 * run with no answer in the chat yet gets this long for one to land, and Talk speaks it the moment
 * it does; a run that stopped (failed, interrupted) gets the short wait, since none is coming.
 */
export const BOT_TALK_LATE_ANSWER_MS = 20_000;
export const BOT_TALK_STOPPED_WAIT_MS = 4000;
/** Last words a model doesn't mark as final settle this long, in case more of the run lands. */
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

/** Where the bot stands while its run goes: working, or waiting on an approval or a question. */
export function botTalkProgress(shell: TalkShell | null): Exclude<VoiceRelayProgress, "answer"> {
  if (shell?.hasPendingApprovals) return "approval";
  if (shell?.hasPendingUserInput) return "question";
  return "working";
}

/**
 * The bot's answer to the message sent after `baseline`: `undefined` while its run is still going
 * (an approval or a question it waits on included), the answer's text once the run has ended, or
 * null when it ended with no answer in the chat. A progress note is never the answer.
 */
export function botTalkReply(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  shell: TalkShell | null,
  baseline: BotTalkBaseline,
  runs: BotTalkRuns | null,
): string | null | undefined {
  const answer = botTalkAnswer(items, shell, baseline, runs);
  if (answer === undefined) return undefined;
  return answer.kind === "none" ? null : answer.text;
}

/** `botTalkReply`, with how sure the text is the run's answer, and how a run with none ended. */
function botTalkAnswer(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  shell: TalkShell | null,
  baseline: BotTalkBaseline,
  runs: BotTalkRuns | null,
): TalkAnswer | undefined {
  if (shell === null) return undefined;
  const run = shell.latestRun;
  const activeRunId = shell.runtime?.activeRunId ?? null;
  // How a run ended, from its own record: the chat holds the whole run once it has one.
  const endedAs = (runId: string) =>
    runs?.find((entry) => entry.id === runId && ENDED.has(entry.status))?.status;
  const complete = (runId: string) => endedAs(runId) !== undefined;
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
  // Once answered on the chat's card, the run goes on: keep waiting for its answer. A card raised
  // after the message's own run ended on record is a later run's (memory upkeep starts the moment
  // a run ends): the answer is in the chat, and that card must not keep it from being spoken.
  const ownEnded =
    ownRun !== null && (run?.runId === ownRun ? ENDED.has(run.status) : complete(ownRun));
  if ((shell.hasPendingApprovals || shell.hasPendingUserInput) && !ownEnded) return undefined;
  if (ownRun !== null) {
    // The message names the run that answers it, so a routine starting next can't answer for it.
    if (activeRunId === ownRun) return undefined;
    const own = items.filter(
      (entry) => entry.position > sent.position && entry.item.runId === ownRun,
    );
    // Not the latest run any more, it ended once it wrote something; before that it is queued.
    const finished = run?.runId === ownRun ? ENDED.has(run.status) : own.length > 0;
    if (!finished) return undefined;
    // A run another one followed still says how it ended through its record.
    const status = run?.runId === ownRun ? run.status : endedAs(ownRun);
    return spokenAnswer(own, status !== undefined && status !== "completed", complete(ownRun));
  }
  const ended =
    activeRunId === null &&
    run !== null &&
    ENDED.has(run.status) &&
    (run.runId !== baseline.runId || baseline.busy);
  if (!ended) return undefined;
  return spokenAnswer(
    items.filter((entry) => entry.position > sent.position),
    run.status !== "completed",
    complete(run.runId),
  );
}

type TalkAnswer =
  /** Marked by its model as the run's final answer. */
  | { readonly kind: "final"; readonly text: string }
  /** The last words of a finished run whose model marks none as final, with no work after them. */
  | { readonly kind: "unmarked"; readonly text: string }
  /**
   * No answer in the chat (yet); `stopped` when the run failed or was interrupted, `arriving`
   * while a message of the run is still being written into the chat: how much of it is there.
   */
  | { readonly kind: "none"; readonly stopped: boolean; readonly arriving?: number };

/** What can follow a run's answer in the chat without making that text a progress note. */
const AFTER_ANSWER = new Set([
  "assistant_message",
  "user_message",
  "checkpoint",
  "notification",
  "system_notice",
  "compaction",
]);

/**
 * The answer among an ended run's items. Text marked as commentary, text the run went on working
 * after, and the last words of a run that stopped are progress notes: never the answer. Unmarked
 * last words count only once the chat holds the whole run (`complete`): until then the work that
 * would make them a progress note may still be on its way.
 */
function spokenAnswer(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
  stopped: boolean,
  complete: boolean,
): TalkAnswer {
  const spoken = (entry: OrchestrationV2ProjectedTurnItem) =>
    entry.item.type === "assistant_message" &&
    entry.item.text.trim() !== "" &&
    entry.item.delivery !== "async"
      ? entry.item
      : null;
  const arriving = items.flatMap((entry) =>
    entry.item.type === "assistant_message" && entry.item.streaming ? [entry.item.text.length] : [],
  );
  if (arriving.length > 0) {
    return { kind: "none", stopped, arriving: arriving.reduce((sum, length) => sum + length, 0) };
  }
  const final = items.findLast((entry) => spoken(entry)?.phase === "final_answer");
  if (final) return { kind: "final", text: spoken(final)!.text.trim() };
  const lastIndex = items.findLastIndex((entry) => spoken(entry) !== null);
  const last = lastIndex === -1 ? null : spoken(items[lastIndex]!);
  if (
    last !== null &&
    last.phase == null &&
    !stopped &&
    complete &&
    items.slice(lastIndex + 1).every((entry) => AFTER_ANSWER.has(entry.item.type))
  ) {
    return { kind: "unmarked", text: last.text.trim() };
  }
  return { kind: "none", stopped };
}

export function readBotTalkRunId(ref: ScopedThreadRef, messageId: string) {
  const items = appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(ref));
  return items.find(({ item }) => item.type === "user_message" && item.messageId === messageId)
    ?.item.runId;
}

export function readBotTalkBaseline(ref: ScopedThreadRef): BotTalkBaseline {
  return botTalkBaseline(
    appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(ref)),
    appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref)),
  );
}

type WaitingRequest = {
  readonly requestId: string;
  readonly createdAt: string;
  /** The chat that asks, when it is not the bot's own. */
  readonly asker?: ScopedThreadRef;
};

/** What a bot's chat shows that waits on you, as far as the app knows. */
export interface BotTalkRequests {
  /** The chat's own requests, and those of its subagents and side chats that it shows. */
  readonly approvals: ReadonlyArray<WaitingRequest>;
  /** The questions the composer can show now: the chat's own, else its subagents'. */
  readonly questions: ReadonlyArray<WaitingRequest>;
  /**
   * The kinds the thread summaries say wait, in the chat or under it. They hear of a request
   * before it loads, so they can be ahead of the lists above.
   */
  readonly summary: ReadonlyArray<"approval" | "question">;
}

/**
 * The newest request the bot's chat waits on you for, of either kind; null for none. One only the
 * summaries know of yet is the newest, and its id is null. Of the questions, only the one the
 * composer shows (the oldest) counts, so Show finds the one Talk names.
 */
export function botTalkWaiting(requests: BotTalkRequests): VoiceRelayRequest | null {
  for (const kind of requests.summary) {
    if ((kind === "approval" ? requests.approvals : requests.questions).length === 0)
      return { kind, id: null, asker: null };
  }
  const shownQuestion = requests.questions.toSorted((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  )[0];
  let newest: VoiceRelayRequest | null = null;
  let newestAt = "";
  for (const [kind, list] of [
    ["approval", requests.approvals],
    ["question", shownQuestion ? [shownQuestion] : []],
  ] as const) {
    for (const entry of list) {
      if (newest === null || entry.createdAt > newestAt) {
        newest = { kind, id: entry.requestId, asker: entry.asker ?? null };
        newestAt = entry.createdAt;
      }
    }
  }
  return newest;
}

/** Everything that says the bot's chat waits on you: its requests, its children's, the summaries. */
const waitingAtoms = (ref: ScopedThreadRef) =>
  [
    environmentThreadDetails.pendingRequestsAtom(ref),
    childThreadApprovalsAtom(ref),
    childThreadUserInputsAtom(ref),
    environmentThreadShells.threadShellAtom(ref),
    environmentThreadShells.childThreadInputsAtom(ref),
  ] as const;

/** What Talk judges a chat under the bot's by: whether it asks, and when its run began. */
type AskingChild = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "hasPendingApprovals" | "hasPendingUserInput" | "runtime"
> & { readonly pendingUserInputAt?: string | null; readonly pendingApprovalAt?: string | null };

/**
 * Whether a request is its chat's current run's. A request belongs to the run that raised it: one
 * an earlier run left behind waits on nobody, though a new run goes in that chat (the bot's host
 * judges the same, by the run itself). A start the app was never told leaves it counted.
 */
function raisedInRun(
  child: Pick<AskingChild, "runtime"> | undefined,
  createdAt: string | null | undefined,
): boolean {
  const started = child?.runtime?.activityStartedAt;
  // No run goes in that chat: what it still holds waits on nobody.
  if (started === null) return false;
  if (!started || !createdAt) return true;
  const at = Date.parse(createdAt);
  const from = Date.parse(started);
  return Number.isNaN(at) || Number.isNaN(from) || at >= from;
}

/** Memory upkeep's message, by the id the bot's host gives it. */
const UPKEEP_MESSAGE = /^matter-bot:[^:]+:upkeep:/;

/**
 * Whether the bot's chat runs its host's memory upkeep: one message, the host's, saying only
 * what upkeep sends. Its host declines what such a run asks approval for, so an approval there
 * is no card to answer (should a decline fail, the host still refuses the words and names it).
 */
export function botTalkUpkeepRuns(
  activeRunId: string | null,
  runs: ReadonlyArray<{ readonly id: string; readonly userMessageId: string }> | null,
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): boolean {
  const run = activeRunId === null ? undefined : runs?.find((entry) => entry.id === activeRunId);
  if (run === undefined || !UPKEEP_MESSAGE.test(run.userMessageId)) return false;
  const messages = items.filter(
    ({ item }) => item.type === "user_message" && item.runId === run.id,
  );
  const [own] = messages;
  return (
    messages.length === 1 &&
    own?.item.type === "user_message" &&
    own.item.messageId === run.userMessageId &&
    own.item.createdBy === "system" &&
    own.item.text === MATTER_BOT_UPKEEP_PROMPT &&
    own.item.attachments.length === 0
  );
}

/** What the app holds of a bot's chat and the chats under it that ask. */
export interface BotTalkChatRequests {
  /** The chat's run is memory upkeep's own: its host answers the approvals it asks for. */
  readonly upkeep?: boolean;
  readonly own: PendingThreadRequests | null;
  readonly shell: Pick<
    EnvironmentThreadShell,
    "hasPendingApprovals" | "hasPendingUserInput" | "pendingSubagentRequest"
  > | null;
  readonly children: ReadonlyArray<AskingChild>;
  readonly childApprovals: ReadonlyArray<{
    readonly thread: ScopedThreadRef;
    readonly approval: WaitingRequest;
  }>;
  readonly childQuestions: ReadonlyArray<{
    readonly thread: ScopedThreadRef;
    readonly userInput: WaitingRequest;
  }>;
}

const sameChat = (child: AskingChild, thread: ScopedThreadRef) =>
  child.environmentId === thread.environmentId && child.id === thread.threadId;

/** The requests of the chats under the bot's that their current runs raised. */
function liveChildRequests(chat: BotTalkChatRequests) {
  const live = <Entry extends { readonly thread: ScopedThreadRef }>(
    entries: ReadonlyArray<Entry>,
    request: (entry: Entry) => WaitingRequest,
  ) =>
    entries.filter((entry) =>
      raisedInRun(
        chat.children.find((child) => sameChat(child, entry.thread)),
        request(entry).createdAt,
      ),
    );
  return {
    approvals: live(chat.childApprovals, (entry) => entry.approval),
    questions: live(chat.childQuestions, (entry) => entry.userInput),
  };
}

/** The chat's own requests that wait on you: none of memory upkeep's approvals. */
const ownRequests = (chat: BotTalkChatRequests): PendingThreadRequests | null =>
  chat.own !== null && chat.upkeep === true ? { ...chat.own, approvals: [] } : chat.own;

/** What the bot's chat shows that waits on you, its subagents' requests included. */
export function botTalkRequests(chat: BotTalkChatRequests): BotTalkRequests {
  const { shell, children } = chat;
  const own = ownRequests(chat);
  const ownApproval = chat.upkeep !== true && shell?.hasPendingApprovals === true;
  const live = liveChildRequests(chat);
  // A chat's summary says a request waits before it loads, and when the one it names was
  // raised: an approval an earlier run left behind asks nothing, loaded or not (reopening a chat
  // used to keep words back until it had loaded). Once its requests are here they decide.
  const asksApproval = (child: AskingChild) => {
    if (!child.hasPendingApprovals) return false;
    const loaded = chat.childApprovals.filter((entry) => sameChat(child, entry.thread));
    return loaded.length === 0
      ? raisedInRun(child, child.pendingApprovalAt)
      : loaded.some((entry) => raisedInRun(child, entry.approval.createdAt));
  };
  const asksQuestion = (child: AskingChild) =>
    child.hasPendingUserInput && raisedInRun(child, child.pendingUserInputAt);
  // The roll-up on the bot's chat names no chat: it counts where no asking chat is known.
  const rolledUp = (kind: "approval" | "user_input", known: boolean) =>
    shell?.pendingSubagentRequest === kind && !known;
  return {
    approvals: [
      ...(own?.approvals ?? []),
      ...live.approvals.map(({ approval, thread }) => ({ ...approval, asker: thread })),
    ],
    // The composer answers the chat's own questions before its subagents'.
    questions: own?.userInputs.length
      ? own.userInputs
      : live.questions.map(({ userInput, thread }) => ({ ...userInput, asker: thread })),
    summary: [
      ...(ownApproval ||
      children.some(asksApproval) ||
      rolledUp(
        "approval",
        children.some((child) => child.hasPendingApprovals),
      )
        ? (["approval"] as const)
        : []),
      ...(shell?.hasPendingUserInput ||
      children.some(asksQuestion) ||
      rolledUp(
        "user_input",
        children.some((child) => child.hasPendingUserInput),
      )
        ? (["question"] as const)
        : []),
    ],
  };
}

/** What the app holds of the bot's chat right now. */
function readBotTalkChat(ref: ScopedThreadRef): BotTalkChatRequests {
  const [ownAtom, childApprovalsAtom, childQuestionsAtom, shellAtom, childrenAtom] =
    waitingAtoms(ref);
  const shell = appAtomRegistry.get(shellAtom);
  return {
    upkeep: botTalkUpkeepRuns(
      shell?.runtime?.activeRunId ?? null,
      appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(ref))?.projection.runs ?? null,
      appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(ref)),
    ),
    own: appAtomRegistry.get(ownAtom),
    shell,
    children: appAtomRegistry.get(childrenAtom),
    childApprovals: appAtomRegistry.get(childApprovalsAtom),
    childQuestions: appAtomRegistry.get(childQuestionsAtom),
  };
}

/** The ids of the requests the app itself shows waiting in the bot's chat, as far as they loaded. */
function readShownIds(ref: ScopedThreadRef): ReadonlyArray<string> {
  const chat = readBotTalkChat(ref);
  const live = liveChildRequests(chat);
  // Every question counts, also a subagent's the composer holds back behind the chat's own.
  const own = ownRequests(chat);
  return [
    ...(own?.approvals ?? []),
    ...(own?.userInputs ?? []),
    ...live.approvals.map(({ approval }) => approval),
    ...live.questions.map(({ userInput }) => userInput),
  ].map((entry): string => entry.requestId);
}

// A request on a linked machine is in no thread state this app holds: only the bot's host can
// read it. Talk asks the host while it runs, and what it last said stands in until it says else.
const hostWaits = new Map<string, VoiceRelayRequest>();
const hostWaitListeners = new Set<() => void>();
const hostWaitKey = (ref: ScopedThreadRef) => `${ref.environmentId}:${ref.threadId}`;
/** How often Talk asks the bot's host what waits on linked machines; sooner while one does. */
export const BOT_TALK_HOST_WAIT_POLL_MS = 5000;
export const BOT_TALK_HOST_WAITING_POLL_MS = 2000;
/** Between a host's held answers: it holds each until what waits changes. */
export const BOT_TALK_HOST_HELD_GAP_MS = 250;
/** How long the wait on the bot's answer gives its host to say what waits, before it times out. */
export const BOT_TALK_HOST_ASK_MS = 4000;

/** The Talk that asks the host about a chat now. */
interface HostFollow {
  readonly ref: ScopedThreadRef;
  /** The newest read of the host it applied. */
  applied: number;
  /** Requests this app saw answered: the host's word that one still waits is older than that. */
  readonly resolved: Set<string>;
  /**
   * Asks the host now, outside its turn. `named` holds a request it names on its own machine
   * too, as a refusal does: the caller is about to speak for the bot and must know of it now.
   */
  readonly ask: (named?: boolean) => Promise<void>;
}
const hostFollows = new Map<string, HostFollow>();
/**
 * By chat, the request the host named in refusing words just spoken. Talk's line is about that
 * request, so it is the one Talk names (and Show leads to) for as long as it waits, though the
 * app shows another beside it or loads a newer one later; once it is answered, the next one is
 * named in its turn.
 */
const refusedFor = new Map<string, VoiceRelayRequest>();
/** By chat, whether the host's last word was that something waits, held here or not. */
const hostSaysWaiting = new Set<string>();
/** By thread, the requests that still waited when it last announced them. */
const lastPending = new Map<string, ReadonlyArray<string>>();
let hostReads = 0;

/** Whether the chat that asks is on the machine Talk's bot runs on. */
const onBotHost = (ref: ScopedThreadRef, request: VoiceRelayRequest) =>
  request.asker === null || request.asker.environmentId === ref.environmentId;

/**
 * Keeps what the host says waits where the app does not show it. A request on a linked machine
 * always; one on the bot's own host only from words the host just refused (`refused`), until the
 * app has loaded its card or the host stops naming it: Show can lead to it at once.
 */
function setHostWait(ref: ScopedThreadRef, wait: MatterBotVoiceRefusal | null, refused = false) {
  const key = hostWaitKey(ref);
  const last = hostWaits.get(key) ?? null;
  const heard = wait === null ? null : botTalkRefusal(wait, ref);
  const request = heard !== null && heard.kind !== "unreachable" ? heard : null;
  const kept =
    request !== null &&
    !(request.id !== null && hostFollows.get(key)?.resolved.has(request.id)) &&
    (!onBotHost(ref, request) ||
      (request.id !== null &&
        (refused || last?.id === request.id) &&
        !readShownIds(ref).includes(request.id)));
  // Words were just refused for it (or the host was asked by name): the request Talk names
  // from here on, whether its card is in the app yet or not.
  let named = false;
  if (
    refused &&
    request !== null &&
    request.id !== null &&
    !hostFollows.get(key)?.resolved.has(request.id)
  ) {
    named = refusedFor.get(key)?.id !== request.id;
    refusedFor.set(key, request);
  }
  const next = kept ? request : null;
  const same =
    last?.kind === next?.kind &&
    last?.id === next?.id &&
    last?.asker?.environmentId === next?.asker?.environmentId &&
    last?.asker?.threadId === next?.asker?.threadId;
  if (same && !named) return;
  if (!same) {
    if (next === null) hostWaits.delete(key);
    else hostWaits.set(key, next);
  }
  for (const listener of hostWaitListeners) listener();
}

/**
 * Marks a read of the host (a poll, or a send it may refuse) as it starts; call the result with
 * its answer, `refused` when it is a send's refusal. An answer counts only in the Talk that asked
 * and when no read begun later was applied, so a slow one never undoes newer news; a refusal
 * always counts, and the next poll corrects it. A host that cannot tell changes nothing.
 */
export function beginBotTalkHostRead(
  ref: ScopedThreadRef,
): (wait: MatterBotVoiceRefusal | null, refused?: boolean) => boolean {
  const key = hostWaitKey(ref);
  const follow = hostFollows.get(key);
  const read = (hostReads += 1);
  return (wait, refused) => {
    if (follow === undefined || hostFollows.get(key) !== follow) return false;
    // A refusal is of words just spoken: it counts though a poll begun later came back first,
    // and is as new as its arrival, so a read still out (begun before) may predate it.
    const refusal = refused === true && wait !== null;
    if (read < follow.applied && !refusal) return false;
    if (wait?.error === "request_unknown") return false;
    follow.applied = refusal ? (hostReads += 1) : Math.max(follow.applied, read);
    // The host's all clear lets go of the refused request too, held as a card here or not.
    const said = hostSaysWaiting.has(key);
    if (wait === null) {
      hostSaysWaiting.delete(key);
      refusedFor.delete(key);
    } else hostSaysWaiting.add(key);
    setHostWait(ref, wait, refused);
    if (said !== hostSaysWaiting.has(key)) for (const listener of hostWaitListeners) listener();
    return true;
  };
}

/**
 * A thread this app follows says which of its requests still wait. One the host's word holds
 * that is no longer among them was answered (in this app, most likely): it stops waiting here at
 * once, and what the host said before that no longer counts. The host is not asked first.
 */
export function noteBotTalkRequestsResolved(event: ThreadRequestsResolved): void {
  // One that waited at the thread's last announcement and no longer does was resolved, whether
  // or not Talk held it yet: the host's word of it, on its way or later, is older than that.
  const thread = hostWaitKey(event);
  const gone = (lastPending.get(thread) ?? []).filter(
    (id) => !event.pendingRequestIds.some((pending) => pending === id),
  );
  lastPending.set(thread, event.pendingRequestIds);
  for (const [key, follow] of hostFollows) {
    for (const id of gone) follow.resolved.add(id);
    const held = hostWaits.get(key);
    if (held === undefined || held.id === null) continue;
    const asker = held.asker ?? follow.ref;
    if (asker.environmentId !== event.environmentId || asker.threadId !== event.threadId) continue;
    if (event.pendingRequestIds.some((id) => id === held.id)) continue;
    follow.resolved.add(held.id);
    follow.applied = hostReads += 1;
    setHostWait(follow.ref, null);
  }
}
onThreadRequestsResolved(noteBotTalkRequestsResolved);

/**
 * Asks the bot's host what waits on linked machines (`read`) until the returned cleanup runs.
 * A host that names its answer (`version`) is asked again with it at once, and answers only when
 * that changes, as a linked machine reports it; an older host is asked every few seconds. A read
 * that fails leaves what was known; `read` resolving `undefined` (a host too old) ends it.
 */
export function followBotTalkHostWait(
  ref: ScopedThreadRef,
  read: (
    after?: string,
    signal?: AbortSignal,
  ) => Promise<
    { readonly waiting: MatterBotVoiceRefusal | null; readonly version?: string } | undefined
  >,
): () => void {
  const key = hostWaitKey(ref);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tooOld = false;
  // The host's name for its last answer: the next read waits for a change from it.
  let version: string | undefined;
  const stopped = new AbortController();
  const ask = async (named = false) => {
    if (tooOld) return;
    const apply = beginBotTalkHostRead(ref);
    const answer = await read().catch(() => null);
    if (hostFollows.get(key) !== follow) return;
    if (answer === undefined) tooOld = true;
    else if (answer !== null) {
      // An answer older than a refusal is not the host's last word: the next read asks plainly.
      version = apply(answer.waiting, named) ? answer.version : undefined;
    }
  };
  // Held by the host until what waits changes: its answer is as of its arrival, so it is marked
  // read then, and a read begun before it arrived does not undo it.
  const askHeld = async (after: string) => {
    const appliedBefore = follow.applied;
    const answer = await read(after, stopped.signal).catch(() => null);
    if (hostFollows.get(key) !== follow) return false;
    if (answer === undefined) tooOld = true;
    if (answer === undefined || answer === null) return false;
    // Held in transit, the answer may predate one applied meanwhile (a refusal, a plain read
    // that saw a card answered), or an all clear may predate words refused since: a read begun
    // now says.
    if (follow.applied !== appliedBefore || (answer.waiting === null && hostSaysWaiting.has(key))) {
      await ask();
      return true;
    }
    beginBotTalkHostRead(ref)(answer.waiting);
    version = answer.version;
    return true;
  };
  const follow: HostFollow = { ref, applied: 0, resolved: new Set(), ask };
  hostFollows.set(key, follow);
  const poll = async () => {
    // Asked plainly, the host may name its answer; held, it answered (a failure waits a poll).
    const next =
      version === undefined ? (await ask(), version !== undefined) : await askHeld(version);
    if (hostFollows.get(key) !== follow || tooOld) return;
    timer = setTimeout(
      poll,
      next
        ? BOT_TALK_HOST_HELD_GAP_MS
        : hostWaits.has(key)
          ? BOT_TALK_HOST_WAITING_POLL_MS
          : BOT_TALK_HOST_WAIT_POLL_MS,
    );
  };
  void poll();
  // The app loading the card of a request held for the bot's own host takes it over.
  const shown = () => {
    const held = hostWaits.get(key);
    if (held?.id && onBotHost(ref, held) && readShownIds(ref).includes(held.id)) {
      hostWaits.delete(key);
    }
  };
  const offs = waitingAtoms(ref).map((atom: Atom.Atom<unknown>) =>
    appAtomRegistry.subscribe(atom, shown),
  );
  return () => {
    if (hostFollows.get(key) === follow) hostFollows.delete(key);
    if (timer !== null) clearTimeout(timer);
    stopped.abort();
    offs.forEach((off) => off());
    refusedFor.delete(key);
    hostSaysWaiting.delete(key);
    setHostWait(ref, null);
  };
}

/**
 * Asks the bot's host once more what waits, where a Talk follows it: what it says is known
 * before this resolves, a request on the host's own machine included (one raised since the app
 * last heard would otherwise be missed until its card loads, and Talk would say the bot still
 * works). Gives up after `BOT_TALK_HOST_ASK_MS`.
 */
export function askBotTalkHost(ref: ScopedThreadRef): Promise<void> {
  const follow = hostFollows.get(hostWaitKey(ref));
  if (follow === undefined) return Promise.resolve();
  return Promise.race([
    follow.ask(true),
    new Promise<void>((resolve) => setTimeout(resolve, BOT_TALK_HOST_ASK_MS)),
  ]);
}

/**
 * What the app shows waits (`shown`), else what the host said does (`held`). The summaries hear
 * of a request before its card loads and cannot name it: where the host named one of that kind
 * in refusing words, that is the one, so Show leads to its card.
 */
export function botTalkWaitingNamed(
  shown: VoiceRelayRequest | null,
  held: VoiceRelayRequest | null,
): VoiceRelayRequest | null {
  if (shown !== null && shown.id === null && held?.kind === shown.kind) return held;
  return shown ?? held;
}

/**
 * What the bot's chat waits on you for right now, its subagents' requests included: what this
 * app shows, else what the bot's host says waits where the app does not show it.
 */
export function readBotTalkWaiting(ref: ScopedThreadRef): VoiceRelayRequest | null {
  const key = hostWaitKey(ref);
  const held = hostWaits.get(key) ?? null;
  const refused = refusedStillWaiting(ref);
  return (
    refused ?? botTalkWaitingNamed(botTalkWaiting(botTalkRequests(readBotTalkChat(ref))), held)
  );
}

/**
 * The request a refusal named, while it still waits: the app shows it, or the host still says
 * something waits (`hostSays`; a later check that names another, here or there, does not say
 * this one was answered). Null once it was seen answered (`resolved`), or nothing waits.
 */
export function botTalkRefusedRequest(
  refused: VoiceRelayRequest | null,
  shown: ReadonlyArray<string>,
  hostSays: boolean,
  resolved: boolean,
): VoiceRelayRequest | null {
  const id = refused?.id;
  if (!refused || !id || resolved) return null;
  return shown.includes(id) || hostSays ? refused : null;
}

/** Whether this app saw the request answered, in the Talk that follows the bot's host now. */
export function botTalkSawResolved(ref: ScopedThreadRef, requestId: string | null): boolean {
  return requestId !== null && hostFollows.get(hostWaitKey(ref))?.resolved.has(requestId) === true;
}

/** The ids of every request the bot's chat waits on you for right now, as far as they loaded. */
export function readBotTalkWaitingIds(ref: ScopedThreadRef): ReadonlyArray<string> {
  const ids = [...readShownIds(ref)];
  for (const id of [hostWaits.get(hostWaitKey(ref))?.id, refusedStillWaiting(ref)?.id]) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** `botTalkRefusedRequest` for Talk's chat as it stands. */
function refusedStillWaiting(ref: ScopedThreadRef): VoiceRelayRequest | null {
  const key = hostWaitKey(ref);
  const named = refusedFor.get(key) ?? null;
  return botTalkRefusedRequest(
    named,
    readShownIds(ref),
    hostSaysWaiting.has(key),
    botTalkSawResolved(ref, named?.id ?? null),
  );
}

/**
 * A host's refusal of spoken words, as Talk hears it. The chat that asks is named unless it is
 * the bot's own (`ref`); a linked environment's chat is named in that environment.
 */
export function botTalkRefusal(
  refusal: MatterBotVoiceRefusal,
  ref: ScopedThreadRef,
): VoiceRelayRefusal {
  if (refusal.error === "request_unknown") return { kind: "unreachable" };
  const request = refusal.request;
  const own = !request || (request.environmentId === null && request.threadId === ref.threadId);
  return {
    kind: refusal.detail ?? "approval",
    id: request?.id ?? null,
    asker: own
      ? null
      : {
          environmentId: request.environmentId ?? ref.environmentId,
          threadId: request.threadId,
          ...(request.label === undefined ? {} : { label: request.label }),
          ...(request.via === undefined ? {} : { via: request.via }),
        },
  };
}

/** Calls back whenever `readBotTalkWaiting` may answer differently. */
export function watchBotTalkWaiting(ref: ScopedThreadRef, onChange: () => void): () => void {
  const atoms: ReadonlyArray<Atom.Atom<unknown>> = waitingAtoms(ref);
  const offs = atoms.map((atom) => appAtomRegistry.subscribe(atom, onChange));
  hostWaitListeners.add(onChange);
  return () => {
    offs.forEach((off) => off());
    hostWaitListeners.delete(onChange);
  };
}

/** The chat a wait follows: the app's thread state, or a stand-in under test. */
export interface BotTalkChat {
  readonly read: () => {
    readonly items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
    readonly shell: TalkShell | null;
    readonly runs: BotTalkRuns | null;
    /** What the chat's subagents wait on you for, which its own shell does not say. */
    readonly waiting?: "approval" | "question" | null;
  };
  readonly subscribe: (onChange: () => void) => () => void;
  /**
   * Learns anew what waits from the bot's host, which hears of a request before the app does
   * and alone sees a linked machine's: `read` and `subscribe` have heard of it once this
   * resolves. Absent where nothing is out of the app's sight.
   */
  readonly recheck?: () => Promise<void>;
}

export interface BotTalkWaits {
  /** How long the bot may work before Talk stops waiting; time it waits on you doesn't count. */
  readonly working: number;
  /** How long a finished run's answer may take to land. */
  readonly late: number;
  /** The same, for a run that stopped. */
  readonly stopped: number;
}

const BOT_TALK_WAITS: BotTalkWaits = {
  working: BOT_TALK_WAIT_MS,
  late: BOT_TALK_LATE_ANSWER_MS,
  stopped: BOT_TALK_STOPPED_WAIT_MS,
};

/** `followBotTalkReply` on a bot's chat as the app holds it. */
export function waitForBotTalkReply(
  ref: ScopedThreadRef,
  baseline: BotTalkBaseline,
  signal: AbortSignal,
  onProgress?: (progress: VoiceRelayProgress) => void,
  section?: (text: string) => void,
): Promise<VoiceRelayOutcome | null> {
  const itemsAtom = environmentThreadDetails.visibleTurnItemsAtom(ref);
  const shellAtom = environmentThreadShells.threadShellAtom(ref);
  const structureAtom = environmentThreadDetails.quietThreadAtom(ref);
  return followBotTalkReply(
    {
      read: () => ({
        items: appAtomRegistry.get(itemsAtom),
        shell: appAtomRegistry.get(shellAtom),
        runs: appAtomRegistry.get(structureAtom)?.projection.runs ?? null,
        waiting: readBotTalkWaiting(ref)?.kind ?? null,
      }),
      subscribe: (onChange) => {
        const offs = [
          appAtomRegistry.subscribe(itemsAtom, onChange),
          appAtomRegistry.subscribe(shellAtom, onChange),
          appAtomRegistry.subscribe(structureAtom, onChange),
          watchBotTalkWaiting(ref, onChange),
        ];
        return () => offs.forEach((off) => off());
      },
      recheck: () => askBotTalkHost(ref),
    },
    baseline,
    signal,
    onProgress,
    BOT_TALK_WAITS,
    section,
  );
}

/**
 * Follows the bot's run to its answer, spoken the moment it is in the chat, however long after the
 * run is reported ended. Else: `missing` once the wait for one is over, a timeout after
 * `waits.working` of work (it then keeps watching, silently, to say when that run ended), or null
 * when aborted. `onProgress` hears each change of where the bot stands.
 */
export function followBotTalkReply(
  chat: BotTalkChat,
  baseline: BotTalkBaseline,
  signal: AbortSignal,
  onProgress: (progress: VoiceRelayProgress) => void = () => {},
  waits: BotTalkWaits = BOT_TALK_WAITS,
  section?: (text: string) => void,
): Promise<VoiceRelayOutcome | null> {
  return new Promise((resolve) => {
    let unsubscribe: (() => void) | null = null;
    let done = false;
    let progress: VoiceRelayProgress | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Runs while an ended run has no answer in the chat: the bound on waiting for one to land.
    let late: ReturnType<typeof setTimeout> | null = null;
    // When that bound began, and whether it was set for a run that stopped.
    let lateSince = 0;
    let lateStopped = false;
    let unmarked: ReturnType<typeof setTimeout> | null = null;
    // How much of a reply still being written was in the chat at the last look.
    let arrived: number | undefined;
    // Set once the wait timed out: resolves the outcome's `settled` when the run ends after all.
    let settle: (() => void) | null = null;
    // The clock on the bot's work: what is left of it, and since when it runs.
    let workLeft = waits.working;
    let workSince = 0;
    const pauseWork = () => {
      if (timer !== null) workLeft -= Date.now() - workSince;
      timer = stop(timer);
    };
    const stop = (pending: ReturnType<typeof setTimeout> | null) => {
      if (pending !== null) clearTimeout(pending);
      return null;
    };
    const finish = (outcome: VoiceRelayOutcome | null) => {
      if (done) return;
      done = true;
      timer = stop(timer);
      late = stop(late);
      unmarked = stop(unmarked);
      signal.removeEventListener("abort", onAbort);
      unsubscribe?.();
      if (settle === null) resolve(outcome);
      else if (outcome !== null) settle();
    };
    const timeOut = () => {
      timer = null;
      workLeft = 0;
      // What waits is known only as of the last time the bot's host was heard. It is asked once
      // more: a request raised since, there or on a linked machine, stops the clock (`check`
      // hears of it) instead of Talk saying the bot still works.
      if (chat.recheck === undefined) return expire();
      void chat.recheck().then(expire, expire);
    };
    const expire = () => {
      // Meanwhile the run ended, or it came to wait on you: the clock no longer runs out.
      if (done || settle !== null || timer !== null || progress !== "working") return;
      resolve({
        kind: "timeout",
        settled: new Promise<void>((resolveSettled) => {
          settle = resolveSettled;
        }),
      });
    };
    let prefetched = false;
    const answerNow = () => {
      const { items, shell, runs, waiting } = chat.read();
      if (section && !prefetched && !settle && !waiting && baseline.messageId) {
        const sent = items.find(
          ({ item }) => item.type === "user_message" && item.messageId === baseline.messageId,
        );
        if (sent?.item.runId) {
          const final = items.findLast(
            ({ item, position }) =>
              position > sent.position &&
              item.runId === sent.item.runId &&
              item.type === "assistant_message" &&
              item.phase === "final_answer" &&
              item.streaming &&
              item.delivery !== "async",
          )?.item;
          if (final?.type === "assistant_message" && final.text.length > 280) {
            const first = speechSections(final.text, 280, 1).sections[0];
            if (first) {
              prefetched = true;
              section(first);
            }
          }
        }
      }
      return { shell, waiting, answer: botTalkAnswer(items, shell, baseline, runs) };
    };
    const check = () => {
      if (done) return;
      const { shell, waiting, answer } = answerNow();
      if (answer === undefined) {
        // The run goes on (or goes again): nothing that waited on its end still stands.
        late = stop(late);
        unmarked = stop(unmarked);
        if (settle !== null) return;
        // The run also waits on you while a subagent of its chat does: the bot can't go on.
        const own = botTalkProgress(shell);
        const next = own === "working" ? (waiting ?? own) : own;
        if (next === progress) return;
        progress = next;
        // The clock runs only while the bot works: a request, in its chat or a subagent's, waits
        // on you as long as it takes, and the clock goes on from where it stood once answered.
        pauseWork();
        if (next === "working") {
          workSince = Date.now();
          timer = setTimeout(timeOut, Math.max(0, workLeft));
        }
        onProgress(next);
        return;
      }
      if (answer.kind === "final") {
        finish({ kind: "reply", text: answer.text });
        return;
      }
      if (answer.kind === "unmarked") {
        // Probably the answer. A moment for more of the run to land decides, on what is there then;
        // the bound on waiting for one no longer runs, so it can't cut that moment short.
        late = stop(late);
        unmarked ??= setTimeout(() => {
          unmarked = null;
          const settled = answerNow().answer;
          if (settled?.kind === "unmarked") finish({ kind: "reply", text: settled.text });
          else check();
        }, BOT_TALK_UNMARKED_GRACE_MS);
        return;
      }
      // Ended, and its answer isn't in the chat: it may still be on its way.
      unmarked = stop(unmarked);
      pauseWork();
      // Words still being written put the bound off: it counts from the last of them. Anything
      // else moving in the chat (another run's items) does not.
      if (answer.arriving !== undefined && answer.arriving !== arrived) late = stop(late);
      arrived = answer.arriving;
      // How the run ended can arrive after its end does (its record follows its items): a run
      // first seen as finished that turns out to have stopped gets the short wait and that line.
      if (late !== null && lateStopped !== answer.stopped) late = stop(late);
      else if (late === null) lateSince = Date.now();
      lateStopped = answer.stopped;
      late ??= setTimeout(
        () => finish({ kind: "missing", stopped: lateStopped }),
        Math.max(0, (lateStopped ? waits.stopped : waits.late) - (Date.now() - lateSince)),
      );
      if (settle !== null || progress === "answer") return;
      progress = "answer";
      onProgress("answer");
    };
    const onAbort = () => finish(null);
    signal.addEventListener("abort", onAbort);
    unsubscribe = chat.subscribe(check);
    if (signal.aborted) onAbort();
    else check();
  });
}
