import { describeSavedModel } from "@t3tools/client-runtime/model-traits";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterNewBotModel } from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { createModelSelection, modelSelectionsEqual } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { type getCustomModelOptionsByInstance, selectsPlanAgent } from "../../../modelSelection";
import type { ProviderInstanceEntry } from "../../../providerInstances";
import { ProviderModelPicker } from "../../chat/ProviderModelPicker";
import { TraitsPicker } from "../../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../../settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";

export function MatterNewBotModelField({
  environmentId,
  host,
  workspaceCwd,
  entries,
  models,
  selection,
  review,
  manual,
  available,
  isAvailable,
  loading,
  disabled,
  onChange,
  onRetry,
  onSave,
}: {
  environmentId: EnvironmentId;
  host: string;
  workspaceCwd: string | null;
  entries: readonly ProviderInstanceEntry[];
  models: ReturnType<typeof getCustomModelOptionsByInstance>;
  selection: ModelSelection | null;
  review: MatterNewBotModel | null;
  manual: boolean;
  available: boolean;
  isAvailable: (selection: ModelSelection) => boolean;
  loading: boolean;
  disabled: boolean;
  onChange: (selection: ModelSelection | null) => void;
  onRetry: () => void;
  onSave: (selection: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const [confirm, setConfirm] = useState<{ action: "set" | "clear"; identity: string } | null>(
    null,
  );
  const describe = (pick: ModelSelection, includeModel = true) => {
    const provider = entries.find((item) => item.instanceId === pick.instanceId);
    const account =
      provider &&
      entries.some((other) => other !== provider && other.displayName === provider.displayName)
        ? `${provider.displayName} (${pick.instanceId})`
        : provider?.displayName || pick.instanceId;
    const { name, effort, options } = describeSavedModel(pick, provider?.models);
    const details = options.map(({ name, value }) => {
      const setting = typeof value === "boolean" ? (value ? gt`On` : gt`Off`) : value;
      return gt`${{ name }} ${{ setting }}`;
    });
    const level =
      effort &&
      (effort === "xhigh" ? gt`Extra High` : effort.charAt(0).toUpperCase() + effort.slice(1));
    return [account, includeModel && name, level, ...details].filter(Boolean).join(" · ");
  };
  const saved = review?.selection;
  const savedLabel = saved && describe(saved);
  const savedAvailable = saved && review?.available && isAvailable(saved);
  const canSet =
    review && available && selection && (!saved || !modelSelectionsEqual(selection, saved));
  const identity = JSON.stringify([
    host,
    review?.revision,
    saved,
    savedLabel,
    selection,
    selection && describe(selection),
  ]);
  const clearing = confirm?.action === "clear";
  const target =
    confirm?.identity === identity ? (clearing ? saved : canSet ? selection : null) : null;
  const active =
    available && selection
      ? entries.find((item) => item.instanceId === selection.instanceId)
      : null;
  const instanceId = active?.instanceId ?? entries.find((item) => item.enabled)?.instanceId;
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-1 pe-2">
        {instanceId ? (
          <div data-mns-pickers="" className="flex min-w-0 flex-wrap items-center gap-1.5">
            <ProviderModelPicker
              environmentId={environmentId}
              workspaceCwd={workspaceCwd}
              activeInstanceId={instanceId}
              model={active && selection ? selection.model : ""}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={models}
              isComposerOwned={false}
              disabled={disabled}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              {...(active && selection
                ? { triggerDetail: describe(selection, false) }
                : { triggerLabel: gt`Choose model` })}
              getModelDisabledReason={(instanceId, model) =>
                isAvailable({ instanceId, model }) ? null : gt`Unavailable for this bot`
              }
              onInstanceModelChange={(id, model) => onChange(createModelSelection(id, model))}
            />
            {active && selection ? (
              <TraitsPicker
                instanceId={active.instanceId}
                provider={active.driverKind}
                models={active.models}
                model={selection.model}
                modelOptions={selection.options ?? []}
                allowPromptInjectedEffort={false}
                includePlanAgent={selectsPlanAgent(selection.options)}
                disabled={disabled}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                onModelOptionsChange={(options) =>
                  onChange(createModelSelection(active.instanceId, selection.model, options))
                }
              />
            ) : null}
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">{gt`No providers available`}</span>
        )}
        {canSet ? (
          <div className="ms-auto">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled}
              title={gt`Set the default for new bots on ${{ host }}`}
              onClick={() => setConfirm({ action: "set", identity })}
            >
              <T>Set as default…</T>
            </Button>
          </div>
        ) : null}
      </div>
      {!review ? (
        <div className="flex flex-wrap items-center gap-2 pe-2">
          <span role="status" className="text-xs text-muted-foreground">
            {loading ? gt`Checking default…` : gt`Couldn’t verify the default for new bots.`}
          </span>
          {!loading && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={onRetry}
            >{gt`Retry`}</Button>
          )}
        </div>
      ) : saved && savedLabel ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1 pe-2">
          <span
            role="status"
            className="min-w-0 flex-1 basis-40 text-xs wrap-anywhere text-muted-foreground"
          >
            {!savedAvailable
              ? gt`Unavailable default · ${{ model: savedLabel }}`
              : manual
                ? gt`Default · ${{ model: savedLabel }}`
                : gt`Default for new bots on this machine`}
          </span>
          {manual && savedAvailable ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={() => onChange(null)}
            >{gt`Use default`}</Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={() => setConfirm({ action: "clear", identity })}
          >{gt`Clear default…`}</Button>
        </div>
      ) : null}
      {selection && !available && (manual || !saved) ? (
        <p
          role="status"
          className="pe-2 text-xs wrap-anywhere text-muted-foreground"
        >{gt`Unavailable · ${{ model: describe(selection) }}`}</p>
      ) : null}
      {target && !disabled ? (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirm(null);
          }}
        >
          <AlertDialogPopup data-matter-alert="">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {clearing
                  ? gt`Clear the default for new bots on ${{ host }}?`
                  : gt`Set the default for new bots on ${{ host }}?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {clearing
                  ? gt`New bots will stop using ${{ model: describe(target) }} as their default. Existing bots and chats stay unchanged.`
                  : gt`New bots will use ${{ model: describe(target) }} unless you choose another model. Existing bots and chats stay unchanged.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose
                render={<Button type="button" variant="outline" size="sm-multiline" />}
              >
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                type="button"
                size="sm-multiline"
                onClick={() => {
                  setConfirm(null);
                  onSave(clearing ? null : target);
                }}
              >
                {clearing ? gt`Clear default` : gt`Set default`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      ) : null}
    </>
  );
}
