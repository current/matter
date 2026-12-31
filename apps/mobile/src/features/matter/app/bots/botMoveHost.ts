import { confirmedSession } from "@t3tools/client-runtime/state/session";
import { useAtomValue } from "@effect/atom-react";
import { newBotProjects } from "@t3tools/client-runtime/matter/bot-presets";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Equal from "effect/Equal";
import * as Atom from "effect/reactivity/Atom";

import { useDeadlinePassed } from "../../../../lib/clock";
import { buildModelOptions, serverConfigForCwd } from "../../../../lib/modelOptions";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentPresentations } from "../../../../state/presentation";
import { environmentProjects } from "../../../../state/projects";
import { environmentSession, sessionHasScope } from "../../../../state/session";
import { serverEnvironment } from "../../../../state/server";
import { environmentShell } from "../../../../state/shell";

const connection = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const host = get(environmentPresentations.presentationAtom(id));
    const result = get(environmentSession.sessionStateAtom(id));
    const session = confirmedSession(result);
    const prepared = get(environmentSession.preparedConnectionValueAtom(id));
    if (
      !host?.entry.enabled ||
      host.connection.phase !== "connected" ||
      get(environmentShell.stateValueAtom(id)).status !== "live" ||
      !session?.sessionId ||
      !sessionHasScope(result, AuthOrchestrationReadScope) ||
      !sessionHasScope(result, AuthOrchestrationOperateScope) ||
      prepared._tag !== "Some" ||
      prepared.value.environmentId !== id ||
      !prepared.value.httpBaseUrl
    )
      return null;
    return {
      id,
      session: session.sessionId,
      baseUrl: prepared.value.httpBaseUrl,
      expires: session.expiresAt?.epochMilliseconds ?? null,
    };
  }),
);

export function useMoveConnection(id: EnvironmentId) {
  const value = useAtomValue(connection(id));
  const expired = useDeadlinePassed(value?.expires ?? null);
  return expired ? null : value;
}

export type MoveConnection = NonNullable<ReturnType<typeof useMoveConnection>>;

export function hasMoveConnection(expected: MoveConnection) {
  const current = appAtomRegistry.get(connection(expected.id));
  return (
    current !== null &&
    current.session === expected.session &&
    current.baseUrl === expected.baseUrl &&
    (current.expires === null || current.expires > Date.now())
  );
}

export type Placement = {
  projectId: ProjectId | null;
  scratchId: ProjectId | null;
  selection: ModelSelection;
};

export function movePlacementChoices(
  id: EnvironmentId,
  projectId: ProjectId | null,
  config: Parameters<typeof buildModelOptions>[0],
  projects: Parameters<typeof newBotProjects>[0],
) {
  const scratch = config?.scratchWorkspaceRoot;
  const scratchId =
    projects.find((p) => p.environmentId === id && !p.archivedAt && isScratchProject(p, scratch))
      ?.id ?? null;
  const candidates = newBotProjects(projects, id, scratch);
  const workspace =
    projectId === null ? scratch : candidates.find((p) => p.id === projectId)?.workspaceRoot;
  const catalog = serverConfigForCwd(config, workspace ?? null);
  const models = buildModelOptions(catalog, null, undefined, projectId).filter((model) => {
    if (model.isUnavailable || model.isHidden || model.isLegacy) return false;
    const provider = catalog?.providers.find((p) => p.instanceId === model.selection.instanceId);
    return (
      provider?.enabled &&
      provider.installed &&
      provider.auth.status !== "unauthenticated" &&
      provider.availability !== "unavailable" &&
      provider.status !== "disabled" &&
      provider.status !== "error" &&
      !provider.updateRequiredModels?.some((item) => item.slug === model.slug) &&
      !provider.subProviders?.some(
        (item) => item.name === model.subtitle && item.unavailableReason !== undefined,
      )
    );
  });
  return { projects: candidates, models, scratchId, allowScratch: !!scratch };
}

// During the move read the current host state, even between a provider change and a render.
export function placementCurrent(id: EnvironmentId, placement: Placement) {
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(id));
  const live = movePlacementChoices(
    id,
    placement.projectId,
    config,
    appAtomRegistry.get(environmentProjects.projectsAtom),
  );
  if (
    placement.projectId === null
      ? !live.allowScratch ||
        // Creating the copy also creates a missing Scratch project.
        (placement.scratchId !== null && live.scratchId !== placement.scratchId)
      : !live.projects.some((p) => p.id === placement.projectId)
  )
    return false;
  return live.models.some((m) => Equal.equals(m.selection, placement.selection));
}
