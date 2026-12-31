import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { MessageId } from "@t3tools/contracts/baseSchemas";
import { linkOptions, useNavigate } from "@tanstack/react-router";

import { randomUUID } from "../../lib/utils";
import { buildThreadRouteParams } from "../../threadRoutes";
import { botInboxChatLink } from "../bots/matter/inbox/botInboxMeta";
import { matterBotLink } from "../bots/matter/matterBotHosts";
import { dismissMergeSettlePrompt } from "../chat/MatterMergeSettlePrompt.matter";
import { requestMatterMessageReveal } from "../chat/matterMessageReply.matter";
import { actOnDecision } from "../decisions/decisionHosts";
import type { DecisionInput } from "../decisions/MatterDecisionRow";
import type { NeedsYouDecisionEntry } from "./NeedsYouDecisionRow";
import { workflowEntryRunId } from "./NeedsYouWorkflowRow";
import type { NeedsYouSnapshot, NeedsYouWebBot, NeedsYouWebEntry } from "./needsYouStore";

function botLink({ row: { bot } }: NeedsYouWebBot) {
  if (bot.providerId === "matter" && "environmentId" in bot) return matterBotLink(bot);
  return linkOptions({
    to: "/bots/$providerId/$botId",
    params: { providerId: bot.providerId, botId: bot.remoteBotId },
  });
}

/** Opens where a thing waits: its chat, its bot or its workflow. */
export function useOpenNeedsYou(openChat: NeedsYouSnapshot["openChat"] | undefined) {
  const navigate = useNavigate();
  return (entry: NeedsYouWebEntry): void => {
    switch (entry.kind) {
      case "chat":
        return openChat?.(entry.item);
      case "bot":
        return void navigate(botInboxChatLink(entry.item));
      case "waitingBot":
        return void navigate(botLink(entry.bot));
      case "decision": {
        const { decision, environmentId } = entry;
        const ref = scopeThreadRef(environmentId, decision.targetThreadId);
        if (decision.source.kind !== "merge_settle")
          requestMatterMessageReveal({ ...ref, messageId: MessageId.make(decision.sourceAnchor) });
        return void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        });
      }
      case "question":
      case "run":
        return void navigate({
          to: "/workflows",
          search: { env: entry.environmentId, run: workflowEntryRunId(entry), view: "queue" },
        });
    }
  };
}

/** Sends one action on a decision; true once its host took it. */
export async function actOnNeedsYouDecision(
  { environmentId, decision }: NeedsYouDecisionEntry,
  input: DecisionInput,
): Promise<boolean> {
  const ok = await actOnDecision(environmentId, decision.id, {
    ...input,
    revision: decision.revision,
    actionId: randomUUID(),
  });
  if (
    ok &&
    decision.source.kind === "merge_settle" &&
    (input.action === "dismiss" || input.action === "restore")
  ) {
    dismissMergeSettlePrompt(
      scopedThreadKey(scopeThreadRef(environmentId, decision.targetThreadId)),
      Number(decision.sourceAnchor),
      input.action === "dismiss",
    );
  }
  return ok;
}
