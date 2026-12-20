import {
  MatterBotGrants,
  matterBotMainThreadId,
  type EnvironmentId,
  type MatterBot,
  type MatterBotCreateRequest,
  type MatterCreateWithDefault,
  type MatterCreatedWithDefault,
  type MatterNewBotModel,
  type MatterNewBotModelReview,
  type MatterSetNewBotModel,
  type ProjectId,
  type ServerProvider,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Equal from "effect/Equal";

import type { EnvironmentProject } from "../state/models.ts";
import { isScratchProject } from "../state/projects.ts";

// No Project is sent as null. Its catalog can already have project-specific provider rules.
export function newBotCatalogProject(
  projects: readonly EnvironmentProject[],
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
  cwd: string | null | undefined,
) {
  if (projectId !== null || !cwd) return projectId;
  return (
    projects.find(
      (p) => p.environmentId === environmentId && p.archivedAt == null && isScratchProject(p, cwd),
    )?.id ?? null
  );
}

export function newBotProvidersForCwd(
  providers: readonly ServerProvider[],
  cwd: string | null | undefined,
  options?: { readonly requireBotToolIsolation?: boolean },
): readonly ServerProvider[] {
  const requireIsolation = options?.requireBotToolIsolation === true;
  if (!cwd && !requireIsolation) return providers;
  const result: ServerProvider[] = [];
  for (const provider of providers) {
    if (requireIsolation && provider.supportsBotToolIsolation === false) continue;
    if (!cwd) {
      result.push(provider);
      continue;
    }
    const workspace = provider.workspaceSnapshots?.find((entry) => entry.cwd === cwd);
    if (workspace?.modelsPending) continue;
    if (!workspace) {
      result.push(provider);
      continue;
    }
    const models = workspace.models ?? provider.models;
    const defaults = workspace.optionDescriptors;
    result.push({
      ...provider,
      models: !defaults
        ? models
        : models.map((model) =>
            model.capabilities?.optionDescriptors
              ? model
              : {
                  ...model,
                  capabilities: { ...model.capabilities, optionDescriptors: defaults },
                },
          ),
    });
  }
  return result.every((provider, index) => providers[index] === provider) &&
    result.length === providers.length
    ? providers
    : result;
}

const grantKeys = Object.keys(MatterBotGrants.fields) as (keyof MatterBotGrants)[];
const defaultNewBotGrants: MatterBotGrants = {
  delegate: false,
  createBots: false,
  browser: true,
  messageBots: false,
};
export function matchesNewBot(input: MatterBotCreateRequest, bot: MatterBot) {
  const expectedGrants = input.grants ?? defaultNewBotGrants;
  return (
    bot.createdBy === "user" &&
    bot.archivedAt === null &&
    bot.enabled === (input.enabled ?? true) &&
    (bot.mainThreadId === null || bot.mainThreadId === matterBotMainThreadId(bot.id)) &&
    bot.name === input.name &&
    bot.rolePrompt === input.rolePrompt &&
    Equal.equals(bot.avatar, input.avatar) &&
    bot.projectId === (input.projectId ?? null) &&
    grantKeys.every((key) => (bot.grants[key] === true) === (expectedGrants[key] === true)) &&
    modelSelectionsEqual(
      { instanceId: input.providerInstanceId, model: input.model, options: input.options ?? [] },
      { instanceId: bot.providerInstanceId, model: bot.model, options: bot.options },
    )
  );
}

export function matchesNewBotReview(request: MatterNewBotModelReview, response: MatterNewBotModel) {
  return (
    response.environmentId === request.environmentId &&
    response.projectId === request.projectId &&
    (response.selection !== null || response.available)
  );
}

export function matchesNewBotPreference(
  request: MatterSetNewBotModel,
  response: MatterNewBotModel,
) {
  return (
    matchesNewBotReview(request, response) &&
    response.available &&
    response.revision === request.expectedRevision + 1 &&
    (request.selection === null
      ? response.selection === null
      : response.selection !== null && modelSelectionsEqual(request.selection, response.selection))
  );
}

export function matchesDefaultCreation(
  request: MatterCreateWithDefault,
  response: MatterCreatedWithDefault,
) {
  return (
    response.environmentId === request.environmentId &&
    response.revision === request.expectedRevision &&
    matchesNewBot(request.bot, response.bot)
  );
}
