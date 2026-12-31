import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { resolveProjectProviderInstanceEnabled } from "@t3tools/contracts/settings";

import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useProjects } from "../../../../../state/entities";
import {
  changeDraftProject,
  type ScheduledTaskDraft,
} from "../../../../settings/scheduledTaskDraft";

/** The machine's projects, pinned first. The chosen project stays listed after it is archived. */
export function useScheduledTaskProjects(
  environmentId: EnvironmentId | null,
  draft: ScheduledTaskDraft | null,
): ReadonlyArray<EnvironmentProject> {
  return useProjects()
    .filter(
      (project) =>
        project.environmentId === environmentId &&
        (project.archivedAt == null ||
          project.id === draft?.projectId ||
          project.id === draft?.task?.projectId),
    )
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
}

/** Moves the draft to another project, keeping a chosen model only where that project allows it. */
export function draftWithProject(
  current: ScheduledTaskDraft,
  project: EnvironmentProject,
  config: ServerConfig | null,
): ScheduledTaskDraft {
  const keepsExplicitModel =
    current.modelSelectionIsExplicit &&
    (current.modelSelection === null ||
      !config?.settings ||
      resolveProjectProviderInstanceEnabled(
        config.settings,
        project.id,
        current.modelSelection.instanceId,
      ));
  return {
    ...changeDraftProject(current, project.id),
    modelSelection: keepsExplicitModel
      ? current.modelSelection
      : scheduledTaskDefaultModel(config, project),
    modelSelectionIsExplicit: keepsExplicitModel,
  };
}
