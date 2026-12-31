import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  isProviderAvailable,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts/server";
import { resolveProjectProviderInstanceEnabled } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { supportsBotNativeToolIsolation } from "@t3tools/provider-core/server/botPolicy";
import { ManagedProjectFolders } from "../../project/ManagedProjectFolders.ts";
import { ProviderInstanceRegistry } from "../../provider/ProviderInstanceRegistry.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { MatterBotError } from "./MatterBotStore.ts";

function model(
  provider: ServerProvider,
  models: readonly ServerProviderModel[],
  selection: ModelSelection,
) {
  if (selection.instanceId !== provider.instanceId) return null;
  const exact = models.filter((m) => m.slug === selection.model);
  const choices = exact.length ? exact : models.filter((m) => m.aliases?.includes(selection.model));
  const candidate = choices[0];
  if (
    !candidate ||
    choices.length !== 1 ||
    candidate.isLegacy ||
    candidate.supportsTextGeneration === false ||
    provider.updateRequiredModels?.some((item) => item.slug === candidate.slug) ||
    provider.subProviders?.some(
      (item) => item.name === candidate.subProvider && item.unavailableReason !== undefined,
    )
  )
    return null;
  return candidate;
}

const commonOptions = new Set([
  "reasoningEffort",
  "effort",
  "thought_level",
  "thinking",
  "fastMode",
  "verbosity",
]);

function botModelCatalog(
  providers: readonly ServerProvider[],
  cwd: string,
  selection: ModelSelection,
  policy?: { readonly requireBotToolIsolation?: boolean },
) {
  const matches = providers.filter((item) => item.instanceId === selection.instanceId);
  const provider = matches[0];
  if (
    matches.length !== 1 ||
    !provider ||
    !provider.enabled ||
    !isProviderAvailable(provider) ||
    !provider.installed ||
    provider.modelsRetained ||
    provider.status === "error" ||
    provider.status === "disabled" ||
    provider.auth.status === "unauthenticated" ||
    (policy?.requireBotToolIsolation && provider.supportsBotToolIsolation === false)
  )
    return null;
  const workspace = provider.workspaceSnapshots?.find((item) => item.cwd === cwd);
  if (workspace?.modelsPending) return null;
  const models = workspace?.models ?? provider.models;
  const target = model(provider, models, selection);
  if (!target) return null;
  const options = selection.options ?? [];
  const descriptors = target.capabilities?.optionDescriptors ?? workspace?.optionDescriptors ?? [];
  const valid = options.every(({ id, value }) => {
    const descriptor = descriptors.find((d) => d.id === id);
    return descriptor?.type === "select"
      ? typeof value === "string" &&
          descriptor.options.some((item) => item.id === value) &&
          !descriptor.promptInjectedValues?.includes(value)
      : descriptor?.type === "boolean" && typeof value === "boolean";
  });
  if (!valid || new Set(options.map((o) => o.id)).size !== options.length) return null;

  return {
    canReplace(previous: ModelSelection) {
      const old = model(provider, models, previous);
      if (!old || old.subProvider !== target.subProvider) return false;
      const before = new Map(previous.options?.map((o) => [o.id, o.value]));
      if (before.size !== (previous.options?.length ?? 0)) return false;
      const after = new Map(options.map((o) => [o.id, o.value]));
      // Unknown controls may switch an account, a backend or an agent's permission mode.
      for (const id of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(id) === after.get(id)) continue;
        const a = old.capabilities?.optionDescriptors?.find((o) => o.id === id);
        const b = descriptors.find((o) => o.id === id);
        if (a?.role === "mode" || b?.role === "mode") return false;
        if (!commonOptions.has(id) && (a?.role ?? b?.role) !== "reasoning") return false;
      }
      return true;
    },
  };
}

export const makeBotModelCatalog = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const folders = yield* ManagedProjectFolders;
  const registry = Option.getOrNull(yield* Effect.serviceOption(ProviderRegistry));
  const instances = Option.getOrNull(yield* Effect.serviceOption(ProviderInstanceRegistry));
  const settings = Option.getOrNull(yield* Effect.serviceOption(ServerSettingsService));
  return Effect.fn("MatterBotModels.catalog")(function* (
    projectId: ProjectId | null,
    selection: ModelSelection,
  ) {
    if (!registry || !settings) return null;
    const fail = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
    // New Bot can open before the host has a scratch project. Looking at a preference
    // must not create one. Once it exists, honor its provider overrides as usual.
    const scratch = projectId === null ? Option.getOrNull(yield* folders.scratchRoot) : null;
    if (!projectId && !scratch) return null;
    const [project] = yield* sql<{
      id: ProjectId;
      root: string;
      archived_at: string | null;
    }>`SELECT project_id AS id, workspace_root AS root, archived_at FROM projection_projects
      WHERE ${projectId === null ? sql`workspace_root = ${scratch}` : sql`project_id = ${projectId}`}
        AND deleted_at IS NULL`.pipe(Effect.mapError(fail));
    const root = project?.root ?? scratch;
    if (!root || project?.archived_at) return null;
    const config = yield* settings.getSettings.pipe(Effect.mapError(fail));
    if (!resolveProjectProviderInstanceEnabled(config, project?.id ?? null, selection.instanceId))
      return null;
    const requireBotToolIsolation = projectId === null;
    if (requireBotToolIsolation && instances) {
      const live = yield* instances.getInstance(selection.instanceId);
      if (
        live &&
        !supportsBotNativeToolIsolation(live.orchestrationAdapter?.botNativeToolIsolation)
      )
        return null;
    }
    const providers = yield* registry.getProviders;
    const instance = providers.find((entry) => entry.instanceId === selection.instanceId);
    const known = new Set(instance?.workspaceSnapshots?.map((item) => item.cwd));
    const catalogOptions = { requireBotToolIsolation };
    const fallback = botModelCatalog(providers, root, selection, catalogOptions);
    return (cwd: string | null) =>
      cwd && known.has(cwd) ? botModelCatalog(providers, cwd, selection, catalogOptions) : fallback;
  });
});
