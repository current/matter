import {
  CLAUDE_CLOUD_ADDON_ID,
  CLAUDE_CLOUD_DEFAULT_PERMISSION_LEVEL,
  ClaudeCloudEffort,
  type ModelSelection,
  type ProjectId,
  ProviderDriverKind,
  type RuntimeMode,
} from "@t3tools/contracts";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CloudMachineIcon } from "../EnvironmentMachineIcon";
import { type ComponentProps, useSyncExternalStore } from "react";

import { fetchClaudeCloudStatus, launchClaudeCloudSession } from "../../addons/claudeCloudApi";
import { type MatterApiConfig, useMatterApiConfig } from "../../addons/matterApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import {
  type ComposerThreadTarget,
  DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import {
  claudeCloudPermissionChoice,
  claudeCloudPermissionRequest,
} from "../cloud/claudeCloudCopy";
import { cloudErrorText, refreshClaudeCloudSessions } from "../cloud/claudeCloudStore";
import { ComposerContextPermissions } from "../ComposerContextPermissions";
import { MenuRadioItem } from "../ui/menu";
import { SelectItem } from "../ui/select";
import { toastManager } from "../ui/toast";

/**
 * Cloud as the third workspace of a new chat, beside Local and Worktree: the draft's first send
 * launches a Claude Cloud session in the draft's project and opens it as that chat. Upstream's
 * `EnvMode` stays `local | worktree`, so the choice, and the cloud permission level picked for it,
 * live here per draft, in `localStorage` like the draft itself, so a reload keeps them.
 */
export const MATTER_CLOUD_WORKSPACE_VALUE = "cloud";
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");
const STORAGE_KEY = "mattr:composer:cloud-drafts:v1";
const EFFORTS: ReadonlySet<string> = new Set(ClaudeCloudEffort.literals);

/** A draft set to Cloud, and the level picked for it (null: the add-on's default). */
type CloudDrafts = Readonly<Record<string, { readonly permission: RuntimeMode | null }>>;

const isPermission = (value: unknown): value is RuntimeMode =>
  value === "approval-required" ||
  value === "auto-accept-edits" ||
  value === "auto" ||
  value === "full-access";

function readDrafts(): CloudDrafts {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
    if (typeof parsed !== "object" || parsed === null) return {};
    const drafts: Record<string, { permission: RuntimeMode | null }> = {};
    for (const [draftId, entry] of Object.entries(parsed)) {
      const permission: unknown = Reflect.get(Object(entry), "permission");
      drafts[draftId] = { permission: isPermission(permission) ? permission : null };
    }
    return drafts;
  } catch {
    return {};
  }
}

let cloudDrafts: CloudDrafts | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getCloudDrafts = (): CloudDrafts => (cloudDrafts ??= readDrafts());

function writeDrafts(next: CloudDrafts) {
  // Drafts sent or discarded since leave the record, so it never outgrows the open drafts.
  const { getDraftSession } = useComposerDraftStore.getState();
  const kept = Object.fromEntries(
    Object.entries(next).filter(([draftId]) => getDraftSession(DraftId.make(draftId)) !== null),
  );
  cloudDrafts = kept;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // Storage full or off: the choice lasts for this page.
  }
  for (const listener of listeners) listener();
}

function setCloudDraft(draftId: string, selected: boolean) {
  const drafts = getCloudDrafts();
  if (draftId in drafts === selected) return;
  const { [draftId]: _dropped, ...rest } = drafts;
  writeDrafts(selected ? { ...rest, [draftId]: { permission: null } } : rest);
}

function setCloudDraftPermission(draftId: string, permission: RuntimeMode) {
  const drafts = getCloudDrafts();
  if (!(draftId in drafts)) return;
  writeDrafts({ ...drafts, [draftId]: { permission } });
}

/** Sets a new chat's workspace to Cloud, as picking it in the under-tray does. */
export function selectMatterCloudWorkspace(draftId: DraftId): void {
  setCloudDraft(draftId, true);
}

// The add-on's default level, read once per server: it changes only in Settings.
const defaultPermissions = new WeakMap<MatterApiConfig, RuntimeMode>();
const defaultPermissionReads = new WeakMap<MatterApiConfig, Promise<void>>();

function readDefaultPermission(config: MatterApiConfig) {
  if (!defaultPermissionReads.has(config)) {
    defaultPermissionReads.set(
      config,
      fetchClaudeCloudStatus(config).then(
        ({ settings }) => {
          defaultPermissions.set(
            config,
            claudeCloudPermissionChoice(settings.permissionLevel, settings.fullAccess),
          );
          for (const listener of listeners) listener();
        },
        () => {
          // Read again next time Cloud is shown.
          defaultPermissionReads.delete(config);
        },
      ),
    );
  }
}

export interface MatterCloudWorkspace {
  /** Cloud is on offer: a new chat in a project, with the Claude Cloud add-on on. */
  readonly offered: boolean;
  readonly selected: boolean;
  /** Takes a workspace pick. True when it was Cloud and nothing else should handle it. */
  readonly choose: (value: string | null) => boolean;
}

