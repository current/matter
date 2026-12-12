import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import {
  gmailAccess,
  gmailAccessLevels,
  gmailErrorCode,
  matterBotGmailApi,
  type MatterBotGmailAccess,
  type MatterBotGmailAccount,
} from "./matterBotGmailApi";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

const GMAIL_SETUP_HASH = "addon-matter-bots";

/** Each access level by name, and what it lets a bot do. Each level includes the ones before it. */
function useGmailAccessCopy(): Record<
  MatterBotGmailAccess,
  { label: string; description: string }
> {
  const gt = useGT();
  return {
    off: { label: gt({ context: "Gmail access level" })`Off`, description: gt`No access.` },
    read: {
      label: gt({ context: "Gmail access level" })`Read`,
      description: gt`Search and read mail.`,
    },
    draft: {
      label: gt({ context: "Gmail access level" })`Draft`,
      description: gt`Read mail and save drafts in Gmail.`,
    },
    send: {
      label: gt({ context: "Gmail access level" })`Send`,
      description: gt`Read, draft, and send mail. You approve every message first.`,
    },
  };
}

export function gmailConnectorText(
  gt: ReturnType<typeof useGT>,
  account: Pick<MatterBotGmailAccount, "connector" | "botId" | "maxMode">,
) {
  if (!account.connector) return gt`Inactive. Reconnect this account to give bots access.`;
  const permissions =
    account.maxMode === "send"
      ? gt`Read, draft and send`
      : account.maxMode === "draft"
        ? gt`Read and draft`
        : gt`Read only`;
  return [account.connector, account.botId ? gt`Bot session only` : null, permissions]
    .filter(Boolean)
    .join(" · ");
}

type GmailAction = "load" | "discover" | "connect" | "disconnect" | "access";

/** The host's error in plain words, for the action that failed. */
export function gmailErrorText(
  gt: ReturnType<typeof useGT>,
  error: unknown,
  action: GmailAction,
): string {
  switch (gmailErrorCode(error)) {
    case "disabled":
      return gt`Matter Bots is off on this computer. Turn it on in Settings → Add-ons.`;
    case "forbidden":
      return gt`This device isn't allowed to change Gmail access on this computer.`;
    case "not_found":
      return action === "connect"
        ? gt`That Gmail connector is no longer available. Look again.`
        : action === "disconnect"
          ? gt`That Gmail account was already disconnected.`
          : gt`That Gmail account or bot no longer exists.`;
    case "sign_in":
      return gt`Check the Gmail connection in your agent or MCP server, then try again.`;
    case "unavailable":
      return gt`Couldn't reach the Gmail connector. Try again.`;
    case "storage":
      return gt`Couldn't save the change on this computer. Try again.`;
    case "invalid_request":
      return action === "connect"
        ? gt`Disconnect this account before changing its connector.`
        : gt`This computer didn't accept the request. Matter there may need an update.`;
    case "missing_route":
      return gt`Matter on this computer is too old for Gmail access. Update it, then try again.`;
    default:
      return matterBotErrorMessage(error);
  }
}

