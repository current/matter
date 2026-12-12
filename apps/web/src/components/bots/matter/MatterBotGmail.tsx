import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { useEnvironment, usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { HostToolsLink } from "./MatterBotConnectionSetup";
import { gmailChoices } from "./matterBotConnections.logic";
import {
  gmailAccess,
  gmailAccessLevels,
  gmailErrorCode,
  matterBotGmailApi,
  type MatterBotGmailAccess,
  type MatterBotGmailAccount,
  type MatterBotGmailDiscovery,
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
  const limit =
    account.maxMode === "send"
      ? gt`Up to Send`
      : account.maxMode === "draft"
        ? gt`Up to Draft`
        : gt`Read only`;
  const connector = account.connector;
  const source = account.botId
    ? gt`${{ connector }} · Requires a running bot session`
    : connector === "Claude Code"
      ? gt`Claude Code on host · Supports scheduled checks`
      : gt`MCP · ${{ connector }} · Supports scheduled checks`;
  return gt`${{ source }} · ${{ limit }}`;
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

interface GmailProps {
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  bot: Pick<MatterBotWithActivity, "id" | "name" | "enabled" | "providerInstanceId">;
}

export function MatterBotGmailSection(props: GmailProps) {
  const gt = useGT();
  const { environmentId, bot, config } = props;
  const host = useEnvironment(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  if (!host || host.connection.phase !== "connected" || !canRead || !canWrite) {
    return (
      <SettingsSection title={gt`Gmail`}>
        <SettingsRow
          title={gt`Gmail access unavailable`}
          description={
            host?.connection.phase === "connected"
              ? gt`This device needs permission to change settings on ${{ host: host.label }} to manage Gmail.`
              : gt`Reconnect to ${{ host: host?.label ?? environmentId }} to manage Gmail.`
          }
        />
      </SettingsSection>
    );
  }
  return (
    <HostGmail
      key={JSON.stringify([
        environmentId,
        config.baseUrl,
        bot.id,
        bot.enabled,
        bot.providerInstanceId,
      ])}
      {...props}
      host={host.label}
    />
  );
}

type Picker =
  | { phase: "looking" }
  | { phase: "ready"; result: MatterBotGmailDiscovery }
  | { phase: "failed"; error: unknown };

function HostGmail({ config, environmentId, bot, host }: GmailProps & { host: string }) {
  const gt = useGT();
  const copy = useGmailAccessCopy();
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

  const [picker, setPicker] = useState<Picker | null>(null);
  const [connecting, setConnecting] = useState<MatterBotGmailDiscovery["accounts"][number] | null>(
    null,
  );
  const attempts = useRef(0);
  const busy = saving !== null || connecting !== null || state.loading || !!state.error;
  const discover = async () => {
    if (busy || state.data?.mcp !== true) return;
    const attempt = ++attempts.current;
    setPicker({ phase: "looking" });
    const next: Picker = await matterBotGmailApi.discover(config).then(
      (result) => ({ phase: "ready", result }),
      (error: unknown) => ({ phase: "failed", error }),
    );
    if (attempt === attempts.current) setPicker(next);
  };
  const connect = async (choice: MatterBotGmailDiscovery["accounts"][number]) => {
    if (busy || state.data?.mcp !== true) return;
    const { email, source } = choice;
    setConnecting(choice);
    try {
      state.setData(await matterBotGmailApi.connect(config, email, source));
      setPicker(null);
      bumpMatterBots();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not connect ${{ email }}`,
        description: gmailErrorText(gt, error, "connect"),
      });
      setReloads((count) => count + 1);
    }
    setConnecting(null);
  };

  const setAccess = async (email: string, access: MatterBotGmailAccess) => {
    if (busy || state.data?.mcp !== true) return;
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

  const legacy =
    (state.data !== null && state.data.mcp !== true) ||
    gmailErrorCode(state.error) === "missing_route";
  const hostAccounts = legacy ? [] : (state.data?.accounts ?? []);
  const accounts = hostAccounts.filter(
    (account) => account.botId === undefined || account.botId === bot.id,
  );
  const { choices, alreadyBound, ambiguous } = gmailChoices(
    picker?.phase === "ready" ? picker.result.accounts : [],
    hostAccounts,
    bot.enabled ? bot.id : null,
  );
  const find = (
    <Button
      size="xs"
      variant="outline"
      disabled={busy || picker !== null}
      onClick={() => void discover()}
    >
      <T>Find accounts</T>
    </Button>
  );
  return (
    <SettingsSection
      title={gt`Gmail`}
      headerAction={accounts.length > 0 && !legacy ? find : null}
      description={gt`Choose ${{ name: bot.name }}'s Gmail access on ${{ host }}. Every send through these tools needs approval. Executor apps have separate access.`}
    >
      {legacy || !state.data ? (
        legacy || state.error ? (
          <SettingsRow
            title={gt`Gmail access unavailable`}
            description={
              legacy
                ? gt`Update Matter on ${{ host }} to use Gmail connectors.`
                : gmailErrorText(gt, state.error, "load")
            }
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
            bot.enabled
              ? gt`Use Claude Code or a Gmail MCP server on ${{ host }}, or this bot's running Codex or Claude Code session.`
              : gt`While paused, ${{ name: bot.name }} has no live session. You can set up Claude Code or a Gmail MCP server on ${{ host }} without resuming it.`
          }
          control={find}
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
                    <span className="block">
                      {!bot.enabled && account.botId
                        ? gt`This session is unavailable while ${{ name: bot.name }} is paused.`
                        : copy[access].description}
                    </span>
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
                      disabled={busy || picker !== null}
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
      {state.data && !legacy && picker ? (
        <div
          className="space-y-2 px-3 py-3 text-xs text-muted-foreground sm:px-4"
          role="group"
          aria-label={gt`Gmail connectors on ${{ host }}`}
        >
          {picker.phase === "looking" ? (
            <p role="status" className="flex items-center gap-2">
              <Spinner size="xs" />
              <T>Looking for Gmail connectors…</T>
            </p>
          ) : picker.phase === "failed" ? (
            <p role="alert">{gmailErrorText(gt, picker.error, "discover")}</p>
          ) : (
            <>
              {choices.length > 0 ? (
                <>
                  <p>{gt`Connect an inbox on ${{ host }}, then choose ${{ name: bot.name }}'s access. New accounts start Off.`}</p>
                  <ul className="divide-y">
                    {choices.map((choice) => (
                      <li
                        key={JSON.stringify([choice.email, choice.source])}
                        className="flex items-center justify-between gap-3 py-2"
                      >
                        <span className="min-w-0 wrap-anywhere">
                          <span className="block text-sm font-medium text-foreground">
                            {choice.email}
                          </span>
                          {gmailConnectorText(gt, choice)}
                        </span>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          aria-label={gt`Connect ${{ email: choice.email }} via ${{ connector: choice.connector }}`}
                          onClick={() => void connect(choice)}
                        >
                          {connecting === choice ? <Spinner size="xs" aria-hidden /> : null}
                          <T>Connect</T>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p role="status">{gt`No new Gmail accounts found for ${{ name: bot.name }}.`}</p>
              )}
              {picker.result.incomplete ? (
                <p role="status">
                  <T>Some Gmail connectors couldn't be checked.</T>
                </p>
              ) : null}
              {ambiguous ? (
                <p role="status">{gt`A connector returned the same address twice. Check the accounts on ${{ host }} and try again.`}</p>
              ) : null}
              {alreadyBound ? (
                <p>{gt`To switch sources, disconnect the account in Settings → Add-ons → Matter Bots on ${{ host }} first. This removes access for all bots.`}</p>
              ) : null}
            </>
          )}
          {picker.phase !== "looking" ? (
            <p>{gt`For scheduled checks, connect Gmail in Claude Code on ${{ host }} or enable a signed-in MCP server for all projects. Use a name like gmail or google-workspace and check that it offers a profile, message search and thread reading.`}</p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            {picker.phase !== "looking" ? (
              <>
                <HostToolsLink environmentId={environmentId} />
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void discover()}>
                  <T>Look again</T>
                </Button>
              </>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              disabled={connecting !== null}
              onClick={() => {
                attempts.current += 1;
                setPicker(null);
              }}
            >
              {picker.phase === "looking" ? gt`Cancel` : gt`Done`}
            </Button>
          </div>
        </div>
      ) : null}
      {state.data && !legacy && (accounts.length > 0 || alreadyBound) && onPrimary ? (
        <div className="flex justify-end px-3 py-2 sm:px-4">
          <Button
            size="xs"
            variant="outline"
            render={<Link to="/settings/addons" hash={GMAIL_SETUP_HASH} />}
          >
            <T>Manage accounts</T>
          </Button>
        </div>
      ) : null}
      {state.data && !legacy && state.error ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground sm:px-4"
        >
          {gt`Couldn't refresh: ${{ error: gmailErrorText(gt, state.error, "load") }}`}
          <Button
            size="xs"
            variant="outline"
            disabled={state.loading}
            onClick={() => setReloads((count) => count + 1)}
          >
            <T>Retry</T>
          </Button>
        </div>
      ) : null}
    </SettingsSection>
  );
}
