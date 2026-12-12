import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { ThreadId, type EnvironmentId, type MatterBot, type ProjectId } from "@t3tools/contracts";

import { composerDraftHasUserContent, useComposerDraftStore } from "../../../composerDraftStore";

export type BotRole = "assistant" | "lead";

export const defaultBotInstructions = {
  assistant:
    "Help me plan my day, organize notes and draft replies. Ask before making changes or sending anything.",
  lead: "Lead this project. Break work into steps, flag blockers and review results. Ask before making changes or delegating work.",
};

export function newBotScope(
  role: BotRole,
  projectId: ProjectId | null,
  projects: readonly Pick<EnvironmentProject, "id">[],
  delegate: boolean,
  browser = false,
) {
  // A bot's project is fixed once its chat exists. Never silently fall back to a scratch chat.
  if (projectId === null ? role === "lead" : !projects.some((p) => p.id === projectId)) {
    return null;
  }
  return {
    projectId,
    grants: {
      delegate: role === "lead" && delegate,
      createBots: false,
      browser,
      messageBots: false,
    },
  };
}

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

export function prepareBotFirstDraft(
  environmentId: EnvironmentId,
  bot: Pick<MatterBot, "id" | "mainThreadId">,
  prompt: string,
) {
  if (!prompt) return;
  const drafts = useComposerDraftStore.getState();
  const target = botFirstDraftRef(environmentId, bot);
  if (!composerDraftHasUserContent(drafts.getComposerDraft(target))) {
    drafts.setPrompt(target, prompt);
  }
}
