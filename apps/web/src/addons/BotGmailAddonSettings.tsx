import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT } from "gt-react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { requestConfirmDialog } from "../confirmDialog";
import {
  GmailAccessSelect,
  gmailConnectorText,
  gmailErrorText,
} from "../components/bots/matter/MatterBotGmail";
import {
  gmailAccess,
  gmailErrorCode,
  matterBotGmailApi,
  type MatterBotGmailAccess,
  type MatterBotGmailAccount,
  type MatterBotGmailDiscovery,
  type MatterBotGmailState,
} from "../components/bots/matter/matterBotGmailApi";
import {
  bumpMatterBots,
  matterBotsApi,
  matterBotErrorMessage,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "../components/bots/matter/matterBotsApi";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";
import { AddonCardStatus } from "./AddonCardStatus";
import { useMatterApiConfig, type MatterApiConfig } from "./matterApi";

type Picker =
  | { readonly phase: "looking" }
  | ({ readonly phase: "ready" } & MatterBotGmailDiscovery)
  | { readonly phase: "failed"; readonly error: unknown };

export function BotGmailAddonSettings({ canWrite }: { canWrite: boolean }) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const environmentId = usePrimaryEnvironmentId();
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope) && canWrite;
  // Discovery results and the host's MCP support both belong to this connection.
  return config ? (
    <GmailSettings
      key={`${environmentId}:${config.baseUrl}`}
      config={config}
      environmentId={environmentId}
      canManage={canManage}
    />
  ) : (
    <AddonCardStatus loading={gt`Loading Gmail accounts`} error={null} onRetry={() => {}} />
  );
}

