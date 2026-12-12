import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { msg } from "gt-i18n";

import type { EnvironmentProject } from "../state/models.ts";
import { isScratchProject } from "../state/projects.ts";

export const botRoles = [
  { value: "assistant", label: msg("Assistant") },
  { value: "lead", label: msg("Project lead") },
  { value: "inbox", label: msg("Inbox triage") },
  { value: "study", label: msg("Study coach") },
  { value: "research", label: msg("Researcher") },
  { value: "custom", label: msg("Custom") },
] as const;

export type BotRole = (typeof botRoles)[number]["value"];

export const defaultBotInstructions: Record<BotRole, string> = {
  assistant:
    "Help me plan my day, organize notes and draft replies. Ask before making changes or sending anything.",
  lead: "Lead this project. Break work into steps, flag blockers and review results. Ask before making changes or delegating work.",
  inbox:
    "Sort messages I share by urgency. Flag deadlines and draft replies for my review. Never send, archive or delete messages.",
  study:
    "Ask what I want to learn. Quiz me one question at a time, offer hints before answers and revisit what I miss.",
  research:
    "Clarify my question, compare reliable sources and cite each claim. Separate evidence from guesses and flag gaps in access.",
  custom: "",
};

export function newBotProjects(
  projects: readonly EnvironmentProject[],
  environmentId: EnvironmentId | null,
  scratchWorkspaceRoot: string | null | undefined,
) {
  return projects.filter(
    (project) =>
      project.environmentId === environmentId &&
      project.archivedAt == null &&
      !isScratchProject(project, scratchWorkspaceRoot),
  );
}

export function newBotScope(
  role: BotRole,
  projectId: ProjectId | null,
  projects: readonly Pick<EnvironmentProject, "id">[],
  options: {
    readonly scratchWorkspaceRoot: string | null | undefined;
    readonly delegate: boolean;
    readonly browser?: boolean;
  },
) {
  // A bot's project is fixed once its chat exists. Never silently fall back to a scratch chat.
  if (
    projectId === null
      ? role === "lead" || !options.scratchWorkspaceRoot
      : !projects.some((p) => p.id === projectId)
  ) {
    return null;
  }
  return {
    projectId,
    grants: {
      delegate: role === "lead" && options.delegate,
      createBots: false,
      browser: options.browser ?? false,
      messageBots: false,
    },
  };
}
