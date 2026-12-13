import { describeSavedModel } from "@t3tools/client-runtime/model-traits";
import type { ModelSelection, ServerConfig } from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { useGT } from "gt-react-native";

import { TaskMenuRow } from "../tasks/TaskMenuRow";
import { MRow } from "../ui/MList";
import { MatterColors } from "../ui/tokens";
import { newBotEffort, newBotOption, withNewBotEffort } from "./newBotModel.logic";
import type { useNewBotModel } from "./useNewBotModel";

function accountName(config: ServerConfig | null, selection: ModelSelection) {
  const { instanceId } = selection;
  const provider = config?.providers.find((item) => item.instanceId === instanceId);
  const name = provider?.displayName || instanceId;
  return config?.providers.some(
    (other) => other.instanceId !== instanceId && (other.displayName || other.instanceId) === name,
  )
    ? `${name} (${instanceId})`
    : name;
}

function describe(
  selection: ModelSelection,
  config: ServerConfig | null,
  gt: ReturnType<typeof useGT>,
) {
  const provider = config?.providers.find((item) => item.instanceId === selection.instanceId);
  const { name, effort, options } = describeSavedModel(selection, provider?.models);
  const details = options.map(({ name, value }) => {
    const setting = typeof value === "boolean" ? (value ? gt`On` : gt`Off`) : value;
    return gt`${{ name }} ${{ setting }}`;
  });
  return [name, effort, ...details, accountName(config, selection)].filter(Boolean).join(" · ");
}

// Return individual rows so the placement section can align their native separators.
export function useNewBotModelRows(
  model: ReturnType<typeof useNewBotModel>,
  host: string,
  disabled: boolean,
) {
  const gt = useGT();
  const { choices, option, catalog, review, selection, manual, available, select } = model;
  const saved = review?.selection;
  const savedUnavailable = saved && (!review?.available || !newBotOption(model, saved));
  const savedLabel = saved ? describe(saved, catalog, gt) : "";
  const legacy = review === null;
  const models = choices.map((item) => ({
    value: item.key,
    label: legacy
      ? item.label
      : [item.label, item.subtitle, accountName(catalog, item.selection)]
          .filter(Boolean)
          .join(" · "),
    description: legacy ? item.providerLabel : undefined,
  }));
  const useSaved = !!saved && !savedUnavailable && !manual;
  if (saved && !savedUnavailable) {
    models.unshift({ value: "saved", label: savedLabel, description: gt`Default for new bots` });
  }
  if (!available) {
    models.unshift({
      value: "",
      label:
        selection && manual
          ? gt`Unavailable`
          : review && !choices.length
            ? gt`No models available`
            : gt`Choose…`,
      description: undefined,
    });
  }
  const locked = disabled || model.writing || !model.online;
  const effort = option && review && available ? newBotEffort(option) : null;
  const effortValues = effort?.choices.map((choice) => ({
    value: String(choice.id),
    label: "label" in choice ? choice.label : choice.id ? gt`On` : gt`Off`,
  }));
  const canSet =
    review && selection && available && (!saved || !modelSelectionsEqual(saved, selection));
  return [
    <TaskMenuRow
      key={JSON.stringify([host, models.map((item) => item.value)])}
      title={gt`Model`}
      icon={{ name: "cpu", tile: MatterColors.indigo }}
      choices={models}
      selected={useSaved ? "saved" : available ? (option?.key ?? "") : ""}
      disabled={locked || !choices.length}
      onSelect={(key) => {
        if (key === "saved") select(null);
        else {
          const item = choices.find((item) => item.key === key);
          if (item) select(item.selection);
        }
      }}
    />,
    effort && effortValues && selection ? (
      <TaskMenuRow
        key={JSON.stringify([host, review?.projectId, option?.key, effort.id, effortValues])}
        title={gt({ context: "model reasoning effort" })`Effort`}
        icon={{ name: "brain", tile: MatterColors.orange }}
        choices={[{ value: "", label: gt`Default` }, ...effortValues]}
        selected={String(selection.options?.find((item) => item.id === effort.id)?.value ?? "")}
        disabled={locked}
        onSelect={(key) => {
          const choice = effort.choices.find((item) => String(item.id) === key);
          if (choice || key === "")
            select(withNewBotEffort(selection, effort.id, choice?.id ?? null));
        }}
      />
    ) : null,
    !model.online ? (
      <MRow
        key="offline"
        title={gt`Model Unavailable`}
        subtitle={gt`Connect with permission to read and operate bots.`}
      />
    ) : model.failed ? (
      <MRow
        key="reload"
        title={gt`Reload Default`}
        subtitle={gt`Couldn’t check the default on ${{ host }}.`}
        action
        disabled={disabled}
        accessory="none"
        onPress={model.retry}
      />
    ) : review === undefined ? (
      <MRow key="loading" title={gt`Checking default…`} accessory="spinner" />
    ) : null,
    manual && !available ? (
      <MRow
        key="missing"
        title={gt`Choose another model`}
        subtitle={describe(manual, catalog, gt)}
      />
    ) : null,
    canSet ? (
      <MRow
        key="set"
        title={gt`Use for New Bots`}
        subtitle={
          selection.options?.some(({ id }) => id !== effort?.id)
            ? describe(selection, catalog, gt)
            : null
        }
        action
        disabled={locked}
        accessory="none"
        onPress={() => model.confirm(selection, describe(selection, catalog, gt))}
      />
    ) : null,
    saved ? (
      <MRow
        key="clear"
        title={gt`Clear Default`}
        action
        disabled={locked}
        accessory="none"
        subtitle={
          savedUnavailable
            ? gt`Unavailable on ${{ host }} · ${{ model: savedLabel }}. Choose another model or clear this default.`
            : gt`New bots on ${{ host }} · ${{ model: savedLabel }}`
        }
        onPress={() => model.confirm(null, savedLabel)}
      />
    ) : null,
  ];
}
