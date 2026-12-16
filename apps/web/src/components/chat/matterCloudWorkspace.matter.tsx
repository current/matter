import {
  CLAUDE_CLOUD_ADDON_ID,
  type ProjectId,
  ProviderDriverKind,
  type ProviderInstanceId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CloudIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { launchClaudeCloudSession } from "../../addons/claudeCloudApi";
import { useMatterApiConfig } from "../../addons/matterApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import {
  type ComposerThreadTarget,
  type DraftId,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { cloudErrorText, refreshClaudeCloudSessions } from "../cloud/claudeCloudStore";
import { MenuRadioItem } from "../ui/menu";
import { SelectItem } from "../ui/select";
import { toastManager } from "../ui/toast";

/**
 * Cloud as the third workspace of a new chat, beside Local and Worktree: the draft's first send
 * launches a Claude Cloud session in the draft's project and opens it as that chat. Upstream's
 * `EnvMode` stays `local | worktree`, so the choice is kept here, per draft, for this page.
 */
export const MATTER_CLOUD_WORKSPACE_VALUE = "cloud";
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

let cloudDrafts: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setCloudDraft(draftId: string, selected: boolean) {
  if (cloudDrafts.has(draftId) === selected) return;
  const next = new Set(cloudDrafts);
  if (selected) next.add(draftId);
  else next.delete(draftId);
  cloudDrafts = next;
  for (const listener of listeners) listener();
}

const getCloudDrafts = () => cloudDrafts;

/** Sets a new chat's workspace to Cloud, as picking it in the under-tray does. */
export function selectMatterCloudWorkspace(draftId: DraftId): void {
  setCloudDraft(draftId, true);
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
  const selected = offered && drafts.has(draftId);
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

export function MatterCloudWorkspaceLabel() {
  const gt = useGT();
  return (
    <span className="inline-flex items-center gap-1.5">
      <CloudIcon className="size-3" />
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
  readonly runtimeMode: RuntimeMode;
  readonly driver: ProviderDriverKind | null;
  readonly instanceId: ProviderInstanceId | null;
}

/**
 * The composer's send for a draft set to Cloud: launches the session with the prompt, the
 * composer's permission mode and, when a Claude account is picked, that account, and opens it.
 * Returns false when the draft isn't set to Cloud, so the normal send runs.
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
  const setPrompt = useComposerDraftStore((store) => store.setPrompt);
  return (prompt, choice) => {
    if (!workspace.selected || input.draftId === null) return false;
    const text = prompt.trim();
    if (text === "" || config === null || input.projectId === null) return true;
    const { draftId, composerDraftTarget, projectId } = input;
    setPrompt(composerDraftTarget, "");
    const toastId = toastManager.add({ type: "loading", title: gt`Starting a cloud session…` });
    const permission =
      choice.runtimeMode === "full-access"
        ? { permissionLevel: "auto" as const, fullAccess: true }
        : { permissionLevel: choice.runtimeMode };
    const account =
      choice.driver === CLAUDE_DRIVER && choice.instanceId !== null
        ? { instanceId: choice.instanceId }
        : {};
    void launchClaudeCloudSession(config, {
      prompt: text,
      projectId,
      ...permission,
      ...account,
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
