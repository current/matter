import { AuthSettingsWriteScope } from "@t3tools/contracts";
import { part, plural, T, useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { requestConfirmDialog } from "../confirmDialog";
import {
  GmailAccessSelect,
  gmailErrorText,
  useGmailAccessCopy,
} from "../components/bots/matter/MatterBotGmail";
import {
  gmailAccess,
  gmailErrorCode,
  MATTER_BOT_GMAIL_ACCESS,
  matterBotGmailApi,
  type MatterBotGmailAccess,
  type MatterBotGmailAccount,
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
import { useMatterApiConfig } from "./matterApi";

type Picker =
  | { readonly phase: "looking" }
  | { readonly phase: "ready"; readonly emails: ReadonlyArray<string> }
  | { readonly phase: "failed"; readonly error: unknown };

/**
 * Gmail in Matter Bots' card in Settings → Add-ons: connect Gmail accounts already signed in to
 * Aside on this computer, then pick what each bot may do in each one. Aside is asked only on
 * Connect Gmail, since asking wakes it.
 */
export function BotGmailAddonSettings({ canWrite }: { canWrite: boolean }) {
  const gt = useGT();
  const copy = useGmailAccessCopy();
  const config = useMatterApiConfig();
  const canManage =
    useEnvironmentScope(usePrimaryEnvironmentId(), AuthSettingsWriteScope) && canWrite;
  const revision = useMatterBotsRevision();
  const [reloads, setReloads] = useState(0);
  const state = useMatterBotsQuery(config ? `gmail:${revision}:${reloads}` : null, () =>
    matterBotGmailApi.state(config!),
  );
  const bots = useMatterBotsQuery(config ? `gmail-bots:${revision}` : null, () =>
    matterBotsApi.list(config!),
  );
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
      if (gmailErrorCode(error) === "not_found") reload();
    }
    setBusy(null);
  };

  // Each look counts, so one closed or started again can't land late.
  const lookups = useRef(0);
  const discover = async () => {
    if (!config) return;
    const lookup = ++lookups.current;
    setPicker({ phase: "looking" });
    const next: Picker = await matterBotGmailApi.discover(config).then(
      (emails) => ({ phase: "ready", emails }),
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
  const connect = async (email: string) => {
    if (!config) return;
    await write(`connect:${email}`, "connect", gt`Could not connect ${{ email }}`, () =>
      matterBotGmailApi.connect(config, email),
    );
  };
  const disconnect = async (email: string) => {
    if (!config) return;
    const message = gt`Disconnect ${{ email }}? Bots lose all access to it. Aside stays signed in, and no mail is changed.`;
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
    if (!config) return;
    setPendingAccess({ email, botId, access });
    await write(
      `access:${email}:${botId}`,
      "access",
      gt`Could not change ${{ name }}'s access to ${{ email }}`,
      () => matterBotGmailApi.setAccess(config, email, botId, access),
    );
    setPendingAccess(null);
  };

  if (!state.data)
    return state.error ? (
      <div className="flex items-center justify-between gap-3 text-sm" role="alert">
        <span className="text-xs text-muted-foreground">
          {gmailErrorText(gt, state.error, "load")}
        </span>
        <Button size="xs" variant="outline" disabled={state.loading} onClick={reload}>
          <T>Retry</T>
        </Button>
      </div>
    ) : (
      <Spinner className="size-4" aria-label={gt`Loading Gmail accounts`} />
    );

  const accounts = state.data.accounts;
  const connected = new Set(accounts.map((account) => account.email.toLowerCase()));
  const live = (bots.data ?? [])
    .filter((bot) => bot.archivedAt === null)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));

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
              Let bots use Gmail accounts already signed in to Aside on this computer, and choose
              what each bot may do in each one. The Aside add-on doesn't need to be on.
            </T>
          </span>
        </span>
        <Button
          ref={connectButton}
          size="xs"
          variant="outline"
          className="shrink-0"
          disabled={!config || !canManage || picker !== null}
          onClick={() => void discover()}
          data-matter-bot-gmail-connect=""
        >
          <T>Connect Gmail…</T>
        </Button>
      </div>
      {!canManage ? (
        <p className="text-xs text-muted-foreground">
          <T>This device isn't allowed to change Gmail access on this computer.</T>
        </p>
      ) : null}

      {picker ? (
        <div
          role="group"
          aria-label={gt`Connect Gmail`}
          className="flex flex-col gap-2 rounded-lg border p-3"
          data-matter-bot-gmail-picker={picker.phase}
        >
          {picker.phase === "looking" ? (
            <p role="status" className="flex items-center gap-2 text-muted-foreground">
              <Spinner size="xs" aria-hidden="true" />
              <T>Looking for Gmail accounts signed in to Aside…</T>
            </p>
          ) : picker.phase === "failed" ? (
            <p role="alert" className="text-muted-foreground">
              {gmailErrorText(gt, picker.error, "discover")}
            </p>
          ) : picker.emails.length === 0 ? (
            <p role="status" className="text-muted-foreground">
              <T>
                No Gmail account is signed in to Aside on this computer. Sign in to Gmail in Aside,
                then look again.
              </T>
            </p>
          ) : (
            <>
              <p role="status" className="text-xs text-muted-foreground">
                {picker.emails.every((email) => connected.has(email.toLowerCase()))
                  ? gt`Every Gmail account signed in to Aside is connected.`
                  : gt`Gmail accounts signed in to Aside:`}
              </p>
              <ul className="flex flex-col gap-1">
                {picker.emails.map((email) => (
                  <li key={email} className="flex min-h-7 items-center justify-between gap-3">
                    <span className="min-w-0 truncate">{email}</span>
                    {connected.has(email.toLowerCase()) ? (
                      <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                        <CheckIcon aria-hidden className="size-3.5" />
                        <T>Connected</T>
                      </span>
                    ) : (
                      <Button
                        size="xs"
                        className="shrink-0"
                        disabled={busy !== null}
                        aria-label={gt`Connect ${{ email }}`}
                        onClick={() => void connect(email)}
                      >
                        {busy === `connect:${email}` ? <Spinner className="size-3" /> : null}
                        <T>Connect</T>
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="flex justify-end gap-2">
            {picker.phase === "failed" ||
            (picker.phase === "ready" && picker.emails.length === 0) ? (
              <Button size="xs" variant="outline" onClick={() => void discover()}>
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
        <ul className="flex flex-col gap-2" aria-label={gt`Connected Gmail accounts`}>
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

      {accounts.length > 0 ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {MATTER_BOT_GMAIL_ACCESS.filter((access) => access !== "off").map((access) => (
            <div key={access} className="contents">
              <dt className="font-medium">{copy[access].label}</dt>
              <dd>{copy[access].description}</dd>
            </div>
          ))}
        </dl>
      ) : null}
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
  const count = bots.filter((bot) => gmailAccess(account, bot.id) !== "off").length;
  return (
    <li
      className="flex flex-col gap-2 rounded-lg border p-3"
      data-matter-bot-gmail-account=""
      aria-label={account.email}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <span className="break-all">{account.email}</span>
          <span className="text-xs text-muted-foreground">
            {count === 0
              ? gt`No bot has access yet.`
              : gt`${plural({ count }, { one: part`${{ count }} bot has access.`, other: part`${{ count }} bots have access.` })}`}
          </span>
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
      {botsLoading ? (
        <Spinner className="size-4" aria-label={gt`Loading bots`} />
      ) : botsError ? (
        <p className="text-xs text-muted-foreground" role="alert">
          {gt`Couldn't load bots: ${{ error: matterBotErrorMessage(botsError) }}`}
        </p>
      ) : bots.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No bots yet. Create one under Crew in the sidebar, then choose its access here.</T>
        </p>
      ) : (
        <ul className="flex flex-col gap-1 border-t pt-2">
          {bots.map((bot) => {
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
