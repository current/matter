import type { EnvironmentId } from "@t3tools/contracts";

import type { TurnCommandMetadata } from "../../../../lib/commandMetadata";
import { scopedProjectKey, scopedThreadKey } from "../../../../lib/scopedEntities";
import { moveDraftBehind } from "../../../../state/recover-failed-thread-draft";
import {
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
  setComposerDraftText,
  type ComposerDraft,
} from "../../../../state/use-composer-drafts";
import { readNewTaskFlowState, updateNewTaskFlowState } from "../../../threads/new-task-flow-state";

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

/** The newest words a machine refused to start a chat with, unless they are on their way again. */
export function waitingFailedDraft(input: {
  readonly drafts: Readonly<Record<string, ComposerDraft>>;
  readonly queuedMessageIds: ReadonlySet<string>;
  /** Machines whose projects have loaded: a draft opened before would show another project. */
  readonly environmentIds: ReadonlySet<EnvironmentId>;
}): string | null {
  let newest: { readonly key: string; readonly createdAt: string } | null = null;
  for (const [key, draft] of Object.entries(input.drafts)) {
    const { project } = draft;
    if (project?.failed === undefined || !holdsWords(draft)) continue;
    if (input.queuedMessageIds.has(project.failed.messageId)) continue;
    if (!input.environmentIds.has(project.environmentId)) continue;
    if (newest === null || project.createdAt > newest.createdAt) {
      newest = { key, createdAt: project.createdAt };
    }
  }
  return newest?.key ?? null;
}

/**
 * Opens a refused chat's words in Home's message box: the first message with its settings, then what
 * was typed in the chat meanwhile, then what Home's own draft held. False when it already is there.
 */
export async function reopenFailedDraft(draftKey: string): Promise<boolean> {
  const { project } = getComposerDraftSnapshot(draftKey);
  if (project?.failed === undefined) return false;
  await moveDraftBehind(scopedThreadKey(project.environmentId, project.failed.threadId), draftKey);
  const homeKey = readNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY).draftKey;
  if (homeKey === draftKey) return false;
  if (homeKey !== null) await moveDraftBehind(homeKey, draftKey);
  updateNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY, {
    draftKey,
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
