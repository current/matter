import type { EnvironmentId, MessageId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

import type { TurnCommandMetadata } from "../../../../lib/commandMetadata";
import { scopedProjectKey, scopedThreadKey } from "../../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { abortComposerDraftOperations } from "../../../../state/composerDraftOperations";
import {
  clearComposerDraftContent,
  composerDraftsAtom,
  createNewTaskDraft,
  getComposerDraftSnapshot,
  joinComposerDrafts,
  markDraftProjectPicked,
  rememberComposerDraftSelection,
  retargetNewTaskDraft,
  setComposerDraftText,
  updateComposerDraftSettings,
  type ComposerDraft,
} from "../../../../state/use-composer-drafts";
import { readNewTaskFlowState, updateNewTaskFlowState } from "../../../threads/new-task-flow-state";
import { setDraftOrchestrate } from "../orchestrate/draftOrchestrate";

/** The flow the Home composer's draft lives in; the classic draft routes never use it. */
export const MATTER_HOME_DRAFT_FLOW_KEY = "matter-home-composer";

export const holdsWords = (draft: ComposerDraft) =>
  draft.text.length > 0 || draft.attachments.length > 0;

/**
 * Letters typed between Send and the new chat's field taking the keyboard go in front of what that
 * field already has: first the ones Home's field took, then the holder's.
 */
export function moveTypedAfterSend(homeKey: string | null, held: string, threadKey: string) {
  const home = homeKey === null ? null : getComposerDraftSnapshot(homeKey);
  // A refused chat's words may be back in Home already; those are not this chat's.
  const typed =
    home !== null &&
    home.project?.failed === undefined &&
    home.context === undefined &&
    home.attachments.length === 0
      ? home.text
      : "";
  if (typed + held === "") return;
  const text = typed + held + getComposerDraftSnapshot(threadKey).text;
  setComposerDraftText(threadKey, text);
  rememberComposerDraftSelection(threadKey, text, { start: text.length, end: text.length });
  if (homeKey !== null && typed !== "") clearComposerDraftContent(homeKey);
}

/** Letters typed while a chat's box moves to its other pane go on the end of the chat's own draft. */
export function addTypedToDraft(typed: string, threadKey: string) {
  if (typed === "") return;
  const text = getComposerDraftSnapshot(threadKey).text + typed;
  setComposerDraftText(threadKey, text);
  rememberComposerDraftSelection(threadKey, text, { start: text.length, end: text.length });
}

/**
 * The refused chat whose words Home should take back now: the newest one that is not on its way
 * again. None while Home is `busy` (its box holds words, a send is being saved or the keyboard is
 * up), so nothing lands under the reader's fingers; it comes back once Home is free.
 */
export function waitingRefusedChat(input: {
  readonly drafts: Readonly<Record<string, ComposerDraft>>;
  readonly queuedMessageIds: ReadonlySet<string>;
  /** Machines whose projects have loaded: a draft opened before would show another project. */
  readonly environmentIds: ReadonlySet<EnvironmentId>;
  readonly busy: boolean;
}): MessageId | null {
  if (input.busy) return null;
  let newest: { readonly messageId: MessageId; readonly createdAt: string } | null = null;
  for (const draft of Object.values(input.drafts)) {
    const { project } = draft;
    if (project?.failed === undefined || !holdsWords(draft)) continue;
    if (input.queuedMessageIds.has(project.failed.messageId)) continue;
    if (!input.environmentIds.has(project.environmentId)) continue;
    if (newest === null || project.createdAt > newest.createdAt) {
      newest = { messageId: project.failed.messageId, createdAt: project.createdAt };
    }
  }
  return newest?.messageId ?? null;
}

/**
 * Puts a refused chat back in Home's own draft: the first message with its settings, ids and
 * Orchestrate, then what was typed in the chat meanwhile, then what Home held. The outbox recovers
 * each refusal into a draft of its own, so Home never writes in the one a second refusal lands in.
 */
export function putBackRefusedChat(messageId: MessageId): void {
  const home = readNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY);
  // A send being saved empties the box when it is done. The words come back after that.
  if (home.submitting) return;
  const refused = Object.entries(appAtomRegistry.get(composerDraftsAtom)).find(
    ([, draft]) => draft.project?.failed?.messageId === messageId,
  );
  const project = refused?.[1].project;
  if (refused === undefined || project?.failed === undefined) return;
  const { environmentId, threadId, orchestrate } = project.failed;
  const chatKey = scopedThreadKey(environmentId, threadId);
  const homeKey = home.draftKey ?? createNewTaskDraft(project);
  abortComposerDraftOperations(chatKey);
  joinComposerDrafts([...new Set([refused[0], chatKey, homeKey])], homeKey);
  if (refused[0] !== homeKey) setDraftOrchestrate(homeKey, orchestrate === true);
  updateNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY, {
    draftKey: homeKey,
    environmentId: project.environmentId,
    projectKey: scopedProjectKey(project.environmentId, project.projectId),
  });
}

/**
 * Puts prepared words in Home's draft, in front of any it holds, for the person to read and send.
 * False while a send is being saved, which empties the box when it is done. A draft without a
 * permission of its own takes `runtimeMode`, where the project's own default would allow more than
 * Home showed.
 */
export function prepareHomeDraft(
  project: { readonly environmentId: EnvironmentId; readonly projectId: ProjectId },
  words: string,
  runtimeMode?: RuntimeMode,
): boolean {
  const home = readNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY);
  if (home.submitting) return false;
  const homeKey = home.draftKey ?? createNewTaskDraft(project);
  retargetNewTaskDraft(homeKey, project);
  markDraftProjectPicked(homeKey);
  const draft = getComposerDraftSnapshot(homeKey);
  if (runtimeMode !== undefined && draft.runtimeMode === undefined)
    updateComposerDraftSettings(homeKey, { runtimeMode });
  const held = draft.text;
  const text = held === "" || held.startsWith(words) ? held || words : `${words}\n\n${held}`;
  setComposerDraftText(homeKey, text);
  rememberComposerDraftSelection(homeKey, text, { start: text.length, end: text.length });
  updateNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY, {
    draftKey: homeKey,
    environmentId: project.environmentId,
    projectKey: scopedProjectKey(project.environmentId, project.projectId),
  });
  return true;
}

/** The ids a draft's send takes: a refused chat's own, with the new command the host asks for. */
export function sendIds(draft: ComposerDraft, fresh: TurnCommandMetadata): TurnCommandMetadata {
  const failed = draft.project?.failed;
  if (failed === undefined || failed.idTaken) return fresh;
  return { ...fresh, threadId: failed.threadId, messageId: failed.messageId };
}

/** Whether the machine a draft is sent to still has Orchestrate on for the chat it starts. */
export function orchestratesAlready(draft: ComposerDraft, thread: ScopedThreadRef): boolean {
  const failed = draft.project?.failed;
  return (
    failed?.orchestrate === true &&
    failed.environmentId === thread.environmentId &&
    failed.threadId === thread.threadId
  );
}
