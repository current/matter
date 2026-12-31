import type { MenuAction } from "@react-native-menu/menu";
import {
  isPickableProjectMember,
  isRepositoryRootProject,
  selectGroupDefaultProject,
} from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { msg } from "gt-react-native";

import { mSource as m } from "gt-react-native";
import { type MessageResolver } from "../../../../i18n/messages";
import { scopedProjectKey } from "../../../../lib/scopedEntities";
import type { HomeProjectScope } from "../../../home/homeThreadList";
import type { IncomingShareDraft } from "../../../sharing/incoming-share-model";
import type { ComposerDraft } from "../../../../state/use-composer-drafts";
import type { ShareImportTarget } from "../../../threads/incomingShareImport";

type WorkspaceMode = "local" | "worktree";

const PROJECT_ACTION_PREFIX = "project:";
export const DRAFT_WORKSPACE_ACTION = {
  local: "workspace:local",
  worktree: "workspace:worktree",
} as const;

const DRAFT_MENU_COPY = {
  project: msg({ context: "composer menu row choosing a new thread's project" })`Project`,
  workspace: msg({
    context: "composer menu row choosing where a new thread runs: local checkout or worktree",
  })`Workspace`,
  local: msg("Local"),
  worktree: msg("Worktree"),
} as const;

/** A + menu action from the draft's project rows, parsed; null for any other action. */
export type DraftProjectAction =
  | { readonly kind: "project"; readonly projectKey: string }
  | { readonly kind: "workspace"; readonly mode: WorkspaceMode };

export function parseDraftProjectAction(actionId: string): DraftProjectAction | null {
  if (actionId === DRAFT_WORKSPACE_ACTION.local) return { kind: "workspace", mode: "local" };
  if (actionId === DRAFT_WORKSPACE_ACTION.worktree) return { kind: "workspace", mode: "worktree" };
  if (!actionId.startsWith(PROJECT_ACTION_PREFIX)) return null;
  const projectKey = actionId.slice(PROJECT_ACTION_PREFIX.length);
  return projectKey.length > 0 ? { kind: "project", projectKey } : null;
}

/** The project's name as the project list shows it: its group's title, else its own. */
export function draftProjectLabel(
  scopes: ReadonlyArray<HomeProjectScope>,
  project: Pick<EnvironmentProject, "environmentId" | "id" | "title">,
): string {
  const scope = scopes.find((candidate) =>
    candidate.projectRefs.some(
      (ref) => ref.environmentId === project.environmentId && ref.projectId === project.id,
    ),
  );
  return scope?.title ?? project.title;
}

/** The saved mobile preferences a Home draft starts from. */
interface DraftProjectPreferences {
  readonly useLastProjectForNewThreads?: boolean | undefined;
  readonly lastThreadProject?:
    | {
        readonly environmentId: string;
        readonly projectId: string;
        readonly picked?: true | undefined;
      }
    | undefined;
}

function lastDraftProject(
  projects: ReadonlyArray<EnvironmentProject>,
  preferences: DraftProjectPreferences | undefined,
): EnvironmentProject | undefined {
  const last = preferences?.lastThreadProject;
  if (last === undefined || preferences?.useLastProjectForNewThreads === false) return undefined;
  return projects.find(
    (project) =>
      project.environmentId === last.environmentId &&
      project.id === last.projectId &&
      isPickableProjectMember(project),
  );
}

/** The project the person last picked for Home's box, once its machine lists it. */
export function pickedHomeProject(
  projects: ReadonlyArray<EnvironmentProject>,
  preferences: DraftProjectPreferences | undefined,
): EnvironmentProject | null {
  if (preferences?.lastThreadProject?.picked !== true) return null;
  return lastDraftProject(projects, preferences) ?? null;
}

/**
 * The project a Home draft starts in: the one last used for a new thread, else the most recently
 * active group's open copy (on a connected machine, a repository root first). Only projects on
 * `environmentId` count when it is set, save one the person picked; scratch projects only when
 * nothing else is open.
 */
