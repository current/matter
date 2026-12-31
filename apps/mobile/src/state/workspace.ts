import { useAtomValue } from "@effect/atom-react";
import { createEnvironmentShellSummaryAtom } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useMemo } from "react";

import { environmentShell } from "./shell";
import { isEnvironmentShellPending, projectWorkspaceState } from "./workspaceModel";
import { environmentCatalog } from "../connection/catalog";
import { environmentPresentations } from "./presentation";
import { createWorkspaceConnectionAtoms } from "./workspace-connection-atoms";

export const workspaceConnections = createWorkspaceConnectionAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  networkStatusValueAtom: environmentCatalog.networkStatusValueAtom,
  presentationAtom: environmentPresentations.presentationAtom,
});

const environmentShellSummaryAtom = createEnvironmentShellSummaryAtom({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  shellStateValueAtom: environmentShell.stateValueAtom,
  leftOutEnvironmentIdsAtom: workspaceConnections.leftOutEnvironmentIdsAtom,
});

// A disconnected environment's retries also leave its shell synchronizing.
const hasSyncingConnectedEnvironmentAtom = Atom.make((get) =>
  get(workspaceConnections.environmentsAtom).some(
    (environment) =>
      environment.isEnabled &&
      environment.connectionState === "connected" &&
      isEnvironmentShellPending(get(environmentShell.stateValueAtom(environment.environmentId))),
  ),
).pipe(Atom.withLabel("mobile:has-syncing-connected-environment"));

/** Connected machines whose chat list failed to sync, so an empty one says nothing about them. */
const failedShellEnvironmentsAtom = Atom.make((get) =>
  // One string, so a chat changing on any machine doesn't draw the lists that read this again.
  get(workspaceConnections.environmentsAtom)
    .flatMap((environment) => {
      if (!environment.isEnabled || environment.connectionState !== "connected") return [];
      const shell = get(environmentShell.stateValueAtom(environment.environmentId));
      return Option.isSome(shell.error) && !isEnvironmentShellPending(shell)
        ? [environment.environmentId]
        : [];
    })
    .join("\u0000"),
).pipe(Atom.withLabel("mobile:failed-shell-environments"));

export function useFailedShellEnvironments(): ReadonlyArray<EnvironmentId> {
  const key = useAtomValue(failedShellEnvironmentsAtom);
  return useMemo(() => (key === "" ? [] : (key.split("\u0000") as EnvironmentId[])), [key]);
}

export function useHasSyncingConnectedEnvironment() {
  return useAtomValue(hasSyncingConnectedEnvironmentAtom);
}

export function useWorkspaceEnvironments() {
  return useAtomValue(workspaceConnections.environmentsAtom);
}

export function useWorkspaceConnectionState() {
  return useAtomValue(workspaceConnections.stateAtom);
}

export function useConnectionsReady() {
  return useAtomValue(workspaceConnections.isReadyAtom);
}

export const workspaceStateAtom = Atom.make((get) =>
  projectWorkspaceState({
    isReady: get(workspaceConnections.isReadyAtom),
    networkStatus: get(environmentCatalog.networkStatusValueAtom),
    environments: get(workspaceConnections.environmentsAtom),
    shellSummary: get(environmentShellSummaryAtom),
    hasSyncingConnectedEnvironment: get(hasSyncingConnectedEnvironmentAtom),
  }),
).pipe(Atom.withLabel("mobile:workspace-state"));

export function useWorkspaceState() {
  return {
    environments: useWorkspaceEnvironments(),
    state: useAtomValue(workspaceStateAtom),
  };
}
