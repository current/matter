import { useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  resolveActiveThreadRun,
  threadSupportsProviderHandoff,
} from "@t3tools/client-runtime/state/thread-workflows";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type MatterBotTopic,
  type MatterBotWithActivity,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";

import {
  composerTargetKey,
  useComposerDraftModelState,
  useComposerDraftStore,
} from "../../../composerDraftStore";
import { useEnvironmentSettings } from "../../../hooks/useSettings";
import { getAppModelOptionsForInstance } from "../../../modelSelection";
import {
  isProviderInstancePickerReady,
  providerInstanceEntriesFor,
} from "../../../providerInstances";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import {
  readThreadShell,
  useProject,
  useQuietThreadProjection,
  useThreadError,
  useThreadStatus,
} from "../../../state/entities";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../../state/server";
import { readEnvironmentScope } from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import { environmentThreadDetails, threadEnvironment } from "../../../state/threads";
import { cancelHeldComposerSend } from "../../chat/preparingComposerImages";
import { useApplyThreadModelPick } from "../../chat/useApplyThreadModelPick";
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
import { botChatBelongsTo, botTopicModelChange } from "./matterBotTopics.logic";

export function MatterBotTopicDefault({
  main,
  projectId,
  bot,
  row,
  shell,
  refreshing,
  review,
  onReview,
}: {
  main: ScopedThreadRef;
  projectId: ProjectId;
  bot: MatterBotWithActivity;
  row: MatterBotTopic;
  shell: EnvironmentThreadShell;
  refreshing: boolean;
  review: string | null;
  onReview: (id: string | null) => void;
}) {
  const gt = useGT();
  const close = () => onReview(null);
  const { environmentId } = main;
  const threadRef = { environmentId, threadId: row.threadId };
  const draft = useComposerDraftModelState(threadRef);
  const detail = useQuietThreadProjection(threadRef);
  const status = useThreadStatus(threadRef);
  const error = useThreadError(threadRef);
  const pending = useAtomValue(threadEnvironment.pendingThreadIdsAtom(environmentId), (ids) =>
    ids.has(row.threadId),
  );
  const settings = useEnvironmentSettings(environmentId);
  const project = useProject({ environmentId, projectId });
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const applyPick = useApplyThreadModelPick();

  const change = botTopicModelChange(main, projectId, bot, row, shell, draft);
  const projection = detail?.projection;
  if (
    !change ||
    !project ||
    project.archivedAt ||
    !projection ||
    status !== "live" ||
    error ||
    pending ||
    detail?.environmentId !== environmentId ||
    projection.thread.id !== row.threadId ||
    projection.thread.projectId !== projectId ||
    projection.thread.archivedAt !== null ||
    projection.thread.settledOverride === "settled" ||
    projection.thread.deletedAt !== null ||
    projection.runtimeRequests.some((request) => request.status === "pending") ||
    !modelSelectionsEqual(projection.thread.modelSelection, shell.modelSelection) ||
    resolveActiveThreadRun(projection) ||
    projection.runs.some((run) => run.status === "queued")
  )
    return null;

  const { current, target } = change;
  const switchingAccount = target.instanceId !== shell.modelSelection.instanceId;
  if (switchingAccount && !threadSupportsProviderHandoff(projection)) return null;
  const entries = providerInstanceEntriesFor(
    resolveProvidersForCwd(providers, shell.worktreePath ?? project.workspaceRoot),
    settings,
    projectId,
  );
  const account = entries.find((entry) => entry.instanceId === target.instanceId);
  if (
    !account ||
    !isProviderInstancePickerReady(account) ||
    !account.installed ||
    account.snapshot.auth.status === "unauthenticated"
  )
    return null;
  const models = getAppModelOptionsForInstance(settings, account);
  const model = models.find((option) => option.slug === target.model);
  if (
    !model ||
    account.snapshot.subProviders?.some(
      (provider) => provider.name === model.subProvider && provider.unavailableReason !== undefined,
    )
  )
    return null;

  const confirm = () => {
    const store = useComposerDraftStore.getState();
    const root = readThreadShell(main);
    const latest = readThreadShell(threadRef);
    const next = botTopicModelChange(
      main,
      projectId,
      bot,
      row,
      latest,
      store.getComposerDraft(threadRef),
    );
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationReadScope) ||
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      appAtomRegistry.get(environmentShell.statusAtom(environmentId)) !== "live" ||
      appAtomRegistry.get(environmentThreadDetails.statusAtom(threadRef)) !== "live" ||
      appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(threadRef)) !== detail ||
      appAtomRegistry
        .get(threadEnvironment.pendingThreadIdsAtom(environmentId))
        .has(row.threadId) ||
      !root ||
      !botChatBelongsTo(root, main, projectId) ||
      store.getDraftSessionByRef(threadRef) ||
      !latest ||
      !next ||
      !modelSelectionsEqual(latest.modelSelection, shell.modelSelection) ||
      !modelSelectionsEqual(next.current, current)
    ) {
      close();
      return;
    }
    cancelHeldComposerSend(composerTargetKey(threadRef));
    store.setModelSelection(threadRef, target, { explicit: true, replaceOptions: true });
    // The composer saves same-account picks now and leaves an account handoff for the next send.
    void applyPick(threadRef);
    close();
  };

  const accountName = entries.some(
    (other) => other !== account && other.displayName === account.displayName,
  )
    ? `${account.displayName} (${account.instanceId})`
    : account.displayName;
  const modelName = models.some((other) => other.slug !== model.slug && other.name === model.name)
    ? `${model.name} (${model.slug})`
    : model.name;
  const title = shell.title || row.title;
  const identity = JSON.stringify([
    environmentId,
    bot.id,
    row.threadId,
    title,
    projectId,
    shell.modelSelection,
    current,
    target,
    accountName,
    modelName,
  ]);
  if (review === null) {
    return (
      <div className="flex items-center justify-between gap-2 border-t pt-2">
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          <T>Custom model settings</T>
        </span>
        <Button variant="ghost" size="xs" disabled={refreshing} onClick={() => onReview(identity)}>
          <T>Use bot default</T>
        </Button>
      </div>
    );
  }
  if (review !== identity) return null;
  return (
    <AlertDialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <AlertDialogPopup data-matter-alert="">
        <AlertDialogHeader>
          <AlertDialogTitle>{gt`Use the bot default for “${{ title }}”?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {switchingAccount
              ? gt`Your next message in this chat will switch to ${{ model: modelName }} on ${{ account: accountName }} with the bot’s current model options.`
              : gt`Use ${{ model: modelName }} on ${{ account: accountName }} with the bot’s current model options for this chat only.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose
            render={<Button variant="outline" size="sm-multiline" data-mns-cancel="" />}
          >
            <T>Cancel</T>
          </AlertDialogClose>
          <Button size="sm-multiline" disabled={refreshing} onClick={confirm}>
            <T>Use bot default</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
