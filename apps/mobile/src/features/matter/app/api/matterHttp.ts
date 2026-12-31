import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AddonListResponse } from "@t3tools/contracts/matterAddons";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { fetch as expoFetch } from "expo/fetch";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { connectionAtomRuntime } from "../../../../connection/runtime";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentSession, sessionHasScope } from "../../../../state/session";
import { useWorkspaceEnvironments } from "../../../../state/workspace";

const TIMEOUT_MS = 15_000;

class MatterHttpError extends Schema.TaggedError<MatterHttpError>()("MatterHttpError", {
  message: Schema.String,
}) {}

const isMatterHttpError = Schema.is(MatterHttpError);

/** GET one of Matter's fork-only JSON routes on a machine, through the shared authorized path. */
function fetchMatterJson<T>(prepared: PreparedConnection, path: string, signal: AbortSignal) {
  const request = executeMatterEnvironmentRequest<Response, MatterHttpError>({
    prepared,
    method: "GET",
    path,
    timeoutMs: TIMEOUT_MS,
    isUnauthorizedResponse: (response) => response.status === 401,
    send: ({ url, headers }) =>
      Effect.tryPromise({
        try: (abort) =>
          expoFetch(url, {
            method: "GET",
            redirect: "error",
            ...(prepared.httpAuthorization === null ? { credentials: "include" as const } : {}),
            headers: {
              ...(headers.authorization ? { authorization: headers.authorization } : {}),
              ...(headers.dpop ? { dpop: headers.dpop } : {}),
              accept: "application/json",
            },
            signal: abort,
          }) as unknown as Promise<Response>,
        catch: (cause) => new MatterHttpError({ message: String(cause) }),
      }),
  }).pipe(
    Effect.flatMap((response) =>
      Effect.tryPromise({
        try: async () => {
          if (!response.ok)
            throw new MatterHttpError({ message: `${path} failed (${response.status}).` });
          return (await response.json()) as T;
        },
        catch: (cause) =>
          isMatterHttpError(cause) ? cause : new MatterHttpError({ message: String(cause) }),
      }),
    ),
  );
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
      Effect.flatMap((context) =>
        request.pipe(
          Effect.provideService(FetchHttpClient.Fetch, (url, options) =>
            expoFetch(url, { ...options, redirect: "error" }),
          ),
          Effect.provide(context),
        ),
      ),
    ),
    { signal },
  );
}

/** The prepared connection for a connected machine this device may read from. */
export function readableConnection(
  get: <A>(atom: Atom.Atom<A>) => A,
  environmentId: EnvironmentId,
): PreparedConnection | null {
  if (
    !sessionHasScope(
      get(environmentSession.sessionStateAtom(environmentId)),
      AuthOrchestrationReadScope,
    )
  ) {
    return null;
  }
  return Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(environmentId)));
}

export interface MachineValue<T> {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly value: T;
  readonly startedAt: number;
}

/**
 * GET `path` on every connected machine this device may read, again whenever `reloadKey` or that
 * set changes. Matter's fork routes keep their data on each machine's server, so a phone sees one
 * answer per machine. A saved machine keeps its last answer while it reconnects or a read fails.
 */
