import type {
  MatterOrchestratorAsk,
  MatterOrchestratorAskState,
  MatterOrchestratorThreadsResponse,
  MatterOrchestratorThreadSummary,
} from "@t3tools/contracts/matterOrchestrator";

/**
 * Whether a composer offers Orchestrate. The Labs switch decides; a machine from before the switch
 * reports none, so there a thread that orchestrates speaks for it. A thread already orchestrating
 * always keeps its way out.
 */
export function matterOrchestrateOffered(input: {
  readonly setting: boolean | undefined;
  readonly threadOrchestrates: boolean;
  readonly machineOrchestrates: boolean;
}): boolean {
  return input.threadOrchestrates || (input.setting ?? input.machineOrchestrates);
}

/** Done and dropped asks fold away; the rest still need the lead or the user. */
const isMatterAskClosed = (state: MatterOrchestratorAskState): boolean =>
  state === "done" || state === "dropped";

/** What the user should look at first: their own answer, then untouched, then handed off. */
const STATE_ORDER: Record<MatterOrchestratorAskState, number> = {
  waiting_on_user: 0,
  open: 1,
  delegated: 2,
  planned: 3,
  done: 4,
  dropped: 5,
};

export interface MatterAskGroups {
  readonly open: ReadonlyArray<MatterOrchestratorAsk>;
  readonly closed: ReadonlyArray<MatterOrchestratorAsk>;
}

/** Open asks by state then age; closed ones newest first. */
export function groupMatterAsks(asks: ReadonlyArray<MatterOrchestratorAsk>): MatterAskGroups {
  const open = asks
    .filter((ask) => !isMatterAskClosed(ask.state))
    .sort(
      (a, b) =>
        STATE_ORDER[a.state] - STATE_ORDER[b.state] || a.createdAt.localeCompare(b.createdAt),
    );
  const closed = asks
    .filter((ask) => isMatterAskClosed(ask.state))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { open, closed };
}

/** The ask's first line, as rows show it. */
export function matterAskFirstLine(text: string, max = 80): string {
  const line = (text.trim().split("\n", 1)[0] ?? "").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** What a send does with a leading `/orchestrate`: turn it on (or off), then send the rest. */
export interface MatterOrchestrateCommand {
  readonly enabled: boolean;
  /** Null when the command stands alone: change the mode, send nothing. */
  readonly prompt: string | null;
}

const ORCHESTRATE_COMMAND = /^\s*\/orchestrate(?:\s+([\s\S]*))?$/iu;

export function parseMatterOrchestrateCommand(text: string): MatterOrchestrateCommand | null {
  const match = ORCHESTRATE_COMMAND.exec(text);
  if (match === null) return null;
  const rest = (match[1] ?? "").trim();
  if (/^(off|stop)$/iu.test(rest)) return { enabled: false, prompt: null };
  if (rest.length === 0 || /^on$/iu.test(rest)) return { enabled: true, prompt: null };
  return { enabled: true, prompt: rest };
}

/**
 * The list response's threads with their counts. A server that predates the counts sends only
 * `threadIds`; those threads read as Orchestrate threads with nothing waiting.
 */
export function matterOrchestratorSummaries(
  response: MatterOrchestratorThreadsResponse,
): ReadonlyArray<MatterOrchestratorThreadSummary> {
  return (
    response.threads ??
    response.threadIds.map((threadId) => ({ threadId, openAsks: 0, waitingOnUser: 0 }))
  );
}

export interface MatterAskCounts {
  /** Asks not yet done or dropped. */
  readonly open: number;
  /** Asks waiting on the user's decision. */
  readonly decisions: number;
}

export function matterAskCounts(asks: ReadonlyArray<MatterOrchestratorAsk>): MatterAskCounts {
  let open = 0;
  let decisions = 0;
  for (const ask of asks) {
    if (isMatterAskClosed(ask.state)) continue;
    open += 1;
    if (ask.state === "waiting_on_user") decisions += 1;
  }
  return { open, decisions };
}
