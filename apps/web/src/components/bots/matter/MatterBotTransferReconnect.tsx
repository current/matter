import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { T, useGT } from "gt-react";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { useEnvironment } from "../../../state/environments";
import { useEnvironmentScope, useEnvironmentSessionId } from "../../../state/session";
import { matterBotConnectionsApi } from "./matterBotConnectionsApi";
import { matterBotGmailApi } from "./matterBotGmailApi";
import { useMatterBotsQuery } from "./matterBotsApi";
import {
  transferAppNames,
  type transferAppReview,
  transferMailboxes,
  transferPostingChannels,
} from "./matterBotTransfer.logic";

export function useMoveReconnect(
  environmentId: EnvironmentId,
  config: MatterApiConfig,
  bot: MatterBot,
  revision: number,
) {
  const host = useEnvironment(environmentId);
  const session = useEnvironmentSessionId(environmentId);
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const settings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const key =
    host?.connection.phase === "connected" && session && read && operate
      ? JSON.stringify([environmentId, config.baseUrl, session, bot.id, revision])
      : null;
  const apps = useMatterBotsQuery(key, async () =>
    transferAppNames(await matterBotConnectionsApi.state(config, bot.id)),
  );
  const gmail = useMatterBotsQuery(settings ? key : null, async () =>
    transferMailboxes(await matterBotGmailApi.state(config), bot.id),
  );
  // The query keeps its last answer during a refresh, including across session changes.
  return {
    apps: key && !apps.loading && !apps.error ? apps.data : null,
    mailboxes: key && settings && !gmail.loading && !gmail.error ? gmail.data : null,
    channels: key ? transferPostingChannels(bot) : [],
    email: !!key && bot.grants.email,
    browser: !!key && bot.grants.browser,
    checkingApps: apps.loading,
    checkingGmail: gmail.loading,
  };
}

export function MatterBotTransferReconnect({
  review,
  appReview: { missing, check },
}: {
  review: ReturnType<typeof useMoveReconnect>;
  appReview: ReturnType<typeof transferAppReview>;
}) {
  const gt = useGT();
  const { apps, mailboxes, channels } = review;
  return (
    <div className="min-w-0 space-y-1.5 text-muted-foreground [overflow-wrap:anywhere]">
      {(review.checkingApps || review.checkingGmail) && (
        <p role="status">
          <T>Checking connections…</T>
        </p>
      )}
      {apps?.length ? (
        <>
          {missing.length > 0 && (
            <p>
              <span className="font-medium text-foreground">
                <T>Missing or off in Settings → MCP servers</T>
              </span>
              <br />
              {missing.join(", ")}
            </p>
          )}
          {check.length > 0 && (
            <p>
              <span className="font-medium text-foreground">
                <T>Verify in Settings → MCP servers</T>
              </span>
              <br />
              {check.join(", ")}
              <br />
              <T>Matching names don’t verify accounts or access.</T>
            </p>
          )}
          <p>
            <T>After activation, add apps in Connections and review tool permissions.</T>
          </p>
        </>
      ) : apps === null && !review.checkingApps ? (
        <p>
          <T>Check the original bot’s Connections for apps to reconnect.</T>
        </p>
      ) : null}
      {mailboxes?.length ? (
        <p>{gt`Grant Gmail access again for ${{ addresses: mailboxes.join(", ") }}.`}</p>
      ) : mailboxes === null && !review.checkingGmail ? (
        <p>
          <T>Check the original bot’s Gmail settings for inboxes to reconnect.</T>
        </p>
      ) : null}
      {review.email && (
        <p>
          <T>Set up the bot’s own inbox under Email.</T>
        </p>
      )}
      <p>
        <T>Reconnect any messaging channels you used and check allowed senders.</T>
      </p>
      {!!channels.length && (
        <p>{gt`Review posting permissions for ${{ names: channels.join(", ") }}.`}</p>
      )}
      {review.browser && (
        <p>
          <T>Review browser access and sign in again if needed.</T>
        </p>
      )}
    </div>
  );
}
