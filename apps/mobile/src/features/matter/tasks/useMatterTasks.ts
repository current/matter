import { createRequestIds } from "@t3tools/client-runtime/matter/resend-ids";
import { applyTaskMoves, sortTasks } from "@t3tools/client-runtime/matter/tasks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterTask,
  MatterTaskCreateRequest,
  MatterTaskUpdateRequest,
} from "@t3tools/contracts/matterTasks";
import * as Option from "effect/Option";
import { useMessages } from "gt-react-native";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useEnvironments } from "../../../state/environments";
import { environmentSession } from "../../../state/session";
import { createMatterTasksApi } from "./matterTasksApi";
import {
  describeMatterTasksLoadError,
  matterTaskEntryKey,
  type MatterTaskEntry,
} from "./matterTasksList";
import { isMatterTasksApiError, MatterTasksUnreachable } from "./matterTasksWire";

/** One server's list: Matter keeps tasks per server, so each environment loads its own. */
interface EnvironmentTasksState {
  readonly tasks: ReadonlyArray<MatterTask>;
  /** `unsupported` is a server without Matter Tasks; it is left out rather than shown as broken. */
  readonly status: "loading" | "ready" | "unsupported" | "error";
  readonly error: unknown;
}

const additions = createRequestIds(uuidv4);

type TasksStore = ReadonlyMap<EnvironmentId, EnvironmentTasksState>;

let store: TasksStore = new Map();
const listeners = new Set<() => void>();
/** Local writes per server, so a list read that started before one doesn't undo it. */
const writeCounts = new Map<EnvironmentId, number>();

function write(environmentId: EnvironmentId, next: Partial<EnvironmentTasksState>) {
  const current = store.get(environmentId) ?? { tasks: [], status: "loading", error: null };
  store = new Map(store).set(environmentId, { ...current, ...next });
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function apiFor(environmentId: EnvironmentId) {
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (prepared === null) throw new MatterTasksUnreachable({});
  return createMatterTasksApi(prepared);
}

const writeCount = (environmentId: EnvironmentId) => writeCounts.get(environmentId) ?? 0;
const countWrite = (environmentId: EnvironmentId) =>
  writeCounts.set(environmentId, writeCount(environmentId) + 1);

async function reloadEnvironmentTasks(environmentId: EnvironmentId) {
  const writesBefore = writeCount(environmentId);
  try {
    const tasks = await apiFor(environmentId).list();
    if (writeCount(environmentId) !== writesBefore) return;
    write(environmentId, { tasks: sortTasks(tasks), status: "ready", error: null });
  } catch (error) {
    if (isMatterTasksApiError(error) && error.routeMissing) {
      write(environmentId, { tasks: [], status: "unsupported", error: null });
      return;
    }
    // Keep what is on screen; a dropped connection should not empty the list.
    write(environmentId, {
      status: store.get(environmentId)?.status === "ready" ? "ready" : "error",
      error,
    });
  }
}

/** Runs a write optimistically; a failure reloads the server's copy and rethrows. */
async function withRollback<A>(environmentId: EnvironmentId, run: () => Promise<A>): Promise<A> {
  countWrite(environmentId);
  try {
    return await run();
  } catch (error) {
    await reloadEnvironmentTasks(environmentId);
    throw error;
  }
}

const tasksOf = (environmentId: EnvironmentId) => store.get(environmentId)?.tasks ?? [];

function replaceTask(environmentId: EnvironmentId, task: MatterTask) {
  const tasks = tasksOf(environmentId);
  write(environmentId, {
    tasks: sortTasks(
      tasks.some((candidate) => candidate.id === task.id)
        ? tasks.map((candidate) => (candidate.id === task.id ? task : candidate))
        : [...tasks, task],
    ),
  });
}

export const matterTasksActions = {
  create: async (environmentId: EnvironmentId, input: MatterTaskCreateRequest) => {
    countWrite(environmentId);
    const key = JSON.stringify([environmentId, input]);
    const clientRequestId = additions.take(key);
    const task = await apiFor(environmentId).create({ ...input, clientRequestId });
    additions.done(key);
    replaceTask(environmentId, task);
    return task;
  },
  update: (environmentId: EnvironmentId, id: string, patch: MatterTaskUpdateRequest) =>
    withRollback(environmentId, async () => {
      const current = tasksOf(environmentId).find((task) => task.id === id);
      if (current) {
        // A status change stamps or clears completion the way the server will.
        const moved =
          patch.status === undefined || patch.status === current.status
            ? current
            : applyTaskMoves(
                [current],
                [{ id, status: patch.status, order: current.order }],
                new Date().toISOString(),
              )[0]!;
        replaceTask(environmentId, { ...moved, ...patch });
      }
      const task = await apiFor(environmentId).update(id, patch);
      replaceTask(environmentId, task);
      return task;
    }),
  remove: (environmentId: EnvironmentId, id: string) =>
    withRollback(environmentId, async () => {
      write(environmentId, { tasks: tasksOf(environmentId).filter((task) => task.id !== id) });
      await apiFor(environmentId).remove(id);
    }),
};

/**
 * Tasks from every environment whose server keeps them, refreshed when the screen opens, when the
 * app comes back to the foreground and on pull to refresh. A server that drops its connection
 * keeps its last list on screen; only connected ones take new tasks.
 */
export function useMatterTasks() {
  const m = useMessages();
  const { environments, isReady } = useEnvironments();
  const connected = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const connectedKey = connected.map((environment) => environment.environmentId).join("\u0000");
  const snapshot = useSyncExternalStore(subscribe, () => store);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads each connected server's tasks and re-reads them when the app returns, since another device may have changed them
  useEffect(() => {
    const ids = connectedKey.length === 0 ? [] : (connectedKey.split("\u0000") as EnvironmentId[]);
    const reload = () => {
      for (const environmentId of ids) void reloadEnvironmentTasks(environmentId);
    };
    reload();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") reload();
    });
    return () => subscription.remove();
  }, [connectedKey]);

  const sources = environments.flatMap((environment) => {
    const state = snapshot.get(environment.environmentId);
    return state === undefined || state.status === "unsupported" ? [] : [{ environment, state }];
  });
  const entries: MatterTaskEntry[] = sources.flatMap(({ environment, state }) =>
    state.tasks.map((task) => ({
      key: matterTaskEntryKey(environment.environmentId, task.id),
      environmentId: environment.environmentId,
      task,
    })),
  );
  const pending = connected.some((environment) => {
    const status = snapshot.get(environment.environmentId)?.status;
    return status === undefined || status === "loading";
  });
  const supported = sources.filter(({ environment }) =>
    connected.some((candidate) => candidate.environmentId === environment.environmentId),
  );
  return {
    entries,
    /** Every environment a listed task comes from, for naming its server. */
    sources: sources.map(({ environment }) => environment),
    /** Connected environments that keep tasks, where one can be saved. */
    environments: supported
      .filter(({ state }) => state.status === "ready")
      .map(({ environment }) => environment),
    errors: supported.flatMap(({ environment, state }) =>
      state.error === null
        ? []
        : [{ environment, message: describeMatterTasksLoadError(state.error, m) }],
    ),
    loaded: isReady && !pending,
    connectedCount: connected.length,
    unsupported: connected.length > 0 && !pending && supported.length === 0,
    refresh: () =>
      Promise.all(
        connected.map((environment) => reloadEnvironmentTasks(environment.environmentId)),
      ).then(() => undefined),
  };
}
