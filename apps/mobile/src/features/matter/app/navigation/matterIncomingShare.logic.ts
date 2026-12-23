import type { NavigationState } from "@react-navigation/native";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ServerConfig } from "@t3tools/contracts";

import type { IncomingShareDraft } from "../../../sharing/incoming-share-model";
import {
  EMPTY_INCOMING_SHARE_PRESENTATION_STATE,
  transitionIncomingSharePresentation,
} from "../../../sharing/incoming-share-presentation";
import type { ShareImportTarget } from "../../../threads/incomingShareImport";
import type { ChatParams } from "./matterRoutes";

export function hasMatterShellRoute(state: NavigationState | undefined): boolean {
  return state?.routes.some((route) => route.name === "Main") === true;
}

/** True while Home's new-chat composer is the focused screen, with no chat open over or in it. */
export function isMatterNewChatFocused(state: NavigationState | undefined): boolean {
  if (!state) return false;
  const root = state.routes[state.index];
  if (root?.name !== "Main") return false;
  const shell = root.state as NavigationState | undefined;
  if (!shell) return false;
  const tab = shell.routes[shell.index];
  if (tab?.name !== "HomeTab") return false;
  const params = tab.params as { readonly selected?: ChatParams } | undefined;
  return params?.selected === undefined;
}

export function findReservedShareProject(
  pendingShare: IncomingShareDraft | null,
  projects: ReadonlyArray<EnvironmentProject>,
): EnvironmentProject | null {
  const destination = pendingShare?.destination;
  if (!destination) return null;
  return (
    projects.find(
      (project) =>
        project.environmentId === destination.environmentId && project.id === destination.projectId,
    ) ?? null
  );
}

export function resolveMatterShareImportTarget(input: {
  readonly flowKey: string;
  readonly active: boolean;
  readonly pendingShare: IncomingShareDraft | null;
  readonly draftKey: string | null;
  readonly selectedProject: EnvironmentProject | null;
  readonly serverConfig: ServerConfig | null;
  readonly submitting: boolean;
  readonly projects: ReadonlyArray<EnvironmentProject>;
}): ShareImportTarget | null {
  const { active, pendingShare, draftKey, selectedProject, serverConfig, submitting, projects } =
    input;
  if (!active || !pendingShare || !draftKey || !selectedProject || submitting) return null;
  if (
    pendingShare.attachments.some((attachment) => attachment.type === "file") &&
    serverConfig === null
  ) {
    return null;
  }
  const reserved = findReservedShareProject(pendingShare, projects);
  if (
    reserved !== null &&
    (reserved.environmentId !== selectedProject.environmentId || reserved.id !== selectedProject.id)
  ) {
    return null;
  }
  return {
    flowKey: input.flowKey,
    routeKey: input.flowKey,
    draftKey,
    destination: {
      environmentId: String(selectedProject.environmentId),
      projectId: String(selectedProject.id),
    },
    shareId: pendingShare.id,
  };
}

export function createMatterIncomingSharePresenter(deps: {
  readonly isReady: () => boolean;
  readonly getRootState: () => NavigationState | undefined;
  readonly openNewChat: () => void;
}) {
  let presentation = EMPTY_INCOMING_SHARE_PRESENTATION_STATE;
  let latestPendingShareId: string | null = null;

  return {
    reset(): void {
      presentation = EMPTY_INCOMING_SHARE_PRESENTATION_STATE;
      latestPendingShareId = null;
    },
    sync(pendingShareId: string | null = latestPendingShareId): void {
      latestPendingShareId = pendingShareId;
      if (!deps.isReady()) return;
      const state = deps.getRootState();
      if (!hasMatterShellRoute(state)) return;
      const transition = transitionIncomingSharePresentation(presentation, {
        isShareSheetPresented: isMatterNewChatFocused(state),
        pendingShareId,
      });
      presentation = transition.state;
      if (!transition.shareIdToPresent) return;
      deps.openNewChat();
    },
  };
}
