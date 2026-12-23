import { MATTER_SLACK_APP_MANIFEST, type MatterBotSlackStatus } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { CheckIcon, ChevronDownIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { requestConfirmDialog } from "../confirmDialog";
import { matterBotSlackApi } from "../components/bots/matter/matterBotSlackApi";
import {
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "../components/bots/matter/matterBotsApi";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { useMatterApiConfig } from "./matterApi";

const MANIFEST = JSON.stringify(MATTER_SLACK_APP_MANIFEST, null, 2);
const STATUS_DOT: Record<MatterBotSlackStatus["state"], string> = {
  needs_tokens: "bg-muted-foreground/48",
  connecting: "bg-info",
  connected: "bg-success",
  error: "bg-destructive",
};
/** How soon the card reads the link again: quickly while it comes up, slowly once it rests. */
const REFRESH_MS: Record<MatterBotSlackStatus["state"], number | null> = {
  needs_tokens: null,
  connecting: 1500,
  connected: 15_000,
  error: 15_000,
};

type Tokens = { botToken?: string; appToken?: string };

/**
 * Bot Slack's card in Settings → Add-ons: the Slack app to create (a manifest to paste), its two
 * tokens (write-only; the server never returns them), the Socket Mode link, and which bot
 * answers DMs.
 */
export function BotSlackAddonSettings({ canWrite }: { canWrite: boolean }) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const [reloads, setReloads] = useState(0);
  const status = useMatterBotsQuery(config ? `slack-status:${reloads}` : null, () =>
    matterBotSlackApi.status(config!),
  );
  const revision = useMatterBotsRevision();
  const bots = useMatterBotsQuery(config ? `slack-bots:${revision}` : null, () =>
    matterBotsApi.list(config!),
  );
  const [showSetup, setShowSetup] = useState(false);
  // One save at a time: each save reads the other token on the server.
  const [saving, setSaving] = useState<keyof Tokens | "reconnect" | null>(null);
  const data = status.data;
  const reload = () => setReloads((count) => count + 1);
  // Re-armed after every read, failed or not, so a dropped request never stops the refresh.
  const settledRead = status.loading ? null : reloads;
  const delay = status.error ? 5000 : data ? REFRESH_MS[data.state] : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-reads the server's link state while the card is open, since it changes in the background
  useEffect(() => {
    if (settledRead === null || delay === null) return;
    const timer = setTimeout(() => setReloads(settledRead + 1), delay);
    return () => clearTimeout(timer);
  }, [settledRead, delay]);

  /** Null when saved, else what to say beside the field. */
  const save = async (field: keyof Tokens, value: string) => {
    if (!config) return gt`Couldn't connect to Slack.`;
    setSaving(field);
    const failed = await matterBotSlackApi.saveTokens(config, { [field]: value }).then(
      () => null,
      (error: unknown) => slackErrorText(gt, matterBotErrorMessage(error)),
    );
    setSaving(null);
    if (failed === null) reload();
    return failed;
  };
  const reconnect = async () => {
    if (!config) return;
    setSaving("reconnect");
    try {
      await matterBotSlackApi.reconnect(config);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Couldn't connect to Slack.`,
        description: matterBotErrorMessage(error),
      });
    }
    setSaving(null);
    reload();
  };
  const setDefault = async (botId: string) => {
    if (!config) return;
    try {
      await matterBotSlackApi.setDefaultBot(config, botId);
      reload();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not change the bot for DMs`,
        description: matterBotErrorMessage(error),
      });
    }
  };

  if (!config) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        {gt`Connect to this computer to manage Bot Slack.`}
      </p>
    );
  }
  if (!data)
    return status.error ? (
      <div
        className="flex flex-wrap items-center gap-2 text-xs text-destructive-foreground"
        role="alert"
      >
        <span>{matterBotErrorMessage(status.error)}</span>
        <Button size="xs" variant="outline" onClick={reload}>
          {gt`Retry`}
        </Button>
      </div>
    ) : (
      <Spinner className="size-4" />
    );
  const ready = data.botToken && data.appToken;
  const live = (bots.data ?? [])
    .filter((bot) => bot.archivedAt === null)
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
  const dmBot = live.find((bot) => bot.id === data.defaultBotId) ?? live[0];
  const statusText =
    data.state === "needs_tokens"
      ? data.botToken || data.appToken
        ? gt`Add the other token to connect.`
        : gt`Not connected. Create the Slack app, then add its two tokens.`
      : data.state === "connecting" && bots.data !== undefined && live.length === 0
        ? gt`Off while this computer hosts no bots. Slack connects when one is added.`
        : data.state === "connecting"
          ? gt`Connecting to Slack…`
          : data.state === "connected"
            ? data.team
              ? gt`Connected to ${{ team: data.team }} as @${{ user: data.botUser ?? "matter" }}.`
              : gt`Connected to Slack.`
            : slackErrorText(gt, data.detail ?? "");
  // The last state is kept on screen; say when it can't be refreshed.
  const stale = status.error !== null && status.error !== undefined;

  return (
    <div className="flex flex-col gap-4 pb-3 text-sm" data-matter-bot-slack-settings="">
      <div className="flex flex-col gap-1">
        <div className="flex min-h-6 items-center justify-between gap-3">
          <p
            role="status"
            data-matter-bot-slack-state={data.state}
            className="flex min-w-0 items-center gap-2 text-muted-foreground"
          >
            {data.state === "connecting" ? (
              <Spinner size="xs" aria-hidden="true" />
            ) : (
              <span
                aria-hidden="true"
                className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[data.state])}
              />
            )}
            <span className="min-w-0">{statusText}</span>
          </p>
          {stale ? (
            <span className="shrink-0 text-xs text-muted-foreground" role="status">
              <T>Can't reach this computer. Retrying…</T>
            </span>
          ) : null}
          {data.state === "error" ? (
            <Button
              size="xs"
              variant="outline"
              disabled={!canWrite || saving !== null}
              onClick={() => void reconnect()}
            >
              {saving === "reconnect" ? <Spinner className="size-3" /> : null}
              <T>Try again</T>
            </Button>
          ) : null}
        </div>
        {data.state === "connected" && dmBot ? (
          <p className="ps-3.5 text-xs text-muted-foreground" data-matter-bot-slack-try="">
            <T>
              Try it: DMs to the app go to <Var>{dmBot.name}</Var>. In a channel the app is in, type
              @, pick the app from Slack's list, then write{" "}
              <code className="font-mono">
                <Var>{`${dmBot.handle}: hello`}</Var>
              </code>
              .
            </T>
          </p>
        ) : null}
      </div>

      {ready ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="self-start"
          aria-expanded={showSetup}
          onClick={() => setShowSetup((shown) => !shown)}
        >
          <T>Slack app setup</T>
          <ChevronDownIcon
            aria-hidden
            className={cn("transition-transform", showSetup && "rotate-180")}
          />
        </Button>
      ) : null}
      {!ready || showSetup ? <SetupSteps /> : null}

      <div className="flex flex-col gap-3">
        <TokenField
          label={gt`Bot token`}
          hint={gt`OAuth & Permissions → Bot User OAuth Token`}
          placeholder="xoxb-…"
          prefix="xoxb-"
          saved={data.botToken}
          canWrite={canWrite}
          busy={saving !== null}
          saving={saving === "botToken"}
          onSave={(value) => save("botToken", value)}
        />
        <TokenField
          label={gt`App-level token`}
          hint={gt`Basic Information → App-Level Tokens, with connections:write`}
          placeholder="xapp-…"
          prefix="xapp-"
          saved={data.appToken}
          canWrite={canWrite}
          busy={saving !== null}
          saving={saving === "appToken"}
          onSave={(value) => save("appToken", value)}
        />
      </div>

      {bots.data && live.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <T>No bots yet. Create one under Crew in the sidebar, and it answers DMs to the app.</T>
        </p>
      ) : live.length > 0 ? (
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 flex-col">
            <span>
              <T>DMs go to</T>
            </span>
            <span className="text-xs text-muted-foreground">
              <T>
                Also mentions that name no bot, unless their thread or channel already has one. To
                reach another bot, start with its handle and a colon.
              </T>
            </span>
          </span>
          <Select
            value={dmBot?.id ?? ""}
            onValueChange={(value) => value && void setDefault(value)}
            disabled={!canWrite}
          >
            <SelectTrigger size="sm" className="w-44 shrink-0" aria-label={gt`DMs go to`}>
              <SelectValue>{dmBot ? `${dmBot.name} · @${dmBot.handle}` : null}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {live.map((bot) => (
                <SelectItem key={bot.id} value={bot.id}>
                  {bot.name} · @{bot.handle}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      ) : null}
    </div>
  );
}

function SetupSteps() {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <ol className="flex list-decimal flex-col gap-2 ps-5 text-muted-foreground marker:text-xs">
      <li>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <T>Copy the app manifest, then create the app from it.</T>
          <span className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              aria-label={isCopied ? gt`Copied` : gt`Copy manifest`}
              onClick={() => copyToClipboard(MANIFEST, undefined)}
              data-matter-bot-slack-copy-manifest=""
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
              {isCopied ? <T>Copied</T> : <T>Copy manifest</T>}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              render={
                <a href="https://api.slack.com/apps?new_app=1" target="_blank" rel="noreferrer" />
              }
            >
              <T>Open Slack apps</T>
              <ExternalLinkIcon aria-hidden />
            </Button>
          </span>
        </span>
        <span className="mt-0.5 block text-xs">
          <T>
            Create New App → From a manifest → pick your workspace → JSON → paste → Next → Create.
          </T>
        </span>
      </li>
      <li>
        <T>
          Click Install to Workspace and allow it, then copy the bot token into the field below.
        </T>
      </li>
      <li>
        <T>
          Under Basic Information, generate an app-level token with the connections:write scope.
        </T>
      </li>
    </ol>
  );
}

function TokenField({
  label,
  hint,
  placeholder,
  prefix,
  saved,
  canWrite,
  busy,
  saving,
  onSave,
}: {
  label: string;
  hint: string;
  placeholder: string;
  prefix: string;
  saved: boolean;
  canWrite: boolean;
  /** Any token is saving: the server takes one at a time. */
  busy: boolean;
  saving: boolean;
  onSave: (value: string) => Promise<string | null>;
}) {
  const gt = useGT();
  const hintId = useId();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  // Where focus goes back to once editing ends: the row's Replace button.
  const returnFocus = useRef(false);
  const stopEditing = () => {
    returnFocus.current = true;
    setValue("");
    setError(null);
    setEditing(false);
  };
  const commit = async (next: string) => {
    const failed = await onSave(next);
    if (failed === null) stopEditing();
    else setError(failed);
  };
  const remove = async () => {
    const message = gt`Remove the ${{ label }}? Bots stop hearing from Slack until you add it again.`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (confirmed) await commit("");
  };
  const wrongPrefix = value.trim() !== "" && !value.trim().startsWith(prefix);

  if (saved && !editing)
    return (
      <div className="flex items-center justify-between gap-3" data-matter-bot-slack-token="saved">
        <span className="flex min-w-0 flex-col">
          <span>{label}</span>
          {error ? (
            <span className="text-xs text-destructive-foreground" role="alert">
              {error}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              <T>Saved on this computer. Matter never shows it again.</T>
            </span>
          )}
        </span>
        <span className="flex items-center gap-2">
          <Button
            ref={(node) => {
              if (node && returnFocus.current) {
                returnFocus.current = false;
                node.focus();
              }
            }}
            size="xs"
            variant="outline"
            disabled={!canWrite || busy}
            aria-label={gt`Replace the ${{ label }}`}
            onClick={() => {
              setError(null);
              setEditing(true);
            }}
          >
            <T>Replace</T>
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!canWrite || busy}
            aria-label={gt`Remove the ${{ label }}`}
            onClick={() => void remove()}
          >
            <T>Remove</T>
          </Button>
        </span>
      </div>
    );
  return (
    <form
      className="flex flex-col gap-1"
      data-matter-bot-slack-token="empty"
      onKeyDown={(event) => {
        if (event.key === "Escape" && editing) {
          event.stopPropagation();
          stopEditing();
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim() && !wrongPrefix) void commit(value);
      }}
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2">
        <Input
          size="sm"
          type="password"
          autoComplete="off"
          spellCheck={false}
          // A Replace click hands focus here.
          autoFocus={editing}
          value={value}
          disabled={!canWrite || busy}
          placeholder={placeholder}
          aria-label={label}
          aria-describedby={hintId}
          aria-invalid={wrongPrefix || error !== null}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
        />
        <Button
          size="xs"
          type="submit"
          disabled={!canWrite || busy || !value.trim() || wrongPrefix}
          aria-label={gt`Save the ${{ label }}`}
        >
          {saving ? <Spinner className="size-3" /> : null}
          <T>Save</T>
        </Button>
        {editing ? (
          <Button size="xs" variant="ghost" onClick={stopEditing}>
            <T>Cancel</T>
          </Button>
        ) : null}
      </span>
      <span
        id={hintId}
        className={cn(
          "text-xs",
          wrongPrefix || error ? "text-destructive-foreground" : "text-muted-foreground",
        )}
        role={wrongPrefix || error ? "alert" : undefined}
      >
        {wrongPrefix ? gt`This token starts with ${{ prefix }}.` : (error ?? hint)}
      </span>
    </form>
  );
}

/** Slack's error codes in plain words; anything else as Slack said it. */
function slackErrorText(gt: ReturnType<typeof useGT>, code: string) {
  switch (code) {
    case "invalid_auth":
    case "not_authed":
    case "token_revoked":
    case "account_inactive":
      return gt`Slack rejected a token. Copy it again from the app's settings.`;
    case "not_allowed_token_type":
      return gt`That's the wrong kind of token for this field.`;
    case "app_unverified":
      return gt`Couldn't check that both tokens are from the same Slack app. Trying again soon.`;
    case "app_mismatch":
      return gt`The two tokens are from different Slack apps. Copy both from the same app.`;
    case "missing_scope":
      return gt`The app is missing a permission. Recreate it from the manifest, then reinstall it.`;
    case "":
      return gt`Couldn't connect to Slack.`;
    default:
      return gt`Couldn't connect to Slack: ${{ code }}`;
  }
}
