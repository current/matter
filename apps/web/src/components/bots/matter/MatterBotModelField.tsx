import { useAtomValue } from "@effect/atom-react";
import {
  newBotCatalogProject,
  newBotProvidersForCwd,
  switchBotModelSelection,
} from "@t3tools/client-runtime/matter/new-bot-models";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection } from "@t3tools/shared/model";

import { useEnvironmentSettings } from "../../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../../modelSelection";
import { providerInstanceEntriesFor } from "../../../providerInstances";
import { useProjects } from "../../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../../state/server";
import { ProviderModelPicker } from "../../chat/ProviderModelPicker";
import { TraitsPicker } from "../../chat/TraitsPicker";
import { getTriggerDisplayModelName } from "../../chat/providerIconUtils";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../../settings/settingsLayout";
import { newBotFallbackModel } from "./matterNewBotModel";

/** The account and model a bot runs on, on its host environment. */
export function useMatterBotModelChoices(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
  workspaceCwd?: string | null,
) {
  const settings = useEnvironmentSettings(environmentId);
  const snapshots =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const projects = useProjects();
  const forProject = (id: ProjectId | null, cwd?: string | null) => {
    const providers = newBotProvidersForCwd(snapshots, cwd, {
      requireBotToolIsolation: id === null,
    });
    const catalogId = newBotCatalogProject(projects, environmentId, id, cwd);
    return { providers, entries: providerInstanceEntriesFor(providers, settings, catalogId) };
  };
  const project =
    projects.find((p) => p.environmentId === environmentId && p.id === projectId) ?? null;
  const { providers, entries } = forProject(projectId, workspaceCwd);
  const models = getCustomModelOptionsByInstance(settings, providers);
  return {
    forProject,
    settings,
    providers,
    entries,
    fallback: newBotFallbackModel(
      entries,
      models,
      scheduledTaskDefaultModel({ settings, providers }, project),
    ),
  };
}

export function MatterBotModelField({
  environmentId,
  projectId,
  value,
  disabled,
  onChange,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  value: ModelSelection | null;
  disabled?: boolean;
  onChange: (selection: ModelSelection) => void;
}) {
  const { settings, providers, entries, fallback } = useMatterBotModelChoices(
    environmentId,
    projectId,
  );
  const shown =
    value && entries.some((entry) => entry.instanceId === value.instanceId) ? value : fallback;
  const instanceId = shown?.instanceId ?? entries[0]?.instanceId;
  if (!instanceId) return null;
  const model = shown?.model ?? "";
  const active = entries.find((entry) => entry.instanceId === instanceId) ?? null;
  return (
    <div data-mns-pickers="" className="flex flex-wrap items-center gap-1.5">
      <ProviderModelPicker
        environmentId={environmentId}
        activeInstanceId={instanceId}
        model={model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={getCustomModelOptionsByInstance(
          settings,
          providers,
          instanceId,
          model,
        )}
        isComposerOwned={false}
        disabled={disabled ?? false}
        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
        onInstanceModelChange={(nextInstance, nextModel) => {
          const nextEntry = entries.find((entry) => entry.instanceId === nextInstance);
          const nextModelInfo = nextEntry?.models.find((candidate) => candidate.slug === nextModel);
          onChange(
            switchBotModelSelection(
              shown,
              nextInstance,
              nextModel,
              nextModelInfo?.capabilities?.optionDescriptors,
            ),
          );
        }}
      />
      {active && model ? (
        <TraitsPicker
          instanceId={active.instanceId}
          provider={active.driverKind}
          models={active.models}
          model={model}
          modelOptions={shown?.options ?? []}
          allowPromptInjectedEffort={false}
          includePlanAgent={selectsPlanAgent(shown?.options)}
          disabled={disabled ?? false}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onModelOptionsChange={(options) =>
            onChange(createModelSelection(active.instanceId, model, options))
          }
        />
      ) : null}
    </div>
  );
}

/** "Claude · Opus 5.5": the account and model a bot runs on, as the model picker names them. */
export function useMatterBotModelLabel(
  environmentId: EnvironmentId | null,
  bot: Pick<MatterBot, "providerInstanceId" | "model" | "projectId"> | null,
): string | null {
  const settings = useEnvironmentSettings(environmentId ?? ("" as EnvironmentId));
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId ?? ("" as EnvironmentId))) ??
    EMPTY_SERVER_PROVIDERS;
  if (!bot) return null;
  const entry = providerInstanceEntriesFor(providers, settings, bot.projectId).find(
    (candidate) => candidate.instanceId === bot.providerInstanceId,
  );
  if (!entry) return bot.model;
  const model = entry.models.find((candidate) => candidate.slug === bot.model);
  const name = model ? getTriggerDisplayModelName(model, entry.driverKind) : bot.model;
  return `${entry.displayName} · ${name}`;
}
