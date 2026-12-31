import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  MatterBotGrants,
  matterBotMainThreadId,
  type MatterBot,
  type MatterBotCreateRequest,
  type MatterCreateWithDefault,
  type MatterCreatedWithDefault,
  type MatterNewBotModel,
  type MatterNewBotModelReview,
  type MatterSetNewBotModel,
} from "@t3tools/contracts/matterNativeBots";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { isProviderAvailable, type ServerProvider } from "@t3tools/contracts/server";
import { createModelSelection, modelSelectionsEqual } from "@t3tools/shared/model";
import * as Equal from "effect/Equal";

import { isReasoningSelect, selectableProviderOptionChoices } from "../modelTraits.ts";
import type { EnvironmentProject } from "../state/models.ts";
import { isScratchProject } from "../state/projects.ts";

const PREFERRED_NEW_BOT_DRIVER = "antigravity";
const PREFERRED_NEW_BOT_MODEL = "gemini-helium";
const PREFERRED_NEW_BOT_THINKING_LEVEL = "medium";

/**
 * Default model preference for new Matter Bots when no explicit user override is saved:
 * prefer an available Antigravity `gemini-helium` instance (at `medium` thinking when
 * supported), returning `null` so callers fall back to their existing default otherwise.
 */
export function preferredNewBotModel(
  providers: readonly ServerProvider[],
  isAvailable?: (selection: ModelSelection) => boolean,
): ModelSelection | null {
  for (const provider of providers) {
    if (
      provider.driver !== PREFERRED_NEW_BOT_DRIVER ||
      !provider.enabled ||
      !provider.installed ||
      provider.status === "disabled" ||
      provider.status === "error" ||
      !isProviderAvailable(provider) ||
      provider.auth.status === "unauthenticated" ||
      provider.modelsRetained ||
      provider.modelsIncomplete
    ) {
      continue;
    }
    const direct = provider.models.filter((model) => model.slug === PREFERRED_NEW_BOT_MODEL);
    const matches = direct.length
      ? direct
      : provider.models.filter((model) => model.aliases?.includes(PREFERRED_NEW_BOT_MODEL));
    if (matches.length !== 1) continue;
    const model = matches[0]!;
    if (
      model.isLegacy ||
      model.supportsTextGeneration === false ||
      provider.updateRequiredModels?.some((item) => item.slug === model.slug) ||
      (model.subProvider &&
        !provider.subProviders?.some(
          (sub) => sub.name === model.subProvider && sub.unavailableReason === undefined,
        ))
    ) {
      continue;
    }
    const reasoning = model.capabilities?.optionDescriptors?.find(isReasoningSelect);
    const medium =
      reasoning &&
      selectableProviderOptionChoices(reasoning).some(
        (choice) => choice.id === PREFERRED_NEW_BOT_THINKING_LEVEL,
      )
        ? [{ id: reasoning.id, value: PREFERRED_NEW_BOT_THINKING_LEVEL }]
        : undefined;
    const selection: ModelSelection = {
      instanceId: provider.instanceId,
      model: model.slug,
      ...(medium ? { options: medium } : {}),
    };
    if (isAvailable && !isAvailable(selection)) continue;
    return selection;
  }
  return null;
}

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

/**
 * Pick a bot's next model selection: re-picking the same model keeps its options;
 * switching models keeps only non-mode options valid on the target model's descriptors.
 */
export function switchBotModelSelection(
  current: ModelSelection | null | undefined,
  nextInstanceId: ProviderInstanceId,
  nextModel: string,
  nextDescriptors?: ReadonlyArray<ProviderOptionDescriptor>,
): ModelSelection {
  if (current?.instanceId === nextInstanceId && current.model === nextModel) {
    return createModelSelection(nextInstanceId, nextModel, current.options);
  }
  const kept =
    current?.options?.filter(({ id, value }) => {
      const descriptor = nextDescriptors?.find((item) => item.id === id);
      if (!descriptor || descriptor.role === "mode") return false;
      return descriptor.type === "boolean"
        ? typeof value === "boolean"
        : typeof value === "string" &&
            selectableProviderOptionChoices(descriptor).some((choice) => choice.id === value);
    }) ?? [];
  return createModelSelection(nextInstanceId, nextModel, kept);
}

/** Decide whether a bot model/effort change needs account confirmation, an immediate save, or nothing. */
export function botModelSelectionAction(
  bot: Pick<MatterBot, "providerInstanceId" | "model" | "options">,
  next: ModelSelection,
): "confirm-account" | "save" | "none" {
  if (next.instanceId !== bot.providerInstanceId) return "confirm-account";
  const current = createModelSelection(bot.providerInstanceId, bot.model, bot.options);
  return modelSelectionsEqual(next, current) ? "none" : "save";
}
