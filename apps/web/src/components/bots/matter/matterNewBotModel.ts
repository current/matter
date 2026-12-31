import { preferredNewBotModel } from "@t3tools/client-runtime/matter/new-bot-models";
import type { MatterNewBotModel } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderModel } from "@t3tools/contracts/server";
import {
  isProviderInstancePickerReady,
  type ProviderInstanceEntry,
} from "../../../providerInstances";

/** An unverified preference must never look like an empty one. */
export function newBotModelPick(
  manual: ModelSelection | null,
  review: MatterNewBotModel | null,
  fallback: ModelSelection | null,
) {
  if (manual) return { selection: manual, revision: null };
  if (!review) return { selection: null, revision: null };
  if (!review.selection) return { selection: fallback, revision: null };
  return { selection: review.selection, revision: review.revision };
}

export function newBotFallbackModel(
  entries: readonly ProviderInstanceEntry[],
  models: ReadonlyMap<ProviderInstanceId, ReadonlyArray<{ slug: string }>>,
  fallback: ModelSelection | null,
): ModelSelection | null {
  const isAvailable = newBotModelAvailability(entries, models);
  const preferred = preferredNewBotModel(
    entries.filter((entry) => entry.enabled).map((entry) => entry.snapshot),
    isAvailable,
  );
  if (preferred || (fallback && isAvailable(fallback))) return preferred ?? fallback;
  // The default can name a provider that isn't set up here. Take one that can run, as the host does.
  const choices = entries.flatMap((entry) =>
    entry.models.map((model) => ({
      isDefault: model.isDefault === true,
      selection: { instanceId: entry.instanceId, model: model.slug },
    })),
  );
  const usable = choices.filter(({ selection }) => isAvailable(selection));
  return (usable.find((choice) => choice.isDefault) ?? usable[0])?.selection ?? fallback;
}

/** Index once per catalog change. The picker checks each row on every search. */
export function newBotModelAvailability(
  entries: readonly ProviderInstanceEntry[],
  models: ReadonlyMap<ProviderInstanceId, ReadonlyArray<{ slug: string }>>,
) {
  const catalog = new Map<ProviderInstanceId, Map<string, ServerProviderModel | null>>();
  for (const entry of entries) {
    const provider = entry.snapshot;
    if (
      !isProviderInstancePickerReady(entry) ||
      !entry.installed ||
      !provider.enabled ||
      provider.auth.status === "unauthenticated" ||
      provider.modelsRetained
    )
      continue;
    const visible = new Set(models.get(entry.instanceId)?.map((item) => item.slug));
    for (const item of provider.updateRequiredModels ?? []) visible.delete(item.slug);
    const account = new Map<string, ServerProviderModel | null>();
    for (const model of entry.models) {
      if (!visible.has(model.slug) || model.isLegacy || model.supportsTextGeneration === false)
        continue;
      const backend =
        model.subProvider && provider.subProviders?.find((item) => item.name === model.subProvider);
      const unavailable =
        model.subProvider && (!backend || backend.unavailableReason !== undefined);
      account.set(model.slug, unavailable || account.has(model.slug) ? null : model);
    }
    catalog.set(entry.instanceId, account);
  }

  return (selection: ModelSelection) => {
    const model = catalog.get(selection.instanceId)?.get(selection.model);
    if (!model) return false;
    const options = selection.options;
    if (!options?.length) return true;
    const descriptors = model.capabilities?.optionDescriptors ?? [];
    return (
      new Set(options.map((item) => item.id)).size === options.length &&
      options.every(({ id, value }) => {
        const descriptor = descriptors.find((item) => item.id === id);
        if (!descriptor) return false;
        return descriptor.type === "boolean"
          ? typeof value === "boolean"
          : typeof value === "string" &&
              descriptor.options.some((item) => item.id === value) &&
              !descriptor.promptInjectedValues?.includes(value);
      })
    );
  };
}