export function useMachinesJson<T>(path: string, reloadKey: number) {
  const [result, setResult] = useState<{
    readonly key: string;
    readonly machines: ReadonlyArray<MachineValue<T>>;
    readonly failed: ReadonlyArray<string>;
  } | null>(null);

  const environments = useWorkspaceEnvironments();
  const connected = environments.filter(
    (environment) => environment.connectionState === "connected",
  );
  const connectedKey = connected.map((environment) => environment.environmentId).join(",");
  // A machine reads as connected before its session and prepared connection settle, so the
  // request waits on those too (a string keeps the snapshot stable).
  const readableAtom = useMemo(
    () =>
      Atom.make((get) =>
        connectedKey
          .split(",")
          .filter(
            (environmentId) =>
              environmentId !== "" && readableConnection(get, environmentId as EnvironmentId),
          )
          .join(","),
      ),
    [connectedKey],
  );
  const readableKey = useAtomValue(readableAtom);
  const savedKey = environments.map((environment) => environment.environmentId).join(",");
  const requestKey = JSON.stringify([path, reloadKey, readableKey, savedKey]);
  const savedIds = useEffectEvent(
    () => new Set(environments.map((environment) => environment.environmentId)),
  );
  const readableMachines = useEffectEvent(() =>
    connected.flatMap((environment) => {
      const prepared = readableConnection(
        (atom) => appAtomRegistry.get(atom),
        environment.environmentId,
      );
      return prepared
        ? [
            {
              environmentId: environment.environmentId,
              label: environment.environmentLabel,
              prepared,
            },
          ]
        : [];
    }),
  );

  const requests = useRef(
    new Map<
      EnvironmentId,
      {
        path: string;
        reloadKey: number;
        abort: AbortController;
        value: Promise<T>;
        startedAt: number;
      }
    >(),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release outstanding host reads when this consumer leaves
  useEffect(() => {
    const active = requests.current;
    return () => {
      for (const request of active.values()) request.abort.abort();
      active.clear();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the machines' fork-only HTTP routes
  useEffect(() => {
    let cancelled = false;
    const machines = readableMachines();
    const active = requests.current;
    const readable = new Set(machines.map((machine) => machine.environmentId));
    for (const [id, request] of active) {
      if (!readable.has(id) || request.path !== path || request.reloadKey !== reloadKey) {
        request.abort.abort();
        active.delete(id);
      }
    }
    void Promise.allSettled(
      machines.map(async ({ environmentId, label, prepared }) => {
        let request = active.get(environmentId);
        if (!request) {
          const abort = new AbortController();
          request = {
            path,
            reloadKey,
            abort,
            startedAt: performance.now(),
            value: fetchMatterJson<T>(prepared, path, abort.signal),
          };
          active.set(environmentId, request);
        }
        return { environmentId, label, startedAt: request.startedAt, value: await request.value };
      }),
    ).then((results) => {
      if (cancelled) return;
      const read = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      const readIds = new Set(read.map((machine) => machine.environmentId));
      const saved = savedIds();
      setResult((previous) => ({
        key: requestKey,
        machines: [
          ...read,
          ...(previous?.machines ?? []).filter(
            (machine) => !readIds.has(machine.environmentId) && saved.has(machine.environmentId),
          ),
        ],
        failed: results.flatMap((result, index) =>
          result.status === "rejected" ? [machines[index]!.label] : [],
        ),
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [path, reloadKey, requestKey]);

  // The previous answer stays on screen while a new one loads.
  return {
    loading: result?.key !== requestKey,
    machines: useMemo(() => {
      const saved = new Set(savedKey.split(","));
      return result?.machines.filter((machine) => saved.has(machine.environmentId)) ?? [];
    }, [result, savedKey]),
    failed: result?.failed ?? [],
  };
}

const addonChangesAtom = Atom.make(0).pipe(Atom.keepAlive);

/** Asks the machines again after an add-on is turned on or off here, so its sections follow. */
export function reloadAddonMachines() {
  appAtomRegistry.set(addonChangesAtom, appAtomRegistry.get(addonChangesAtom) + 1);
}

export function useAddonMachines(reloadKey = 0) {
  const changes = useAtomValue(addonChangesAtom);
  const { loading, machines } = useMachinesJson<AddonListResponse>(
    "/api/mattr/addons",
    reloadKey + changes,
  );
  return {
    loading,
    machines,
    enabled: (id: string) => ({
      loading,
      machines: machines.filter((machine) =>
        machine.value.addons.some((addon) => addon.manifest.id === id && addon.state.enabled),
      ),
    }),
  };
}