/** One bot's access to one Gmail account: Off, Read, Draft or Send. */
export function GmailAccessSelect({
  value,
  maxMode,
  disabled,
  label,
  onChange,
}: {
  value: MatterBotGmailAccess;
  maxMode: MatterBotGmailAccount["maxMode"];
  disabled: boolean;
  label: string;
  onChange: (value: MatterBotGmailAccess) => void;
}) {
  const copy = useGmailAccessCopy();
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next && next !== value) onChange(next);
      }}
    >
      <SelectTrigger size="sm" className="w-28 shrink-0" aria-label={label}>
        <SelectValue>{copy[value].label}</SelectValue>
      </SelectTrigger>
      <SelectPopup alignItemWithTrigger={false} align="end" className="w-64">
        {gmailAccessLevels(maxMode).map((access) => (
          <SelectItem key={access} value={access} data-matter-gmail-access={access}>
            <span className="flex flex-col py-0.5">
              <span>{copy[access].label}</span>
              <span className="text-xs text-muted-foreground">{copy[access].description}</span>
            </span>
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** A bot's Gmail accounts on its Settings tab: what it may do in each, beside its connections. */
export function MatterBotGmailSection({
  config,
  environmentId,
  bot,
}: {
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  bot: Pick<MatterBotWithActivity, "id" | "name">;
}) {
  const gt = useGT();
  const copy = useGmailAccessCopy();
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const onPrimary = usePrimaryEnvironmentId() === environmentId;
  const revision = useMatterBotsRevision();
  const [reloads, setReloads] = useState(0);
  const state = useMatterBotsQuery(`gmail:${config.baseUrl}:${revision}:${reloads}`, () =>
    matterBotGmailApi.state(config),
  );
  // The account whose access is being saved, and the level it is moving to.
  const [saving, setSaving] = useState<{ email: string; access: MatterBotGmailAccess } | null>(
    null,
  );

  const setAccess = async (email: string, access: MatterBotGmailAccess) => {
    setSaving({ email, access });
    try {
      state.setData(await matterBotGmailApi.setAccess(config, email, bot.id, access));
      bumpMatterBots();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not change ${{ name: bot.name }}'s access to ${{ email }}`,
        description: gmailErrorText(gt, error, "access"),
      });
      if (gmailErrorCode(error) === "not_found") setReloads((count) => count + 1);
    }
    setSaving(null);
  };

  if (state.data ? state.data.mcp !== true : gmailErrorCode(state.error) === "missing_route")
    return null;

  const setupLink = onPrimary ? (
    <Button
      size="xs"
      variant="outline"
      render={<Link to="/settings/addons" hash={GMAIL_SETUP_HASH} />}
    >
      <T>Manage accounts</T>
    </Button>
  ) : null;
  const accounts =
    state.data?.accounts.filter(
      (account) => account.botId === undefined || account.botId === bot.id,
    ) ?? [];

  return (
    <SettingsSection
      title={gt`Gmail`}
      headerAction={accounts.length > 0 ? setupLink : null}
      description={
        canManage
          ? gt`Choose what ${{ name: bot.name }} can do in each Gmail account.`
          : gt`You can see ${{ name: bot.name }}'s Gmail access, but this device isn't allowed to change it.`
      }
    >
      {!state.data ? (
        state.error ? (
          <SettingsRow
            title={gt`Gmail access unavailable`}
            description={gmailErrorText(gt, state.error, "load")}
            control={
              <Button
                size="xs"
                variant="outline"
                disabled={state.loading}
                onClick={() => setReloads((count) => count + 1)}
              >
                <T>Retry</T>
              </Button>
            }
          />
        ) : (
          <SettingsRow
            title={gt`Gmail accounts`}
            description={gt`Loading…`}
            control={<Spinner className="size-4" aria-label={gt`Loading Gmail accounts`} />}
          />
        )
      ) : accounts.length === 0 ? (
        <SettingsRow
          title={gt`No Gmail accounts for this bot`}
          description={
            onPrimary
              ? gt`Choose a Gmail connector from this bot's session or a Gmail MCP server.`
              : gt`Connect one in Settings → Add-ons → Matter Bots on the computer this bot runs on.`
          }
          control={
            onPrimary ? (
              <Button
                size="xs"
                variant="outline"
                render={<Link to="/settings/addons" hash={GMAIL_SETUP_HASH} />}
              >
                <T>Set up Gmail</T>
              </Button>
            ) : null
          }
        />
      ) : (
        accounts.map((account) => {
          const pending = saving?.email === account.email ? saving.access : null;
          const access = pending ?? gmailAccess(account, bot.id);
          return (
            <SettingsRow
              key={account.email}
              data-matter-bot-gmail-account=""
              title={<span className="break-all">{account.email}</span>}
              description={
                <>
                  <span className="wrap-anywhere">{gmailConnectorText(gt, account)}</span>
                  {account.connector ? (
                    <span className="block">{copy[access].description}</span>
                  ) : null}
                </>
              }
              control={
                account.connector ? (
                  <span className="flex items-center gap-2">
                    {pending !== null ? <Spinner className="size-3" aria-hidden /> : null}
                    <GmailAccessSelect
                      value={access}
                      maxMode={account.maxMode}
                      disabled={!canManage || saving !== null}
                      label={gt`${{ name: bot.name }}'s access to ${{ email: account.email }}`}
                      onChange={(next) => void setAccess(account.email, next)}
                    />
                  </span>
                ) : null
              }
            />
          );
        })
      )}
      {state.data && state.error ? (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground sm:px-4">
          {gt`Couldn't refresh: ${{ error: gmailErrorText(gt, state.error, "load") }}`}
        </p>
      ) : null}
    </SettingsSection>
  );
}
