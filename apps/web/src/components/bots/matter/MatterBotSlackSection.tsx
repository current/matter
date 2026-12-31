import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, LockIcon } from "lucide-react";
import { useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { toastManager } from "../../ui/toast";
import { matterBotErrorMessage, matterBotsApi, useMatterBotsQuery } from "./matterBotsApi";
import { matterBotSlackApi } from "./matterBotSlackApi";

/** Where a bot listens in Slack: everywhere it is named, plus channels where it hears everything. */
export function MatterBotSlackSection({
  config,
  bot,
}: {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const [saving, setSaving] = useState(false);
  // Each open asks again, so a channel the app just joined, or a pick made in another tab, shows up.
  const [opens, setOpens] = useState(0);
  const saved = useMatterBotsQuery(`slack-bot:${bot.id}:${opens}`, () =>
    matterBotSlackApi.botChannels(config, bot.id),
  );
  const channels = useMatterBotsQuery(opens > 0 ? `slack-channels:${opens}` : null, () =>
    matterBotSlackApi.channels(config),
  );
  const roster = useMatterBotsQuery(opens > 0 ? `slack-roster:${opens}` : null, () =>
    matterBotsApi.list(config),
  );
  const selected = picked ?? saved.data ?? [];
  const names = new Map((channels.data ?? []).map((c) => [c.id, c.name]));
  const botName = (id: string) => roster.data?.find((b) => b.id === id)?.name ?? null;

  const toggle = async (id: string, checked: boolean) => {
    if (saving) return;
    const before = selected;
    setPicked(checked ? [...before, id] : before.filter((c) => c !== id));
    setSaving(true);
    try {
      setPicked(await matterBotSlackApi.setBotChannel(config, bot.id, id, checked));
    } catch (error) {
      setPicked(before);
      toastManager.add({
        type: "error",
        title: gt`Could not save where ${{ name: bot.name }} listens`,
        description: matterBotErrorMessage(error),
      });
    }
    setSaving(false);
  };

  const label =
    selected.length === 0
      ? gt`No channels`
      : selected.length <= 2
        ? selected.map((id) => `#${names.get(id) ?? id}`).join(", ")
        : gt`${{ count: selected.length }} channels`;
  // A reopen keeps the last list while the fresh one loads.
  const loading = !channels.data;
  const list = channels.data ?? [];
  const ownerOf = (id: string | null | undefined) =>
    id && id !== bot.id ? (botName(id) ?? gt`another bot`) : null;
  const free = list.filter((c) => ownerOf(c.listenerBotId) === null);
  // The list shown is from an earlier open: until Slack answers again, picks can only be removed.
  const refreshFailed = Boolean(channels.error) && !channels.loading && channels.data !== null;
  const canAdd = !channels.loading && !channels.error;
  const refreshAlert = refreshFailed ? (
    <p role="alert" className="px-2 py-1.5 text-xs text-muted-foreground">
      {gt`Couldn't refresh the channels: ${{ error: matterBotErrorMessage(channels.error) }}`}
    </p>
  ) : null;
  const taken = list.flatMap((channel) => {
    const owner = ownerOf(channel.listenerBotId);
    return owner ? [{ channel, owner }] : [];
  });
  // Picked channels the app is no longer in stay listed, so they can still be cleared.
  const gone = channels.data ? selected.filter((id) => !list.some((c) => c.id === id)) : [];

  return (
    <SettingsSection title={gt`Slack`}>
      <SettingsRow
        title={gt`Listens in`}
        description={gt`It answers mentions of the app and DMs to it that start with ${{ handle: bot.handle }}:. DMs that name no bot go to the bot chosen in Settings → Bots and add-ons → Bot Slack. In channels you pick here, it also reads new top-level messages.`}
        control={
          <Menu
            open={open}
            onOpenChange={(next) => {
              setOpen(next);
              if (next) {
                setPicked(null);
                setOpens((count) => count + 1);
              }
            }}
          >
            <MenuTrigger
              render={<Button size="sm" variant="outline" className="max-w-56 justify-between" />}
              aria-label={gt`Channels ${{ name: bot.name }} listens in: ${{ label }}`}
              data-matter-bot-slack-channels=""
            >
              <span className="truncate">{label}</span>
              <ChevronDownIcon aria-hidden className="text-muted-foreground" />
            </MenuTrigger>
            <MenuPopup align="end" className="w-72">
              {channels.error && !channels.data ? (
                <>
                  <p role="alert" className="px-2 py-1.5 text-xs text-muted-foreground">
                    {matterBotErrorMessage(channels.error)}
                  </p>
                  {/* Removing a pick needs no word from Slack, so saved picks stay removable. */}
                  {selected.map((id) => (
                    <MenuCheckboxItem
                      key={id}
                      checked
                      disabled={saving}
                      onCheckedChange={() => void toggle(id, false)}
                    >
                      <span className="truncate">#{id}</span>
                    </MenuCheckboxItem>
                  ))}
                </>
              ) : loading ? (
                <>
                  <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
                    <T>Loading channels…</T>
                  </p>
                  {selected.map((id) => (
                    <MenuCheckboxItem
                      key={id}
                      checked
                      disabled={saving}
                      onCheckedChange={() => void toggle(id, false)}
                    >
                      <span className="truncate">#{id}</span>
                    </MenuCheckboxItem>
                  ))}
                </>
              ) : list.length === 0 && gone.length === 0 ? (
                <>
                  {refreshAlert}
                  <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
                    <T>The app isn't in any channel yet. In Slack, type /invite @Matter in one.</T>
                  </p>
                </>
              ) : (
                <div className="max-h-72 overflow-y-auto">
                  {refreshAlert}
                  {free.map((channel) => (
                    <MenuCheckboxItem
                      key={channel.id}
                      checked={selected.includes(channel.id)}
                      // A pick is added only from a list Slack just confirmed.
                      disabled={saving || (!canAdd && !selected.includes(channel.id))}
                      onCheckedChange={(checked) => void toggle(channel.id, checked)}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate">#{channel.name}</span>
                        {channel.isPrivate ? (
                          <LockIcon
                            aria-label={gt`Private`}
                            className="size-3 shrink-0 text-muted-foreground"
                          />
                        ) : null}
                      </span>
                    </MenuCheckboxItem>
                  ))}
                  {gone.map((id) => (
                    <MenuCheckboxItem
                      key={id}
                      checked
                      disabled={saving}
                      onCheckedChange={() => void toggle(id, false)}
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <span className="truncate">#{id}</span>
                        <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                          <T>The app left this channel</T>
                        </span>
                      </span>
                    </MenuCheckboxItem>
                  ))}
                  {taken.length > 0 ? (
                    <div className="mt-1 border-t px-2 pt-1.5 pb-1" data-matter-bot-slack-taken="">
                      {taken.map(({ channel, owner }) => (
                        <p
                          key={channel.id}
                          className="flex min-w-0 items-center gap-2 py-0.5 text-sm text-muted-foreground"
                        >
                          <span className="truncate">#{channel.name}</span>
                          <span className="ms-auto shrink-0 text-xs">
                            {gt`${{ name: owner }} listens here`}
                          </span>
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}
            </MenuPopup>
          </Menu>
        }
      />
    </SettingsSection>
  );
}
