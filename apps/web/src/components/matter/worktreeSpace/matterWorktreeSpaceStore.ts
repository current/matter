import { useAtomValue } from "@effect/atom-react";
import {
  createWorktreeRemovals,
  type WorktreeRemovals,
  worktreeRemovalPending,
  worktreeRemoveAnswer,
  worktreeRemovePath,
} from "@t3tools/client-runtime/matter/worktree-space";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterUnusedWorktree,
  MatterWorktreeSpaceResponse,
} from "@t3tools/contracts/matterWorktreeSpace";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect, useSyncExternalStore } from "react";

import {
  type MatterApiConfig,
  MatterApiError,
  matterApiConfigFor,
  matterApiRequest,
} from "../../../addons/matterApi";
import { preparedConnectionsAtom } from "../../../state/session";

const PATH = "/api/mattr/worktree-space";
/** The machine measures about once a day, so an open window asks seldom. */
const REFRESH_MS = 60 * 60_000;
/** Sooner while the end of a deletion is still to be learnt from the list; a failed read waits longer. */
const RECHECK_MS = { answered: 3_000, failed: 15_000 };
/** Per window: a reload keeps what was deleted and kept, and closing the window ends it. */
const REMOVALS_KEY = "mattr:worktree-removals:v1";

const reports = new Map<EnvironmentId, MatterWorktreeSpaceResponse>();
const reads = new Map<EnvironmentId, { readonly config: MatterApiConfig; readonly at: number }>();
const listeners = new Set<() => void>();
let snapshot: ReadonlyMap<EnvironmentId, MatterWorktreeSpaceResponse> = new Map();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const isMatterApiError = Schema.is(MatterApiError);

function publish(environmentId: EnvironmentId, report: MatterWorktreeSpaceResponse | null) {
  if (report === null) reports.delete(environmentId);
  else reports.set(environmentId, report);
  snapshot = new Map(reports);
  for (const listener of listeners) listener();
}

function savedRemovals(): Record<string, WorktreeRemovals> {
  try {
    return JSON.parse(window.sessionStorage.getItem(REMOVALS_KEY) ?? "{}") as Record<
      string,
      WorktreeRemovals
    >;
  } catch {
    return {};
  }
}

/** Deletions go on, and their results stay, while the dialog that started them is closed. */
export const worktreeRemovals = createWorktreeRemovals({
  now: Date.now,
  saved: savedRemovals(),
  save: (machines) => {
    try {
      window.sessionStorage.setItem(REMOVALS_KEY, JSON.stringify(machines));
    } catch {
      // Without storage they are kept until the window reloads.
    }
  },
});

export const useWorktreeRemovals = (environmentId: EnvironmentId) =>
  useSyncExternalStore(worktreeRemovals.subscribe, () => worktreeRemovals.read(environmentId));

const rechecks = new Map<EnvironmentId, ReturnType<typeof setTimeout>>();

/** Reads a machine's list again. One without the route, or offline, simply shows nothing. */
async function readWorktreeSpace(environmentId: EnvironmentId, config: MatterApiConfig) {
  const at = Date.now();
  reads.set(environmentId, { config, at });
  let answered = false;
  try {
    const report = await matterApiRequest<MatterWorktreeSpaceResponse>(config, PATH);
    if (Array.isArray(report.worktrees)) {
      answered = true;
      publish(environmentId, report);
      worktreeRemovals.settle(environmentId, report, at);
    }
  } catch (error) {
    if (isMatterApiError(error)) publish(environmentId, null);
  }
  clearTimeout(rechecks.get(environmentId));
  if (!worktreeRemovalPending(worktreeRemovals.read(environmentId), reports.get(environmentId)))
    return;
  const again = () => {
    // A new connection has its own config by now.
    void readWorktreeSpace(environmentId, reads.get(environmentId)?.config ?? config);
  };
  rechecks.set(environmentId, setTimeout(again, RECHECK_MS[answered ? "answered" : "failed"]));
}

/** Deletes the worktrees the person picked, then reads the list again. */
export async function deleteWorktrees(
  environmentId: EnvironmentId,
  config: MatterApiConfig,
  worktrees: ReadonlyArray<MatterUnusedWorktree>,
  keepFiles: boolean,
): Promise<void> {
  await worktreeRemovals.start(environmentId, worktrees, async (worktree) => {
    const { path, uncommittedFiles, unpushedCommits } = worktree;
    try {
      const answer = await matterApiRequest<unknown>(
        config,
        worktreeRemovePath(worktree, keepFiles),
        { method: "POST", body: { path, uncommittedFiles, unpushedCommits } },
      );
      return worktreeRemoveAnswer(true, answer);
    } catch (error) {
      return isMatterApiError(error) ? worktreeRemoveAnswer(false, error.body) : null;
    }
  });
  await readWorktreeSpace(environmentId, reads.get(environmentId)?.config ?? config);
}

export interface MachineWorktreeSpace extends MatterWorktreeSpaceResponse {
  readonly environmentId: EnvironmentId;
  readonly config: MatterApiConfig;
}

/** The unused worktrees of each connected machine that has measured them. */
export function useWorktreeSpace(
  environmentIds: ReadonlyArray<EnvironmentId>,
): ReadonlyArray<MachineWorktreeSpace> {
  const prepared = useAtomValue(preparedConnectionsAtom(environmentIds.join("\n")));
  const known = useSyncExternalStore(subscribe, () => snapshot);
  const machines = environmentIds.flatMap((environmentId, index) => {
    const connection = Option.getOrNull(prepared[index] ?? Option.none());
    return connection === null ? [] : [{ environmentId, config: matterApiConfigFor(connection) }];
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each connected machine's list, at most once an hour however often this draws
  useEffect(() => {
    const refresh = () => {
      for (const { environmentId, config } of machines) {
        const last = reads.get(environmentId);
        if (last?.config !== config || Date.now() - last.at >= REFRESH_MS)
          void readWorktreeSpace(environmentId, config);
      }
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [machines]);
  return machines.flatMap((machine) => {
    const report = known.get(machine.environmentId);
    return report === undefined ? [] : [{ ...machine, ...report }];
  });
}
