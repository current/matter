import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import { AuthOrchestrationReadScope, type EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, AtomRegistry } from "effect/reactivity";
import { fetch as expoFetch } from "expo/fetch";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useEffectEvent, useMemo, useState } from "react";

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
function readableConnection(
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
  const requestKey = `${path}\n${reloadKey}\n${readableKey}`;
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the machines' fork-only HTTP routes
  useEffect(() => {
    const abort = new AbortController();
    const machines = readableMachines();
    void Promise.allSettled(
      machines.map(async (machine) => ({
        environmentId: machine.environmentId,
        label: machine.label,
        value: await fetchMatterJson<T>(machine.prepared, path, abort.signal),
      })),
    ).then((results) => {
      if (abort.signal.aborted) return;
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
    return () => abort.abort();
  }, [path, requestKey]);

  // The previous answer stays on screen while a new one loads.
  return {
    loading: result?.key !== requestKey,
    machines: result?.machines ?? [],
    failed: result?.failed ?? [],
  };
}