export function useMatterCloudWorkspace(draftId: DraftId | null | undefined): MatterCloudWorkspace {
  const enabled = useIsAddonEnabled(CLAUDE_CLOUD_ADDON_ID);
  const drafts = useSyncExternalStore(subscribe, getCloudDrafts, getCloudDrafts);
  const offered = enabled && draftId != null;
  const selected = offered && draftId in drafts;
  return {
    offered,
    selected,
    choose: (value) => {
      if (draftId == null) return false;
      const cloud = offered && value === MATTER_CLOUD_WORKSPACE_VALUE;
      setCloudDraft(draftId, cloud);
      return cloud;
    },
  };
}

/**
 * The level a Cloud draft launches with: the one picked in its permissions menu, else the
 * add-on's (Auto, or Full access when Settings says so), else Auto until that has loaded.
 */
function useCloudDraftPermission(draftId: DraftId | null): RuntimeMode {
  const config = useMatterApiConfig();
  const drafts = useSyncExternalStore(subscribe, getCloudDrafts, getCloudDrafts);
  const picked = draftId === null ? null : (drafts[draftId]?.permission ?? null);
  if (picked === null && config !== null) readDefaultPermission(config);
  return (
    picked ??
    (config === null ? undefined : defaultPermissions.get(config)) ??
    CLAUDE_CLOUD_DEFAULT_PERMISSION_LEVEL
  );
}

type PermissionsProps = ComponentProps<typeof ComposerContextPermissions>;

/**
 * The under-tray's permissions control. While the draft is set to Cloud it offers the cloud
 * levels and shows the one the session will launch with, which is what Send passes.
 */
export function MatterComposerContextPermissions({
  draftId,
  ...props
}: PermissionsProps & { readonly draftId?: DraftId | null }) {
  const cloud = useMatterCloudWorkspace(draftId);
  const permission = useCloudDraftPermission(cloud.selected ? (draftId ?? null) : null);
  if (!cloud.selected || draftId == null) return <ComposerContextPermissions {...props} />;
  return (
    <ComposerContextPermissions
      environmentId={props.environmentId}
      cwd={props.cwd}
      runtimeMode={permission}
      supportedRuntimeModes={undefined}
      instanceId={undefined}
      onRuntimeModeChange={(mode) => setCloudDraftPermission(draftId, mode)}
    />
  );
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

/** What the composer had picked when Send was pressed. */
export interface MatterCloudSendChoice {
  readonly driver: ProviderDriverKind | null;
  readonly modelSelection: ModelSelection | null;
}

/**
 * The composer's send for a draft set to Cloud: launches the session with the prompt, the
 * cloud permission level the under-tray shows, the composer's Claude account, model and effort,
 * and opens it. Returns false when the draft isn't set to Cloud, so the normal send runs.
 */
export function useMatterCloudDraftSend(input: {
  readonly draftId: DraftId | null;
  readonly composerDraftTarget: ComposerThreadTarget;
  readonly projectId: ProjectId | null;
}): (prompt: string, choice: MatterCloudSendChoice) => boolean {
  const gt = useGT();
  const config = useMatterApiConfig();
  const navigate = useNavigate();
  const workspace = useMatterCloudWorkspace(input.draftId);
  const permission = useCloudDraftPermission(workspace.selected ? input.draftId : null);
  const setPrompt = useComposerDraftStore((store) => store.setPrompt);
  return (prompt, { driver, modelSelection }) => {
    if (!workspace.selected || input.draftId === null) return false;
    const text = prompt.trim();
    if (text === "" || config === null || input.projectId === null) return true;
    // A cloud session runs Claude only; launching on another model would mislabel the chat.
    if (driver !== null && driver !== CLAUDE_DRIVER) {
      toastManager.add({
        type: "warning",
        title: gt`Claude Cloud runs Claude models only`,
        description: gt`Pick a Claude model, or switch the workspace to Local or Worktree.`,
      });
      return true;
    }
    const { draftId, composerDraftTarget, projectId } = input;
    setPrompt(composerDraftTarget, "");
    const toastId = toastManager.add({ type: "loading", title: gt`Starting a cloud session…` });
    const effort = getModelSelectionStringOptionValue(modelSelection, "effort");
    void launchClaudeCloudSession(config, {
      prompt: text,
      projectId,
      ...claudeCloudPermissionRequest(permission),
      ...(driver === CLAUDE_DRIVER && modelSelection !== null
        ? { instanceId: modelSelection.instanceId, model: modelSelection.model }
        : {}),
      ...(effort !== undefined && EFFORTS.has(effort)
        ? { effort: effort as ClaudeCloudEffort }
        : {}),
    }).then(
      async (result) => {
        toastManager.close(toastId);
        for (const warning of result.warnings) toastManager.add({ type: "info", title: warning });
        setCloudDraft(draftId, false);
        refreshClaudeCloudSessions();
        await navigate({
          to: "/cloud/$sessionId",
          params: { sessionId: result.session.id },
          search: { instanceId: result.session.instanceId },
        });
      },
      (cause: unknown) => {
        toastManager.close(toastId);
        const current = useComposerDraftStore.getState().getComposerDraft(composerDraftTarget);
        if ((current?.prompt ?? "").trim() === "") setPrompt(composerDraftTarget, prompt);
        toastManager.add({
          type: "error",
          title: gt`Couldn't start the cloud session`,
          description: cloudErrorText(cause),
        });
      },
    );
    return true;
  };
}
