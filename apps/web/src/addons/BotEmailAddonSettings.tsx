import { AGENTMAIL_FREE_INBOX_LIMIT, type MatterBotEmailAccountInbox } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../confirmDialog";
import { matterBotEmailApi } from "../components/bots/matter/matterBotEmailApi";
import { matterBotErrorMessage, useMatterBotsQuery } from "../components/bots/matter/matterBotsApi";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { useMatterApiConfig } from "./matterApi";

/**
 * Bot Email's card in Settings → Add-ons: the AgentMail key (write-only; the server never returns
 * it) and every inbox on the account, so a retired bot's inbox can still be deleted.
 */
export function BotEmailAddonSettings({ canWrite }: { canWrite: boolean }) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const [reloads, setReloads] = useState(0);
  const account = useMatterBotsQuery(config ? `email-account:${reloads}` : null, () =>
    matterBotEmailApi.account(config!),
  );
  const configured = account.data?.configured ?? false;
  const inboxes = useMatterBotsQuery(config && configured ? `email-inboxes:${reloads}` : null, () =>
    matterBotEmailApi.accountInboxes(config!),
  );
  const [key, setKey] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  const save = async (value: string) => {
    if (!config) return;
    setSaving(true);
    try {
      await matterBotEmailApi.saveKey(config, value);
      setKey("");
      setEditing(false);
      setReloads((count) => count + 1);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not save the key`,
        description: matterBotErrorMessage(error),
      });
    }
    setSaving(false);
  };
  const removeKey = async () => {
    const message = gt`Remove the AgentMail key? Bots stop receiving and sending mail until you add one again.`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (confirmed) await save("");
  };
  const remove = async (inbox: MatterBotEmailAccountInbox) => {
    if (!config) return;
    const message =
      inbox.botName !== null && !inbox.botRetired
        ? gt`Delete ${{ address: inbox.address }}? ${{ name: inbox.botName }} stops receiving mail there, its mail is deleted on AgentMail, and the address can't be used again.`
        : gt`Delete ${{ address: inbox.address }}? Its mail is deleted on AgentMail and the address can't be used again.`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    try {
      await matterBotEmailApi.deleteAccountInbox(config, inbox.inboxId);
      setReloads((count) => count + 1);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not delete the inbox`,
        description: matterBotErrorMessage(error),
      });
    }
  };

  if (!config) {
    return (
      <p className="text-xs text-muted-foreground" role="status">
        {gt`Connect to this computer to manage Bot Email.`}
      </p>
    );
  }
  if (!account.data)
    return account.error ? (
      <div
        className="flex flex-wrap items-center gap-2 text-xs text-destructive-foreground"
        role="alert"
      >
        <span>{matterBotErrorMessage(account.error)}</span>
        <Button size="xs" variant="outline" onClick={() => setReloads((count) => count + 1)}>
          {gt`Retry`}
        </Button>
      </div>
    ) : (
      <Spinner className="size-4" />
    );
  const list = inboxes.data ?? [];
  return (
    <div className="flex flex-col gap-3" data-matter-bot-email-settings="">
      {configured && !editing ? (
        <div className="flex items-center justify-between gap-3">
          <span className="flex flex-col">
            <span>
              <T>AgentMail API key</T>
            </span>
            <span className="text-xs text-muted-foreground">
              <T>Saved on this computer. Matter never shows it again.</T>
            </span>
          </span>
          <span className="flex items-center gap-2">
            <Button
              size="xs"
              variant="outline"
              disabled={!canWrite || saving}
              onClick={() => setEditing(true)}
            >
              <T>Replace</T>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={!canWrite || saving}
              onClick={() => void removeKey()}
            >
              <T>Remove</T>
            </Button>
          </span>
        </div>
      ) : (
        <form
          className="flex flex-col gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (key.trim()) void save(key);
          }}
        >
          <span className="text-xs text-muted-foreground">
            <T>AgentMail API key</T>
          </span>
          <span className="flex items-center gap-2">
            <Input
              size="sm"
              type="password"
              autoComplete="off"
              value={key}
              disabled={!canWrite || saving}
              placeholder="am_…"
              aria-label={gt`AgentMail API key`}
              onChange={(event) => setKey(event.target.value)}
            />
            <Button size="xs" type="submit" disabled={!canWrite || saving || !key.trim()}>
              {saving ? <Spinner className="size-3" /> : null}
              <T>Save key</T>
            </Button>
            {editing ? (
              <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
                <T>Cancel</T>
              </Button>
            ) : null}
          </span>
          <span className="text-xs text-muted-foreground">
            <T>
              Make a key at{" "}
              <a
                className="inline-flex items-center gap-0.5 underline underline-offset-2"
                href="https://console.agentmail.to"
                target="_blank"
                rel="noreferrer"
              >
                console.agentmail.to
                <ExternalLinkIcon className="size-3" aria-hidden />
              </a>
              . The free plan has <Var>{AGENTMAIL_FREE_INBOX_LIMIT}</Var> inboxes and 100 emails a
              day.
            </T>
          </span>
        </form>
      )}
      {configured ? (
        <section className="flex flex-col gap-1.5" aria-label={gt`Inboxes`}>
          <span className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <T>Inboxes</T>
            <span className="font-normal">
              {list.length <= AGENTMAIL_FREE_INBOX_LIMIT
                ? gt`${{ used: list.length }} of ${{ limit: AGENTMAIL_FREE_INBOX_LIMIT }} on the free plan`
                : gt`${{ used: list.length }} inboxes`}
            </span>
          </span>
          {inboxes.loading && !inboxes.data ? (
            <Spinner className="size-4" />
          ) : list.length === 0 ? (
            <span className="text-xs text-muted-foreground">
              <T>No inboxes yet. Create one on a bot's Email tab.</T>
            </span>
          ) : (
            <ul className="flex flex-col gap-1">
              {list.map((inbox) => (
                <li key={inbox.inboxId} className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-sm">{inbox.address}</span>
                    <span className="text-xs text-muted-foreground">
                      {inbox.botName === null
                        ? gt`Not used by a bot`
                        : inbox.botRetired
                          ? gt`${{ name: inbox.botName }} (retired)`
                          : inbox.botName}
                    </span>
                  </span>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!canWrite}
                    onClick={() => void remove(inbox)}
                  >
                    <T>Delete</T>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
