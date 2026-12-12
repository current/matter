import type {
  AddonId,
  AddonListResponse,
  EnvironmentId,
  MatterBotGrants,
  MatterBotUpdateRequest,
  MatterBotWithActivity,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { useState } from "react";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { useProjects } from "../../../state/entities";
import { useEnvironment } from "../../../state/environments";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Switch } from "../../ui/switch";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { MatterBotAvatarPicker } from "./MatterBotAvatarPicker";
import { MatterBotConnections } from "./MatterBotConnections";
import { MatterBotGmailSection } from "./MatterBotGmail";
import { MatterBotModelField } from "./MatterBotModelField";
import { MatterBotTransfer } from "./MatterBotTransfer";
import { MatterBotVoiceField } from "./MatterBotVoiceField";
import { MatterBotIMessageSection } from "./MatterBotIMessageSection";
import { MatterBotSlackSection } from "./MatterBotSlackSection";
import { MatterBotChannelSection } from "./MatterBotChannelSection";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
} from "./matterBotsApi";

const GRANTS: ReadonlyArray<{
  key: keyof MatterBotGrants;
  title: string | Msg;
  description: string | Msg;
  /** Listed only while this add-on is on. */
  addon?: string;
}> = [
  {
    key: "delegate",
    title: msg({ context: "bot permission" })`Delegate work`,
    description: msg`Start subagents and delegated tasks on other accounts.`,
  },
  {
    key: "messageBots",
    title: msg({ context: "bot permission" })`Message other bots`,
    description: msg`Send messages to the other bots on this computer.`,
  },
  {
    key: "browser",
    title: msg({ context: "bot permission" })`Use the browser`,
    description: msg`Open and drive preview tabs.`,
  },
  {
    key: "desktopApps",
    title: msg({ context: "bot permission" })`Use desktop apps`,
    description: msg`Open offline apps and work in this bot’s Documents folder. Requires browser access.`,
  },
  {
    key: "createBots",
    title: msg({ context: "bot permission" })`Hatch teammates`,
    description: msg`Propose new bots. You approve each one before it exists.`,
  },
  {
    key: "email",
    title: msg({ context: "bot permission" })`Use email`,
    description: msg`Read its inbox and draft mail. You approve every email before it is sent.`,
  },
  {
    key: "phoneCalls",
    title: msg({ context: "bot permission" })`Place phone calls`,
    description: msg`Call businesses for you. You approve each call before it dials.`,
    addon: "matter-phone",
  },
  {
    key: "slack",
    title: msg({ context: "bot permission" })`Post in Slack`,
    description: msg`Post in Slack on its own. You approve every message first. Replies to Slack messages need no approval.`,
    addon: "matter-slack",
  },
  {
    key: "telegram",
    title: msg({ context: "bot permission" })`Post in Telegram`,
    description: msg`Post in Telegram on its own. You approve every message first. Replies to Telegram messages need no approval.`,
    addon: "matter-telegram",
  },
  {
    key: "discord",
    title: msg({ context: "bot permission" })`Post in Discord`,
    description: msg`Post in Discord on its own. You approve every message first. Replies to Discord messages need no approval.`,
    addon: "matter-discord",
  },
];

