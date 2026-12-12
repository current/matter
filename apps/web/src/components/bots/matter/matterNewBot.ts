import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type EnvironmentId, type MatterBot } from "@t3tools/contracts";

import { composerDraftHasUserContent, useComposerDraftStore } from "../../../composerDraftStore";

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
