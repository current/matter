import { useAtomValue } from "@effect/atom-react";
import {
  type WorktreeRemoveAnswer,
  worktreeRemoveAnswer,
  worktreeRemovePath,
} from "@t3tools/client-runtime/matter/worktree-space";
import type {
  EnvironmentId,
  MatterUnusedWorktree,
  MatterWorktreeSpaceResponse,
} from "@t3tools/contracts";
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

/** Reads a machine's list again. One without the route, or offline, simply shows nothing. */
export async function readWorktreeSpace(environmentId: EnvironmentId, config: MatterApiConfig) {
  reads.set(environmentId, { config, at: Date.now() });
  try {
    const report = await matterApiRequest<MatterWorktreeSpaceResponse>(config, PATH);
    if (Array.isArray(report.worktrees)) publish(environmentId, report);
  } catch (error) {
    if (isMatterApiError(error)) publish(environmentId, null);
  }
}

/** Deletes one worktree the person picked, or says why the machine kept it. */
export async function removeWorktree(
  config: MatterApiConfig,
  worktree: MatterUnusedWorktree,
  keepFiles: boolean,
): Promise<WorktreeRemoveAnswer> {
  const { path, uncommittedFiles, unpushedCommits } = worktree;
  try {
    const answer = await matterApiRequest<unknown>(
      config,
      worktreeRemovePath(worktree, keepFiles),
      {
        method: "POST",
        body: { path, uncommittedFiles, unpushedCommits },
      },
    );
    return worktreeRemoveAnswer(true, answer);
  } catch (error) {
    return worktreeRemoveAnswer(false, isMatterApiError(error) ? error.body : null);
  }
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