/** Persona, model, permissions and limits. Every change saves as it is made, like Settings. */
export function MatterBotSettings({
  config,
  environmentId,
  bot,
}: {
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  bot: MatterBotWithActivity;
}) {
  const gt = useGT();
  // Add-ons live on the bot's host, which is not always the primary environment shown in Settings.
  const [addonsReload, setAddonsReload] = useState(0);
  const addons = useMatterBotsQuery(`addons:${environmentId}:${addonsReload}`, () =>
    matterApiRequest<AddonListResponse>(config, "/api/mattr/addons"),
  );
  const hostAddonOn = (id: AddonId) =>
    addons.data?.addons.some((entry) => entry.manifest.id === id && entry.state.enabled) === true;
  const phoneOn = hostAddonOn("matter-phone");
  const m = useMessages();
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const emailOn = hostAddonOn("matter-email");
  const slackOn = hostAddonOn("matter-slack");
  const telegramOn = hostAddonOn("matter-telegram");
  const discordOn = hostAddonOn("matter-discord");
  const host = useEnvironment(environmentId);
  const computer = useMatterBotsQuery(
    host?.serverConfig?.environment.platform.os === "linux"
      ? `computer:${environmentId}:${addonsReload}`
      : null,
    (signal) => matterBotsApi.hostStatus(config, signal),
  );
  const project = useProjects().find(
    (entry) => entry.environmentId === environmentId && entry.id === bot.projectId,
  );

  const patch = async (change: MatterBotUpdateRequest) => {
    setSaving(true);
    try {
      await matterBotsApi.update(config, bot.id, change);
      bumpMatterBots();
      setSaving(false);
      return true;
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not save ${{ name: bot.name }}`,
        description: matterBotErrorMessage(error),
      });
      setSaving(false);
      return false;
    }
  };
  const archive = async () => {
    const message = `${gt`Retire ${{ name: bot.name }}?`}\n${gt`Its routines stop and it leaves Crew. Its chat and memory are kept.`}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    try {
      await matterBotsApi.archive(config, bot.id);
      bumpMatterBots();
      void navigate({ to: "/" });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not retire ${{ name: bot.name }}`,
        description: matterBotErrorMessage(error),
      });
    }
  };

  return (
    <div data-mla-settings="" className="flex min-h-0 flex-1 flex-col">
      <div className="topbar-scroll-fade flex-1 overflow-y-auto" data-settings-page-scroll="">
        <WorkspacePageContainer width="readable" className="gap-8" data-matter-bot-settings="">
          <SettingsSection title={gt`Profile`}>
            <SettingsRow title={gt`Avatar`}>
              <div className="pt-3">
                <MatterBotAvatarPicker
                  value={
                    bot.avatar.kind === "mascot"
                      ? bot.avatar
                      : { kind: "mascot", shape: 0, color: "violet" }
                  }
                  identity={bot.id}
                  onChange={(avatar) => void patch({ avatar })}
                />
              </div>
            </SettingsRow>
            <SettingsRow
              title={gt`Name`}
              control={
                <TextField
                  value={bot.name}
                  label={gt`Name`}
                  maxLength={128}
                  onCommit={(name) => patch({ name })}
                />
              }
            />
            <SettingsRow
              title={gt`Handle`}
              description={gt`How agents and other bots address it.`}
              control={
                <TextField
                  value={bot.handle}
                  label={gt`Handle`}
                  maxLength={64}
                  prefix="@"
                  onCommit={(handle) => patch({ handle })}
                />
              }
            />
            <SettingsRow
              title={gt`Role`}
              description={gt`What it does and how. It reads this at the start of every run.`}
            >
              <RoleField value={bot.rolePrompt} onCommit={(rolePrompt) => patch({ rolePrompt })} />
            </SettingsRow>
            <SettingsRow
              title={gt`Voice`}
              description={gt`What it sounds like when you talk to it.`}
              control={
                <MatterBotVoiceField
                  config={config}
                  value={bot.voice ?? null}
                  disabled={saving}
                  onChange={(voice) => void patch({ voice })}
                />
              }
            />
          </SettingsSection>

          <SettingsSection title={gt`Runs on`}>
            <SettingsRow
              title={gt`Computer`}
              description={host?.label}
              control={
                <MatterBotTransfer
                  environmentId={environmentId}
                  config={config}
                  bot={bot}
                  disabled={saving}
                />
              }
            />
            <SettingsRow
              title={gt`Model`}
              control={
                <MatterBotModelField
                  environmentId={environmentId}
                  projectId={bot.projectId}
                  value={{
                    instanceId: bot.providerInstanceId,
                    model: bot.model,
                    ...(bot.options.length > 0 ? { options: bot.options } : {}),
                  }}
                  disabled={saving}
                  onChange={(selection) =>
                    void patch({
                      providerInstanceId: selection.instanceId,
                      model: selection.model,
                      options: selection.options ?? [],
                    })
                  }
                />
              }
            />
            <SettingsRow
              title={gt`Project`}
              description={gt`Where its chat works. Set when the bot is made.`}
              control={
                <span className="text-muted-foreground text-sm">
                  {project?.title ?? gt`No project`}
                </span>
              }
            />
          </SettingsSection>

          <SettingsSection title={gt`Permissions`}>
            {addons.error !== null ? (
              <SettingsRow
                title={gt`Permissions unavailable`}
                description={gt`The bot's host did not say which add-ons are on.`}
                control={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setAddonsReload((value) => value + 1)}
                  >
                    <T>Retry</T>
                  </Button>
                }
              />
            ) : null}
            {GRANTS.filter(
              (grant) =>
                (grant.key !== "desktopApps" ||
                  bot.grants.desktopApps ||
                  computer.data?.desktopApps) &&
                (grant.key !== "email" || emailOn) &&
                (grant.addon !== "matter-phone" || phoneOn) &&
                (grant.key !== "slack" || slackOn) &&
                (grant.key !== "telegram" || telegramOn) &&
                (grant.key !== "discord" || discordOn),
            ).map((grant) => (
              <SettingsRow
                key={grant.key}
                title={m(grant.title)}
                description={m(grant.description)}
                control={
                  <Switch
                    checked={bot.grants[grant.key] === true}
                    disabled={
                      saving ||
                      (grant.key === "desktopApps" &&
                        !bot.grants.browser &&
                        !bot.grants.desktopApps)
                    }
                    aria-label={m(grant.title)}
                    onCheckedChange={(checked) =>
                      void patch({ grants: { ...bot.grants, [grant.key]: checked } })
                    }
                  />
                }
              />
            ))}
          </SettingsSection>

          <MatterBotConnections config={config} bot={bot} />
          <MatterBotGmailSection config={config} environmentId={environmentId} bot={bot} />
          <MatterBotIMessageSection key={config.baseUrl + bot.id} config={config} id={bot.id} />
          {slackOn ? <MatterBotSlackSection config={config} bot={bot} /> : null}
          {telegramOn ? (
            <MatterBotChannelSection config={config} bot={bot} channel="telegram" />
          ) : null}
          {discordOn ? (
            <MatterBotChannelSection config={config} bot={bot} channel="discord" />
          ) : null}

          <SettingsSection title={gt`Limits`}>
            <SettingsRow
              title={gt`Active`}
              description={gt`A paused bot keeps its chat but runs no routines and answers no one.`}
              control={
                <Switch
                  checked={bot.enabled}
                  disabled={saving}
                  aria-label={gt`Active`}
                  onCheckedChange={(enabled) => void patch({ enabled })}
                />
              }
            />
            <SettingsRow
              title={gt`Runs per day`}
              description={gt`Leave empty for no limit.`}
              control={
                <CapField value={bot.usageCap} onCommit={(usageCap) => patch({ usageCap })} />
              }
            />
          </SettingsSection>

          <SettingsSection title={gt`Retire`} hideTitle>
            <SettingsRow
              title={gt`Retire bot`}
              description={gt`Its routines stop and it leaves Crew. Its chat and memory are kept.`}
              control={
                <Button size="xs" variant="destructive-outline" onClick={() => void archive()}>
                  <T>Retire…</T>
                </Button>
              }
            />
          </SettingsSection>
        </WorkspacePageContainer>
      </div>
    </div>
  );
}

