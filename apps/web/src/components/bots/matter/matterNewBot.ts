import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import { create } from "zustand";

import { composerDraftHasUserContent, useComposerDraftStore } from "../../../composerDraftStore";
import { useSidebarPendingFileDropStore } from "../../../sidebarPendingFileDropStore";

/** Older hosts start the chat on the first send. Keep their draft separate until then. */
export function botFirstDraftRef(
  environmentId: EnvironmentId,
  bot: Pick<MatterBot, "id" | "mainThreadId">,
) {
  return scopeThreadRef(
    environmentId,
    bot.mainThreadId ?? ThreadId.make(`matter-bot:first:${bot.id}`),
  );
}

export interface BotFirstFile {
  readonly id: string;
  readonly file: File;
}

// Keep local selections out of the upload queue until the bot page confirms its chat.
const useWaitingFiles = create<ReadonlyMap<string, BotFirstFile[]>>(() => new Map());
const emptyFiles: BotFirstFile[] = [];

export function useBotFirstFiles(environmentId: EnvironmentId, botId: string) {
  const key = JSON.stringify([environmentId, botId]);
  return useWaitingFiles((files) => files.get(key) ?? emptyFiles);
}

export function setBotFirstFiles(
  environmentId: EnvironmentId,
  botId: string,
  files: BotFirstFile[],
) {
  const key = JSON.stringify([environmentId, botId]);
  const next = new Map(useWaitingFiles.getState());
  if (files.length) next.set(key, files);
  else next.delete(key);
  useWaitingFiles.setState(next, true);
}

export function prepareBotFirstDraft(
  environmentId: EnvironmentId,
  bot: Pick<MatterBot, "id" | "mainThreadId">,
  prompt: string,
  files: BotFirstFile[] = [],
) {
  const drafts = useComposerDraftStore.getState();
  const target = botFirstDraftRef(environmentId, bot);
  if (prompt && !composerDraftHasUserContent(drafts.getComposerDraft(target))) {
    drafts.setPrompt(target, prompt);
  }
  if (files.length) setBotFirstFiles(environmentId, bot.id, files);
}

export function continueBotFirstDraft(
  environmentId: EnvironmentId,
  botId: string,
  target: ScopedThreadRef,
) {
  if (target.environmentId !== environmentId || target.threadId !== matterBotMainThreadId(botId))
    return false;
  const files = useWaitingFiles.getState().get(JSON.stringify([environmentId, botId]));
  if (!files?.length) return false;
  const drafts = useComposerDraftStore.getState();
  const from = botFirstDraftRef(environmentId, { id: botId, mainThreadId: null });
  const prompt = drafts.getComposerDraft(from)?.prompt;
  if (prompt) {
    const existing = drafts.getComposerDraft(target)?.prompt;
    drafts.setPrompt(target, existing ? `${existing}\n${prompt}` : prompt);
    drafts.setPrompt(from, "");
  }
  useSidebarPendingFileDropStore
    .getState()
    .queuePendingFileDrop({ target, files: files.map(({ file }) => file) });
  setBotFirstFiles(environmentId, botId, []);
  return true;
}