export function chooseHomeDraftProject(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  /** Most recently active first. */
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly environmentId: EnvironmentId | null;
  readonly connectedEnvironmentIds: ReadonlySet<EnvironmentId>;
  /** The saved mobile preferences, when loaded. */
  readonly preferences: DraftProjectPreferences | undefined;
  readonly isScratch: (project: EnvironmentProject) => boolean;
}): EnvironmentProject | null {
  const picked = pickedHomeProject(input.projects, input.preferences);
  if (picked) return picked;

  const eligible = (project: EnvironmentProject) =>
    isPickableProjectMember(project) &&
    (input.environmentId === null || project.environmentId === input.environmentId);
  const last = lastDraftProject(input.projects, input.preferences);
  if (last && eligible(last)) return last;

  const rank = (project: EnvironmentProject) =>
    (input.connectedEnvironmentIds.has(project.environmentId) ? 0 : 2) +
    (isRepositoryRootProject(project) ? 0 : 1);
  const pick = (scope: HomeProjectScope) =>
    scope.projects.filter(eligible).sort((left, right) => rank(left) - rank(right))[0];
  const open = input.scopes.filter((scope) => !scope.archived);
  for (const scratch of [false, true]) {
    for (const scope of open) {
      const project = pick(scope);
      if (project && input.isScratch(project) === scratch) return project;
    }
  }
  return null;
}

/**
 * Whether Home's draft moves by itself to `target`. Only one nobody has written in or chosen
 * anything for does: to the project picked before a relaunch once its machine lists it, else off a
 * machine that isn't connected to one that came online.
 */
export function draftFollowsMachine(input: {
  readonly draft: ComposerDraft;
  readonly target: Pick<EnvironmentProject, "environmentId" | "id">;
  /** `target` is the project the person last picked for this box. */
  readonly targetPicked: boolean;
  readonly connectedEnvironmentIds: ReadonlySet<EnvironmentId>;
}): boolean {
  const { draft, target, connectedEnvironmentIds } = input;
  const untouched =
    draft.project !== undefined &&
    draft.project.picked === undefined &&
    draft.project.failed === undefined &&
    draft.text.length === 0 &&
    draft.attachments.length === 0 &&
    draft.context === undefined &&
    draft.modelSelection === undefined &&
    draft.interactionMode === undefined &&
    draft.workspaceSelection === undefined;
  if (!untouched) return false;
  const { environmentId, projectId } = draft.project;
  return input.targetPicked
    ? environmentId !== target.environmentId || projectId !== target.id
    : !connectedEnvironmentIds.has(environmentId) &&
        connectedEnvironmentIds.has(target.environmentId);
}

function projectChoice(
  project: EnvironmentProject,
  title: string,
  isCurrent: boolean,
  disabled: boolean,
): MenuAction {
  return {
    id: `${PROJECT_ACTION_PREFIX}${scopedProjectKey(project.environmentId, project.id)}`,
    title,
    state: isCurrent ? "on" : "off",
    attributes: disabled && !isCurrent ? { disabled: true } : undefined,
  };
}

/**
 * The draft's project and workspace as one inline + menu section. Each project is one row per
 * machine, named as Home names it and opening its root checkout (or the chosen one), in the order
 * of their groups; with several machines each machine is a submenu, as Mail groups mailboxes.
 */