/** A field that saves on Enter or blur, and goes back to the saved value on Escape or failure. */
function TextField({
  value,
  label,
  maxLength,
  prefix,
  onCommit,
}: {
  value: string;
  label: string;
  maxLength: number;
  prefix?: string;
  onCommit: (value: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = async () => {
    if (draft === null) return;
    const next = draft.trim();
    if (next === "" || next === value) {
      setDraft(null);
      return;
    }
    await onCommit(next);
    setDraft(null);
  };
  return (
    <div className="flex items-center gap-1">
      {prefix ? <span className="text-muted-foreground text-sm">{prefix}</span> : null}
      <Input
        size="sm"
        className="w-48"
        value={draft ?? value}
        maxLength={maxLength}
        aria-label={label}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape" && draft !== null) {
            event.stopPropagation();
            setDraft(null);
          }
        }}
      />
    </div>
  );
}

function RoleField({
  value,
  onCommit,
}: {
  value: string;
  onCommit: (value: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = async () => {
    if (draft === null || draft.trim() === "" || draft.trim() === value) {
      setDraft(null);
      return;
    }
    if (await onCommit(draft.trim())) setDraft(null);
  };
  return (
    <div className="pt-3">
      <Textarea
        value={draft ?? value}
        maxLength={8000}
        className="min-h-28"
        aria-label={gt`Role`}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void commit()}
      />
    </div>
  );
}

function CapField({
  value,
  onCommit,
}: {
  value: number | null;
  onCommit: (value: number | null) => Promise<boolean>;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = async () => {
    if (draft === null) return;
    const parsed = draft.trim() === "" ? null : Number.parseInt(draft, 10);
    if (parsed !== null && (!Number.isSafeInteger(parsed) || parsed < 1)) {
      setDraft(null);
      return;
    }
    if (parsed !== value) await onCommit(parsed);
    setDraft(null);
  };
  return (
    <Input
      size="sm"
      type="number"
      min={1}
      className="w-24"
      placeholder={gt`No limit`}
      value={draft ?? (value === null ? "" : String(value))}
      aria-label={gt`Runs per day`}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}
