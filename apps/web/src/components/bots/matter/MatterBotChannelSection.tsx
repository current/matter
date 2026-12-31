import type { MatterBotChannelStatus } from "@t3tools/contracts/matterBotChannels";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { matterBotErrorMessage, useMatterBotsQuery } from "./matterBotsApi";
import { matterBotChannelApi } from "./matterBotChannelApi";

/** Per-bot Telegram or Discord connection, sender allow list and status. */
export function MatterBotChannelSection({
  config,
  bot,
  channel,
}: {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
  channel: "telegram" | "discord";
}) {
  const gt = useGT();
  const [reload, setReload] = useState(0);
  const status = useMatterBotsQuery(`${channel}:${bot.id}:${reload}`, (signal) =>
    matterBotChannelApi.status(config, channel, bot.id, signal),
  );
  const [token, setToken] = useState("");
  const [allowlist, setAllowlist] = useState<string | null>(null);
  const [webhookUrl, setWebhookUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<"connect" | "disconnect" | "save" | "reconnect" | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const current = status.data;
  const loading = current === null && status.loading;
  const loadFailed = current === null && status.error !== null;
  const dirty = allowlist !== null || webhookUrl !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the displayed connection state in step with the host while this section is visible
  useEffect(() => {
    if (!current || status.loading) return;
    const timer = window.setTimeout(
      () => setReload((value) => value + 1),
      current.state === "connecting" ? 2_000 : 15_000,
    );
    return () => window.clearTimeout(timer);
  }, [current, status.loading]);
  const channelName = channel === "telegram" ? gt`Telegram` : gt`Discord`;
  const saveError = (error: unknown, title: string) =>
    toastManager.add({ type: "error", title, description: matterBotErrorMessage(error) });
  const refresh = () => setReload((value) => value + 1);
  const isStatus = (value: unknown): value is MatterBotChannelStatus =>
    typeof value === "object" &&
    value !== null &&
    "botId" in value &&
    "token" in value &&
    "state" in value;
  const run = async (kind: NonNullable<typeof busy>, work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(kind);
    try {
      const result = await work();
      if (isStatus(result)) status.setData(result);
      if (kind === "connect") setToken("");
      refresh();
    } catch (error) {
      saveError(error, gt`Could not save ${{ channel: channelName }}`);
    }
    setBusy(null);
  };
  const allowlistValue = allowlist ?? current?.allowlist.join("\n") ?? "";
  const webhookValue = webhookUrl ?? current?.webhookUrl ?? "";
  const stateText = !current?.token
    ? gt`Not connected`
    : current.state === "connected"
      ? gt`Connected`
      : current.state === "connecting"
        ? gt`Connecting…`
        : gt`Connection error`;
  const account = current?.account
    ? ((current.account.username ? `@${current.account.username}` : current.account.name) ??
      current.account.id)
    : null;

  return (
    <SettingsSection title={channelName}>
      <SettingsRow
        title={gt`Connection`}
        description={
          channel === "telegram"
            ? gt`Connect the Telegram bot token from BotFather. It is stored only on this host and is never shown again.`
            : gt`Connect the Discord bot token from the developer portal. First turn on Bot → Privileged Gateway Intents → Message Content Intent, install the bot in a test server, and give it View Channel, Send Messages and Read Message History there. The token is stored only on this host and is never shown again.`
        }
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {loading ? (
              <span className="text-xs text-muted-foreground" role="status">
                <T>Loading connection…</T>
              </span>
            ) : loadFailed ? (
              <>
                <span className="text-xs text-destructive-foreground" role="alert">
                  {matterBotErrorMessage(status.error)}
                </span>
                <Button size="sm" variant="outline" disabled={status.loading} onClick={refresh}>
                  <T>Retry</T>
                </Button>
              </>
            ) : current?.token ? (
              <>
                <span className="text-xs text-muted-foreground" role="status">
                  {stateText}
                  {account ? ` · ${account}` : ""}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() =>
                    void run("reconnect", () =>
                      matterBotChannelApi.reconnect(config, channel, bot.id),
                    )
                  }
                >
                  <T>Reconnect</T>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => setConfirmDisconnect(true)}
                >
                  <T>Disconnect</T>
                </Button>
              </>
            ) : (
              <>
                <Input
                  size="sm"
                  type="password"
                  className="w-56"
                  value={token}
                  placeholder={channel === "telegram" ? "123456:…" : gt`Bot token`}
                  aria-label={gt`${{ channel: channelName }} bot token`}
                  autoComplete="off"
                  onChange={(event) => setToken(event.target.value)}
                />
                <Button
                  size="sm"
                  disabled={busy !== null || !token.trim()}
                  onClick={() =>
                    void run("connect", () =>
                      matterBotChannelApi.connect(config, channel, bot.id, token.trim()),
                    )
                  }
                >
                  {busy === "connect" ? gt`Checking…` : gt`Connect`}
                </Button>
              </>
            )}
          </div>
        }
      />
      {current?.detail ? (
        <p
          role={current.state === "connected" ? "status" : "alert"}
          className={`px-3 pb-2 text-xs sm:px-4 ${
            current.state === "connected"
              ? "text-warning-foreground"
              : "text-destructive-foreground"
          }`}
        >
          {current.detail}
        </p>
      ) : null}
      {current && status.error !== null ? (
        <p
          role="alert"
          className="flex items-center gap-2 px-3 pb-2 text-xs text-destructive-foreground sm:px-4"
        >
          <T>Could not refresh the connection.</T>
          <button
            type="button"
            className="underline underline-offset-2 disabled:opacity-64"
            disabled={status.loading}
            onClick={refresh}
          >
            <T>Retry</T>
          </button>
        </p>
      ) : null}
      {channel === "telegram" ? (
        <SettingsRow
          title={gt`Telegram webhook`}
          description={gt`The public HTTPS base address of this Matter host. Leave it empty for long polling; save one before connecting only when Telegram can reach that address.`}
          control={
            <label className="flex w-full max-w-lg flex-col gap-1 text-xs font-medium text-muted-foreground">
              <T>Webhook URL (optional)</T>
              <Input
                size="sm"
                value={webhookValue}
                placeholder="https://bots.example.com"
                disabled={!current || busy !== null}
                onChange={(event) => setWebhookUrl(event.target.value)}
              />
            </label>
          }
        />
      ) : null}
      <SettingsRow
        title={gt`Allowed senders`}
        description={
          channel === "telegram"
            ? gt`One Telegram user id or @username per line. An empty list allows nobody. Add your own id or username, save, then send the bot a DM to test it; strangers get one polite refusal.`
            : gt`One Discord user id or username per line. An empty list allows nobody. Add your own id or username, save, then send @Bot hello in its test server; strangers get one polite refusal.`
        }
        control={
          <div className="flex w-full max-w-lg flex-col items-stretch gap-2">
            <Textarea
              rows={4}
              value={allowlistValue}
              aria-label={gt`Allowed ${{ channel: channelName }} senders`}
              placeholder={
                channel === "telegram" ? gt`123456789\n@chris` : gt`123456789012345678\nchris`
              }
              disabled={!current || busy !== null}
              onChange={(event) => setAllowlist(event.target.value)}
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">
                {channel === "telegram" ? (
                  <T>Polling is the default; a webhook is used only after you save a URL.</T>
                ) : (
                  <T>
                    Discord answers direct messages, mentions and replies. For the first test, save
                    your username and send @Bot hello in its test server.
                  </T>
                )}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy !== null || !current || !dirty}
                onClick={() =>
                  void run("save", async () => {
                    const saved = await matterBotChannelApi.saveSettings(config, channel, bot.id, {
                      allowlist: allowlistValue
                        .split(/\n|,/)
                        .map((entry) => entry.trim())
                        .filter(Boolean),
                      webhookUrl: channel === "telegram" ? webhookValue.trim() || null : null,
                    });
                    setAllowlist(null);
                    setWebhookUrl(null);
                    return saved;
                  })
                }
              >
                {busy === "save" ? gt`Saving…` : gt`Save`}
              </Button>
            </div>
          </div>
        }
      />
      <AlertDialog open={confirmDisconnect} onOpenChange={setConfirmDisconnect}>
        <AlertDialogPopup className="max-w-md" data-matter-alert="">
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Disconnect ${{ channel: channelName }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`${{ name: bot.name }} stops answering on ${{ channel: channelName }}. Its token is removed from this host, so connecting again requires pasting the token.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm-multiline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              size="sm-multiline"
              onClick={() => {
                setConfirmDisconnect(false);
                void run("disconnect", () =>
                  matterBotChannelApi.disconnect(config, channel, bot.id),
                );
              }}
            >
              <T>Disconnect</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsSection>
  );
}
