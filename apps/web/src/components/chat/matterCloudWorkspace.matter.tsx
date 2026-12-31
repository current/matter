import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  CLAUDE_CLOUD_DRIVER_KIND,
  claudeCloudAccountInstanceId,
  claudeCloudInstanceId,
  isClaudeCodeDriver,
} from "@t3tools/contracts/matterClaudeCloudInstances";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useEffect } from "react";

import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { readEnvironmentProviders, useEnvironmentProviders } from "../../state/environments";
import { CloudMachineIcon } from "../EnvironmentMachineIcon";
import { MenuRadioItem } from "../ui/menu";
import { SelectItem } from "../ui/select";

/**
 * Cloud as the third workspace of a new chat, beside Local and Worktree. A Claude Cloud account is
 * a provider like any other, so picking Cloud here picks the chat's Claude account and model there.
 */
export const MATTER_CLOUD_WORKSPACE_VALUE = "cloud";

const isCloudProvider = (provider: ServerProvider) =>
  provider.driver === CLAUDE_CLOUD_DRIVER_KIND && provider.enabled;

const isCloudInstance = (instanceId: ProviderInstanceId | null | undefined) =>
  instanceId != null && claudeCloudAccountInstanceId(instanceId) !== undefined;

const draftProviders = (draftId: DraftId): ReadonlyArray<ServerProvider> => {
  const environmentId = useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId;
  return environmentId === undefined ? [] : (readEnvironmentProviders(environmentId) ?? []);
};

function shownSelection(draftId: DraftId): ModelSelection | null {
  const draft = useComposerDraftStore.getState().getComposerDraft(draftId);
  return draft?.activeProvider == null
    ? null
    : (draft.modelSelectionByProvider[draft.activeProvider] ?? null);
}

/** The same model on another account, or that account's default when it doesn't offer it. */
function selectionOn(provider: ServerProvider, from: ModelSelection | null): ModelSelection | null {
  if (from !== null && provider.models.some((model) => model.slug === from.model)) {
    return { ...from, instanceId: provider.instanceId };
  }
  const model = provider.models.find((entry) => entry.isDefault === true) ?? provider.models[0];
  return model === undefined ? null : { instanceId: provider.instanceId, model: model.slug };
}

function pick(draftId: DraftId, provider: ServerProvider | undefined): boolean {
  const selection = provider === undefined ? null : selectionOn(provider, shownSelection(draftId));
  if (selection === null) return false;
  useComposerDraftStore
    .getState()
    .setModelSelection(draftId, selection, { explicit: true, replaceOptions: true });
  return true;
}

/** Sets a new chat's workspace to Cloud, as picking it in the under-tray does. */
export function selectMatterCloudWorkspace(draftId: DraftId): boolean {
  const current = shownSelection(draftId)?.instanceId;
  if (isCloudInstance(current)) return true;
  const providers = draftProviders(draftId);
  const cloud = providers.filter(isCloudProvider);
  const onClaude = providers.some(
    ({ instanceId, driver }) => instanceId === current && isClaudeCodeDriver(driver),
  );
  const own =
    onClaude && current !== undefined
      ? cloud.find(({ instanceId }) => instanceId === claudeCloudInstanceId(current))
      : undefined;
  return pick(draftId, own ?? cloud[0]);
}

function leaveMatterCloudWorkspace(draftId: DraftId): void {
  const current = shownSelection(draftId)?.instanceId;
  const account = current === undefined ? undefined : claudeCloudAccountInstanceId(current);
  if (account === undefined) return;
  pick(
    draftId,
    draftProviders(draftId).find(({ instanceId }) => instanceId === account),
  );
}

// Drafts an older Matter kept as Cloud, with the permission level picked for each.
const STORAGE_KEY = "mattr:composer:cloud-drafts:v1";
const isRuntimeMode = Schema.is(RuntimeMode);

function carryCloudDraft(draftId: DraftId): void {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof stored !== "object" || stored === null || !(draftId in stored)) return;
    if (!selectMatterCloudWorkspace(draftId)) return;
    const { [draftId]: entry, ...rest } = stored as Record<string, unknown>;
    const permission: unknown = Reflect.get(Object(entry), "permission");
    if (isRuntimeMode(permission)) {
      useComposerDraftStore.getState().setRuntimeMode(draftId, permission);
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rest));
  } catch {
    // Storage off or unreadable: the draft keeps the workspace it shows.
  }
}

export interface MatterCloudWorkspace {
  /** Cloud is on offer: a new chat on a computer with a Claude Cloud account. */
  readonly offered: boolean;
  readonly selected: boolean;
  /** Takes a workspace pick. True when it was Cloud and nothing else should handle it. */
  readonly choose: (value: string | null) => boolean;
}

export function useMatterCloudWorkspace(draftId: DraftId | null | undefined): MatterCloudWorkspace {
  const environmentId = useComposerDraftStore(
    (store): EnvironmentId | undefined =>
      (draftId == null ? null : store.getDraftSession(draftId))?.environmentId,
  );
  const selected = useComposerDraftStore(
    (store) => draftId != null && isCloudInstance(store.getComposerDraft(draftId)?.activeProvider),
  );
  const providers = useEnvironmentProviders();
  const available =
    environmentId !== undefined &&
    (providers.get(environmentId)?.some((provider) => isCloudProvider(provider)) ?? false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves a draft an older Matter stored as Cloud onto the cloud account once the computer lists it
  useEffect(() => {
    if (available && draftId != null) carryCloudDraft(draftId);
  }, [available, draftId]);
  return {
    offered: draftId != null && (available || selected),
    selected,
    choose: (value) => {
      if (draftId == null) return false;
      if (value === MATTER_CLOUD_WORKSPACE_VALUE) {
        selectMatterCloudWorkspace(draftId);
        return true;
      }
      leaveMatterCloudWorkspace(draftId);
      return false;
    },
  };
}

export function MatterCloudWorkspaceLabel({
  iconClassName,
}: {
  iconClassName?: string | undefined;
}) {
  const gt = useGT();
  return (
    <span className="inline-flex items-center gap-1.5">
      <CloudMachineIcon className={iconClassName ?? "size-3"} />
      {gt({ context: "workspace where a new chat runs: Claude Cloud" })`Cloud`}
    </span>
  );
}

/** The Cloud row of the under-tray's Select. */
export function MatterCloudWorkspaceSelectItem({ offered }: { offered: boolean }) {
  if (!offered) return null;
  return (
    <SelectItem value={MATTER_CLOUD_WORKSPACE_VALUE}>
      <MatterCloudWorkspaceLabel />
    </SelectItem>
  );
}

/** The Cloud row of the narrow under-tray's run-context menu. */
export function MatterCloudWorkspaceRadioItem({ offered }: { offered: boolean }) {
  if (!offered) return null;
  return (
    <MenuRadioItem value={MATTER_CLOUD_WORKSPACE_VALUE} closeOnClick>
      <MatterCloudWorkspaceLabel />
    </MenuRadioItem>
  );
}