export function buildDraftProjectMenuActions(
  input: {
    readonly scopes: ReadonlyArray<HomeProjectScope>;
    readonly selectedProject: EnvironmentProject | null;
    readonly projectLabel: string;
    /** Machine names by environment, for the per-machine submenus. */
    readonly machineLabels: ReadonlyMap<EnvironmentId, string>;
    readonly workspaceMode: WorkspaceMode;
    readonly canChooseWorkspace: boolean;
    readonly disabled: boolean;
  },
  resolve: MessageResolver = m,
): MenuAction[] {
  const selected = input.selectedProject;
  const byMachine = new Map<EnvironmentId, MenuAction[]>();
  for (const scope of input.scopes) {
    if (scope.archived) continue;
    const open = scope.projects.filter(isPickableProjectMember);
    for (const environmentId of new Set(open.map((project) => project.environmentId))) {
      const members = open.filter((project) => project.environmentId === environmentId);
      const current = members.find(
        (project) =>
          project.environmentId === selected?.environmentId && project.id === selected.id,
      );
      const target = current ?? selectGroupDefaultProject(members)!;
      const choices = byMachine.get(environmentId) ?? [];
      choices.push(projectChoice(target, scope.title, current !== undefined, input.disabled));
      byMachine.set(environmentId, choices);
    }
  }
  const projects: MenuAction[] =
    byMachine.size <= 1
      ? [...byMachine.values()].flat()
      : [...byMachine.entries()].map(([environmentId, choices]) => {
          const isCurrent = selected?.environmentId === environmentId;
          return {
            id: `machine:${environmentId}`,
            title: input.machineLabels.get(environmentId) ?? String(environmentId),
            ...(isCurrent ? { subtitle: input.projectLabel } : {}),
            state: isCurrent ? ("on" as const) : ("off" as const),
            subactions: choices,
          };
        });

  const workspaceDisabled = input.disabled || !input.canChooseWorkspace || selected === null;
  const workspaceChoice = (mode: WorkspaceMode): MenuAction => ({
    id: DRAFT_WORKSPACE_ACTION[mode],
    title: resolve(DRAFT_MENU_COPY[mode]),
    image: mode === "local" ? "folder" : "arrow.triangle.branch",
    state: mode === input.workspaceMode ? "on" : "off",
  });

  return [
    {
      id: "section:project",
      title: "",
      displayInline: true,
      subactions: [
        {
          id: "project",
          title: resolve(DRAFT_MENU_COPY.project),
          subtitle: input.projectLabel,
          image: "folder",
          attributes: input.disabled || projects.length === 0 ? { disabled: true } : undefined,
          subactions: projects,
        },
        {
          id: "workspace",
          title: resolve(DRAFT_MENU_COPY.workspace),
          subtitle: resolve(DRAFT_MENU_COPY[input.workspaceMode]),
          image: "arrow.triangle.branch",
          attributes: workspaceDisabled ? { disabled: true } : undefined,
          subactions: [workspaceChoice("local"), workspaceChoice("worktree")],
        },
      ],
    },
  ];
}

/** The import of `share` into New Chat's draft, or null while the draft can't take it yet. */
export function draftShareImportTarget(input: {
  readonly share: IncomingShareDraft | null;
  readonly flowKey: string;
  readonly draftKey: string | null;
  readonly project: Pick<EnvironmentProject, "environmentId" | "id"> | null;
  readonly serverConfig: ServerConfig | null;
}): ShareImportTarget | null {
  const { share, flowKey, draftKey, project, serverConfig } = input;
  if (share === null || draftKey === null || project === null) return null;
  // Whether a machine takes files is in its config.
  if (serverConfig === null && share.attachments.some((attachment) => attachment.type === "file")) {
    return null;
  }
  if (share.destination && !shareIsReservedFor(share, project)) return null;
  return {
    flowKey,
    // New Chat keeps one draft for good and a share's id is its content's hash, so the time tells
    // the same photo shared again from the one already imported.
    routeKey: `${flowKey}:${share.createdAt}`,
    draftKey,
    destination: { environmentId: project.environmentId, projectId: project.id },
    shareId: share.id,
  };
}

export const shareIsReservedFor = (
  share: IncomingShareDraft,
  project: Pick<EnvironmentProject, "environmentId" | "id">,
) =>
  share.destination?.environmentId === project.environmentId &&
  share.destination.projectId === project.id;