function GmailSettings({
  config,
  environmentId,
  canManage,
}: {
  config: MatterApiConfig;
  environmentId: EnvironmentId | null;
  canManage: boolean;
}) {
  const gt = useGT();
  const revision = useMatterBotsRevision();
  const [reloads, setReloads] = useState(0);
  const state = useMatterBotsQuery(`gmail:${revision}:${reloads}`, () =>
    matterBotGmailApi.state(config),
  );
  const bots = useMatterBotsQuery(`gmail-bots:${revision}`, () => matterBotsApi.list(config));
  const [picker, setPicker] = useState<Picker | null>(null);
  // One write at a time: every write answers with the whole state.
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingAccess, setPendingAccess] = useState<{
    email: string;
    botId: string;
    access: MatterBotGmailAccess;
  } | null>(null);
  const connectButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const reload = () => setReloads((count) => count + 1);

  const write = async (
    key: string,
    action: "connect" | "disconnect" | "access",
    title: string,
    run: () => Promise<MatterBotGmailState>,
  ) => {
    setBusy(key);
    try {
      state.setData(await run());
      bumpMatterBots();
    } catch (error) {
      toastManager.add({
        type: "error",
        title,
        description: gmailErrorText(gt, error, action),
      });
      const code = gmailErrorCode(error);
      if (code === "not_found" || code === "invalid_request") reload();
    }
    setBusy(null);
  };

  // Each look counts, so one closed or started again can't land late.
  const lookups = useRef(0);
  const discover = async () => {
    if (!canManage || state.data?.mcp !== true) return;
    const lookup = ++lookups.current;
    setPicker({ phase: "looking" });
    const next: Picker = await matterBotGmailApi.discover(config).then(
      (result) => ({ phase: "ready", ...result }),
      (error: unknown) => ({ phase: "failed", error }),
    );
    if (lookup === lookups.current) setPicker(next);
  };
  const closePicker = () => {
    lookups.current += 1;
    // The button is disabled while the picker shows; it takes focus once it is enabled again.
    flushSync(() => setPicker(null));
    connectButton.current?.focus();
  };
  const connect = async (email: string, source: string) => {
    await write(`connect:${email}:${source}`, "connect", gt`Could not connect ${{ email }}`, () =>
      matterBotGmailApi.connect(config, email, source),
    );
  };
  const disconnect = async (email: string) => {
    const message = gt`Disconnect ${{ email }}? This removes bot access on this machine. Your connector and mail stay unchanged.`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    await write(`disconnect:${email}`, "disconnect", gt`Could not disconnect ${{ email }}`, () =>
      matterBotGmailApi.disconnect(config, email),
    );
  };
  const setAccess = async (
    email: string,
    botId: string,
    name: string,
    access: MatterBotGmailAccess,
  ) => {
    setPendingAccess({ email, botId, access });
    await write(
      `access:${email}:${botId}`,
      "access",
      gt`Could not change ${{ name }}'s access to ${{ email }}`,
      () => matterBotGmailApi.setAccess(config, email, botId, access),
    );
    setPendingAccess(null);
  };

  if (state.data?.mcp !== true)
    return state.data || state.error ? (
      <div className="flex items-center justify-between gap-3 text-sm" role="alert">
        <span className="text-xs text-muted-foreground">
          {state.data
            ? gt`Update Matter on this machine to use Gmail connectors.`
            : gmailErrorText(gt, state.error, "load")}
        </span>
        <Button size="xs" variant="outline" disabled={state.loading} onClick={reload}>
          <T>Retry</T>
        </Button>
      </div>
    ) : (
      <Spinner className="size-4" aria-label={gt`Loading Gmail accounts`} />
    );

  const accounts = state.data.accounts;
  const connected = new Set(
    accounts.filter((account) => account.connector).map((account) => account.email.toLowerCase()),
  );
  const choices =
    picker?.phase === "ready"
      ? picker.accounts.filter((account) => !connected.has(account.email.toLowerCase()))
      : [];
  const live = (bots.data ?? [])
    .filter((bot) => bot.archivedAt === null)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

  // Nobody to give mail to yet, so a first look at the add-on doesn't start with Gmail.
  if (accounts.length === 0 && bots.data && live.length === 0) return null;

  return (
    <section
      className="flex flex-col gap-3 pb-3 text-sm"
      aria-labelledby={titleId}
      data-matter-bot-gmail-settings=""
    >
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span id={titleId}>
            <T>Gmail</T>
          </span>
          <span className="text-xs text-muted-foreground">
            <T>
              Accounts from your own Gmail MCP servers, and which bots may use them. To sign in with
              Google instead, open a bot's settings and choose Connect Gmail.
            </T>
          </span>
        </span>
        <Button
          ref={connectButton}
          size="xs"
          variant="outline"
          className="shrink-0"
          disabled={!canManage || picker !== null || busy !== null}
          onClick={() => void discover()}
          data-matter-bot-gmail-connect=""
        >
          <T>Find MCP accounts</T>
        </Button>
      </div>
      {!canManage ? (
        <p className="text-xs text-muted-foreground">
          <T>This device isn't allowed to change Gmail access on this machine.</T>
        </p>
      ) : null}

      {picker && canManage ? (
        <div
          role="group"
          aria-label={gt`Connect Gmail`}
          className="flex flex-col gap-2 rounded-lg border p-3"
          data-matter-bot-gmail-picker={picker.phase}
        >
          {picker.phase === "looking" ? (
            <p role="status" className="flex items-center gap-2 text-muted-foreground">
              <Spinner size="xs" aria-hidden="true" />
              <T>Looking for Gmail connectors…</T>
            </p>
          ) : picker.phase === "failed" ? (
            <p role="alert" className="text-muted-foreground">
              {gmailErrorText(gt, picker.error, "discover")}
            </p>
          ) : picker.accounts.length === 0 && !picker.incomplete ? (
            <p role="status" className="text-muted-foreground">
              <T>No Gmail connectors found.</T>
            </p>
          ) : choices.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {choices.map((choice) => {
                const { email, source, connector } = choice;
                const key = `connect:${email}:${source}`;
                return (
                  <li key={key} className="flex min-h-7 items-center justify-between gap-3">
                    <span className="flex min-w-0 flex-col wrap-anywhere">
                      <span>{email}</span>
                      <span className="text-xs text-muted-foreground">
                        {gmailConnectorText(gt, choice)}
                      </span>
                    </span>
                    <Button
                      size="xs"
                      className="shrink-0"
                      disabled={busy !== null}
                      aria-label={gt`Connect ${{ email }} via ${{ connector }}`}
                      onClick={() => void connect(email, source)}
                    >
                      {busy === key ? <Spinner className="size-3" /> : null}
                      <T>Connect</T>
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {picker.phase === "ready" && picker.incomplete ? (
            <p role="status" className="text-xs text-muted-foreground">
              <T>Some Gmail connectors couldn't be checked.</T>
            </p>
          ) : null}
          {picker.phase === "ready" && choices.length < picker.accounts.length ? (
            <p role="status" className="text-xs text-muted-foreground">
              <T>Disconnect an account before changing its connector.</T>
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            <T>
              Accounts come from the Gmail servers in{" "}
              <Link
                to="/settings/tools"
                search={{ machine: environmentId ?? undefined }}
                hash="mcp-servers"
                className="underline underline-offset-2"
              >
                Settings → MCP servers
              </Link>
              .
            </T>
          </p>
          <div className="flex justify-end gap-2">
            {picker.phase !== "looking" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null}
                onClick={() => void discover()}
              >
                <T>Look again</T>
              </Button>
            ) : null}
            <Button size="xs" variant="ghost" onClick={closePicker}>
              {picker.phase === "looking" ? <T>Cancel</T> : <T>Done</T>}
            </Button>
          </div>
        </div>
      ) : null}

      {accounts.length === 0 ? (
        picker ? null : (
          <p className="text-xs text-muted-foreground">
            <T>No Gmail accounts connected.</T>
          </p>
        )
      ) : (
        <ul className="flex flex-col gap-2" aria-label={gt`Gmail accounts`}>
          {accounts.map((account) => (
            <AccountRow
              key={account.email}
              account={account}
              bots={live}
              botsLoading={bots.data === null && bots.error === null}
              botsError={bots.data === null ? bots.error : null}
              canManage={canManage}
              busy={busy}
              pendingAccess={pendingAccess}
              onDisconnect={() => void disconnect(account.email)}
              onAccess={(botId, name, access) => void setAccess(account.email, botId, name, access)}
            />
          ))}
        </ul>
      )}

      {state.error ? (
        <p role="status" className="text-xs text-muted-foreground">
          {gt`Couldn't refresh: ${{ error: gmailErrorText(gt, state.error, "load") }}`}
        </p>
      ) : null}
    </section>
  );
}

function AccountRow({
  account,
  bots,
  botsLoading,
  botsError,
  canManage,
  busy,
  pendingAccess,
  onDisconnect,
  onAccess,
}: {
  account: MatterBotGmailAccount;
  bots: ReadonlyArray<{ id: string; name: string; handle: string }>;
  botsLoading: boolean;
  botsError: unknown;
  canManage: boolean;
  busy: string | null;
  pendingAccess: { email: string; botId: string; access: MatterBotGmailAccess } | null;
  onDisconnect: () => void;
  onAccess: (botId: string, name: string, access: MatterBotGmailAccess) => void;
}) {
  const gt = useGT();
  const eligible =
    account.botId === undefined ? bots : bots.filter((bot) => bot.id === account.botId);
  const count = eligible.filter((bot) => gmailAccess(account, bot.id) !== "off").length;
  return (
    <li
      className="flex flex-col gap-2 rounded-lg border p-3"
      data-matter-bot-gmail-account=""
      aria-label={account.email}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="break-all">{account.email}</span>
          <span className="wrap-anywhere text-xs text-muted-foreground">
            {gmailConnectorText(gt, account)}
          </span>
          {account.connector && !botsLoading && !botsError && eligible.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              {count === 0
                ? gt`No bot has access yet.`
                : gt`${plural({ count }, { one: part`${{ count }} bot has access.`, other: part`${{ count }} bots have access.` })}`}
            </span>
          ) : null}
        </span>
        <Button
          size="xs"
          variant="destructive-outline"
          className="shrink-0"
          disabled={!canManage || busy !== null}
          aria-label={gt`Disconnect ${{ email: account.email }}`}
          onClick={onDisconnect}
        >
          {busy === `disconnect:${account.email}` ? <Spinner className="size-3" /> : null}
          <T>Disconnect</T>
        </Button>
      </div>
      {!account.connector ? null : botsLoading ? (
        <Spinner className="size-4" aria-label={gt`Loading bots`} />
      ) : botsError ? (
        <p className="text-xs text-muted-foreground" role="alert">
          {gt`Couldn't load bots: ${{ error: matterBotErrorMessage(botsError) }}`}
        </p>
      ) : eligible.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {account.botId
            ? gt`The bot that owns this connector is unavailable.`
            : gt`No bots yet. Create one under Bots in the sidebar, then choose its access here.`}
        </p>
      ) : (
        <ul className="flex flex-col gap-1 border-t pt-2">
          {eligible.map((bot) => {
            const pending =
              pendingAccess?.email === account.email && pendingAccess.botId === bot.id
                ? pendingAccess.access
                : null;
            return (
              <li key={bot.id} className="flex min-h-8 items-center justify-between gap-3">
                <span className="min-w-0 truncate">
                  {bot.name} <span className="text-xs text-muted-foreground">@{bot.handle}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {pending !== null ? <Spinner className="size-3" aria-hidden /> : null}
                  <GmailAccessSelect
                    value={pending ?? gmailAccess(account, bot.id)}
                    maxMode={account.maxMode}
                    disabled={!canManage || busy !== null}
                    label={gt`${{ name: bot.name }}'s access to ${{ email: account.email }}`}
                    onChange={(access) => onAccess(bot.id, bot.name, access)}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}
