import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { isRuntimeModeAbove, type RuntimeMode } from "@t3tools/contracts/providerPolicy";

import { scopedProjectKey } from "../../../../lib/scopedEntities";
import { useProjects } from "../../../../state/entities";
import { useComposerDraft } from "../../../../state/use-composer-drafts";
import { newTaskFlowStateAtom } from "../../../threads/new-task-flow-state";
import { useNewTaskProjectDefaults } from "../../../threads/use-new-task-project-defaults";
import { MATTER_HOME_DRAFT_FLOW_KEY } from "./carriedDrafts";

/**
 * The permission Home's draft keeps when it moves to `target`, whose own default allows more than
 * the default Home shows now. Undefined when moving it raises nothing.
 */
export function useHomePermissionLimit(
  target: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId } | null,
): RuntimeMode | undefined {
  const projects = useProjects();
  const flow = useAtomValue(newTaskFlowStateAtom(MATTER_HOME_DRAFT_FLOW_KEY));
  const stamp = useComposerDraft(flow.draftKey).project;
  const homeKey = stamp ? scopedProjectKey(stamp.environmentId, stamp.projectId) : flow.projectKey;
  const targetKey = target && scopedProjectKey(target.environmentId, target.projectId);
  const find = (key: string | null) =>
    projects.find((project) => scopedProjectKey(project.environmentId, project.id) === key) ?? null;
  const home = find(homeKey);
  const shown = useNewTaskProjectDefaults(home).projectSettings.settings.defaultRuntimeMode;
  const next = useNewTaskProjectDefaults(find(targetKey)).projectSettings.settings
    .defaultRuntimeMode;
  return home !== null && isRuntimeModeAbove(next, shown) ? shown : undefined;
}
