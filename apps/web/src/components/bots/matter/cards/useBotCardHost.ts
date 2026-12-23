import { use } from "react";

import { useMatterApiConfig } from "../../../../addons/matterApi";
import { useQuietThreadShell } from "../../../../state/entities";
import { TimelineRowCtx } from "../../../chat/timelineRowContext";
import { matterBotIdOfChat } from "./matterBotCardEntry";

/** The bot and host a card in this chat belongs to. */
export function useBotCardHost() {
  const ctx = use(TimelineRowCtx);
  const shell = useQuietThreadShell(ctx.threadRef);
  const environmentId = ctx.threadRef?.environmentId ?? ctx.activeThreadEnvironmentId;
  const config = useMatterApiConfig(environmentId);
  return {
    config,
    environmentId,
    botId: matterBotIdOfChat(ctx.threadRef, shell?.lineage.rootThreadId),
    canOperate: ctx.canOperateThread,
  };
}
