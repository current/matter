import {
  isReasoningControl,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import {
  newBotProvidersForCwd,
  preferredNewBotModel,
} from "@t3tools/client-runtime/matter/new-bot-models";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MatterNewBotModel } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_VARIANT_CHOICE_ID } from "@t3tools/shared/model";

import { buildModelOptions, type ModelOption } from "../../../../lib/modelOptions";

export function newBotCatalog(
  config: ServerConfig | null,
  projectId: ProjectId | null,
  workspace: string | null,
) {
  const catalog = config
    ? {
        ...config,
        providers: newBotProvidersForCwd(config.providers, workspace, {
          requireBotToolIsolation: projectId === null,
        }),
      }
    : config;
  const choices = buildModelOptions(catalog, null, undefined, projectId).filter((item) => {
    const provider = catalog?.providers.find((p) => p.instanceId === item.selection.instanceId);
    return (
      !item.isLegacy &&
      !item.isUnavailable &&
      !item.isHidden &&
      provider?.enabled &&
      provider.status !== "disabled" &&
      provider.status !== "error" &&
      provider.availability !== "unavailable" &&
      !provider.modelsRetained &&
      !provider.modelsIncomplete &&
      !provider.updateRequiredModels?.some((gated) => gated.slug === item.slug) &&
      !provider.subProviders?.some((sub) => sub.name === item.subtitle && sub.unavailableReason)
    );
  });
  return { catalog, choices };
}

type Catalog = ReturnType<typeof newBotCatalog>;

export function newBotOption({ catalog, choices }: Catalog, selection: ModelSelection) {
  const provider = catalog?.providers.find((p) => p.instanceId === selection.instanceId);
  if (!provider) return null;
  const direct = provider.models.filter((model) => model.slug === selection.model);
  const matches = direct.length
    ? direct
    : provider.models.filter((model) => model.aliases?.includes(selection.model));
  if (matches.length !== 1) return null;
  const choice = choices.find(
    (item) => item.selection.instanceId === selection.instanceId && item.slug === matches[0]?.slug,
  );
  if (!choice) return null;
  const options = selection.options ?? [];
  const descriptors = choice.capabilities?.optionDescriptors ?? [];
  if (
    new Set(options.map((option) => option.id)).size !== options.length ||
    options.some(({ id, value }) => {
      const descriptor = descriptors.find((d) => d.id === id);
      return (
        !descriptor ||
        (descriptor.type === "boolean"
          ? typeof value !== "boolean"
          : !selectableProviderOptionChoices(descriptor).some((item) => item.id === value))
      );
    })
  )
    return null;
  return choice;
}

// A missing review is still loading or failed. Only a confirmed legacy host returns null.
export function resolveNewBotModel(
  catalog: Catalog,
  manual: ModelSelection | null,
  review: MatterNewBotModel | null | undefined,
) {
  const preferred = catalog.catalog
    ? preferredNewBotModel(
        catalog.catalog.providers,
        (candidate) => !!newBotOption(catalog, candidate),
      )
    : null;
  const fallback =
    preferred ??
    (catalog.choices.find((choice) => choice.isDefault) ?? catalog.choices[0])?.selection ??
    null;
  const selection = manual ?? (review === undefined ? null : (review?.selection ?? fallback));
  const option = selection ? newBotOption(catalog, selection) : null;
  const saved = !manual && !!review?.selection;
  const available = !!option && (!saved || review?.available === true);
  return {
    selection,
    option,
    available,
    expectedRevision: saved && available ? review.revision : null,
  };
}

export function newBotEffort(option: ModelOption) {
  const descriptor = option.capabilities?.optionDescriptors?.find(isReasoningControl);
  if (!descriptor) return null;
  const choices =
    descriptor.type === "select"
      ? selectableProviderOptionChoices(descriptor).filter(
          (item) => descriptor.id !== "variant" || item.id !== DEFAULT_VARIANT_CHOICE_ID,
        )
      : [{ id: true }, { id: false }];
  return choices.length ? { id: descriptor.id, choices } : null;
}

export function withNewBotEffort(
  selection: ModelSelection,
  id: string,
  value: string | boolean | null,
): ModelSelection {
  const options = selection.options?.filter((option) => option.id !== id) ?? [];
  if (value !== null) options.push({ id, value });
  return {
    instanceId: selection.instanceId,
    model: selection.model,
    ...(options.length ? { options } : {}),
  };
}
