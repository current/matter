import { defaultMatterBotAvatar } from "@t3tools/client-runtime/matter/bot-avatar";
import { botModelSelectionAction } from "@t3tools/client-runtime/matter/new-bot-models";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  MatterBotConnectionsState,
  MatterBotGmailState,
  type AddonId,
  type AddonListResponse,
  type EnvironmentId,
  type MatterBotReplyMode,
  type MatterBotUpdateRequest,
  type MatterBotWithActivity,
  type ModelSelection,
} from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { botModelChangePreview, visibleBotGrants } from "@t3tools/shared/matterBotGrantsCopy";
import { createModelSelection } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { useNowMinute } from "../../../hooks/useNowMinute";
import { observeResize } from "../../../lib/observeResize";
import { isProviderInstancePickerReady } from "../../../providerInstances";
import { useProjects, useQuietThreadShell } from "../../../state/entities";
import { useEnvironment, usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentScope, useEnvironmentSessionId } from "../../../state/session";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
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
import { Switch } from "../../ui/switch";
import { Textarea } from "../../ui/textarea";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import { toastManager } from "../../ui/toast";
import { parseTurnCap, turnCapDay, turnCapState } from "./botTurnCap";
import { MatterBotAvatarPicker } from "./MatterBotAvatarPicker";
import { MatterBotConnections } from "./MatterBotConnections";
import { MatterBotCalendarSection } from "./MatterBotCalendar";
import { MatterBotGmailSection } from "./MatterBotGmail";
import { matterBotConnectionsApi } from "./matterBotConnectionsApi";
import { gmailAccess, matterBotGmailApi } from "./matterBotGmailApi";
import {
  MatterBotModelField,
  useMatterBotModelChoices,
  useMatterBotModelLabel,
} from "./MatterBotModelField";
import { MatterBotBackup } from "./MatterBotBackup";
import { canMoveBot } from "./matterBotTransfer.logic";
import { MatterBotTransfer } from "./MatterBotTransfer";
import { MatterBotTemplateExport } from "./MatterBotTemplateExport";
import { refreshBotsSnapshot } from "../botsStore";
import { MatterBotVoiceField } from "./MatterBotVoiceField";
import { MatterBotIMessageSection } from "./MatterBotIMessageSection";
import { MatterBotSlackSection } from "./MatterBotSlackSection";
import { MatterBotChannelSection } from "./MatterBotChannelSection";
import { MatterBotNotifySetting } from "./inbox/MatterBotNotifySetting";
import { MatterBotSendRules } from "./MatterBotSendRules";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

/** Account switches need a preview before saving. Other fields edit in place. */
export function MatterBotSettings({
  computerLabel,
  config,
  environmentId,
  bot,
  onOpenSection,
}: {
  computerLabel: string | undefined;
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  bot: MatterBotWithActivity;
  onOpenSection?: (section: "email" | "calls") => void;
}) {
  const gt = useGT();
  // Add-ons live on the bot's host, which is not always the primary environment shown in Settings.
  const [addonsReload, setAddonsReload] = useState(0);
  const addons = useMatterBotsQuery(`addons:${environmentId}:${addonsReload}`, () =>
    matterApiRequest<AddonListResponse>(config, "/api/mattr/addons"),
  );
  const hostAddonOn = (id: AddonId) =>
    addons.data?.addons.some((entry) => entry.manifest.id === id && entry.state.enabled) === true;
  const m = useMessages();
  const navigate = useNavigate();
  const [saving, setSaving] = useState(false);
  const emailOn = hostAddonOn("matter-email");
  const slackOn = hostAddonOn("matter-slack");
  const telegramOn = hostAddonOn("matter-telegram");
  const discordOn = hostAddonOn("matter-discord");
  const host = useEnvironment(environmentId);
  const connected = host?.connection.phase === "connected";
  const session = useEnvironmentSessionId(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope) && connected;
  const computer = useMatterBotsQuery(
    host?.serverConfig?.environment.platform.os === "linux"
      ? `computer:${environmentId}:${addonsReload}`
      : null,
    (signal) => matterBotsApi.hostStatus(config, signal),
  );
  const project = useProjects().find(
    (entry) => entry.environmentId === environmentId && entry.id === bot.projectId,
  );

  // A card's Manage… link lands here. Rows above load after navigation, so the section stays
  // pinned to the top while the page above it settles, until the reader scrolls or 1.5 s pass.
  const toSends = useLocation({ select: (location) => location.hash === "bot-sends" });
  const scrolledToSends = useRef(false);
  const sendsRef = (node: HTMLDivElement | null) => {
    if (!node || !toSends || scrolledToSends.current) return;
    scrolledToSends.current = true;
    const page = node.parentElement;
    const scroller = node.closest<HTMLElement>("[data-settings-page-scroll]");
    if (!page || !scroller) return;
    const unobserve = observeResize(page, () => node.scrollIntoView({ block: "start" }));
    const stop = () => {
      unobserve();
      scroller.removeEventListener("wheel", stop);
      scroller.removeEventListener("touchstart", stop);
    };
    scroller.addEventListener("wheel", stop, { passive: true });
    scroller.addEventListener("touchstart", stop, { passive: true });
    window.setTimeout(stop, 1500);
  };

  const patch = async (change: MatterBotUpdateRequest) => {
    setSaving(true);
    try {
      await matterBotsApi.update(config, bot.id, change);
      bumpMatterBots();
      setSaving(false);
      return true;
    } catch (error) {
      if (change.expectedGrants) bumpMatterBots();
      toastManager.add({
        type: "error",
        title: gt`Could not save ${{ name: bot.name }}`,
        description: matterBotErrorMessage(error),
      });
      setSaving(false);
      return false;
    }
  };
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const revision = useMatterBotsRevision();
  const roster = useMatterBotsQuery(`primary:${environmentId}:${revision}`, (signal) =>
    matterBotsApi.list(config, signal),
  );
  const currentPrimary = roster.data?.find(
    (entry) => entry.primary === true && entry.id !== bot.id,
  );
  const setPrimary = async (primary: boolean) => {
    setSaving(true);
    try {
      await matterBotsApi.setPrimary(config, primary ? bot.id : null);
      bumpMatterBots();
      // The primary computer's Crew follows the Bots stream, which otherwise polls.
      if (environmentId === primaryEnvironmentId) refreshBotsSnapshot(config);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not save ${{ name: bot.name }}`,
        description: matterBotErrorMessage(error),
      });
    }
    setSaving(false);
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
                  value={bot.avatar.kind === "mascot" ? bot.avatar : defaultMatterBotAvatar(bot.id)}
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
            <SettingsRow
              title={gt`Reply mode`}
              description={
                (bot.replyMode ?? "chat") === "messages"
                  ? gt`Replies in short, conversational updates instead of long messages.`
                  : gt`Writes full replies in a single message.`
              }
              control={
                <ToggleGroup
                  aria-label={gt`Reply mode`}
                  value={[bot.replyMode ?? "chat"]}
                  disabled={saving || !canOperate || bot.archivedAt !== null}
                  onValueChange={(values) => {
                    const next = values[0] as MatterBotReplyMode | undefined;
                    if (next === "chat" || next === "messages") void patch({ replyMode: next });
                  }}
                >
                  <Toggle value="chat">{gt`Chat`}</Toggle>
                  <Toggle value="messages">{gt`Messages`}</Toggle>
                </ToggleGroup>
              }
            />
            <SettingsRow
              title={gt`Daily check-ins`}
              description={gt`Check in once a day on unfinished work in this bot’s scratchpad.`}
              control={
                <Switch
                  checked={bot.dailyCheckIns === true}
                  disabled={saving || !canOperate || bot.archivedAt !== null}
                  aria-label={gt`Daily check-ins`}
                  onCheckedChange={(dailyCheckIns) => void patch({ dailyCheckIns })}
                />
              }
            />
            <SettingsRow
              title={gt`Primary bot`}
              description={
                currentPrimary && bot.primary !== true
                  ? gt`${{ name: currentPrimary.name }} is the primary bot on this computer. Turning this on replaces it.`
                  : computerLabel
                    ? gt`Listed first and gets your questions by default on ${{ computer: computerLabel }}. One bot per computer.`
                    : gt`Listed first and gets your questions by default on this computer. One bot per computer.`
              }
              control={
                <Switch
                  checked={bot.primary === true}
                  disabled={saving || !canOperate || bot.archivedAt !== null}
                  aria-label={gt`Primary bot`}
                  onCheckedChange={(checked) => void setPrimary(checked)}
                />
              }
            />
            <SettingsRow
              title={gt`Share as template`}
              description={gt`Save a file others can start their own bot from. You choose what it includes.`}
              control={<MatterBotTemplateExport config={config} bot={bot} />}
            />
          </SettingsSection>

          <SettingsSection title={gt`Runs on`}>
            <SettingsRow
              title={gt`Computer`}
              description={computerLabel}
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
                <SettingsModel
                  key={JSON.stringify([
                    environmentId,
                    session,
                    bot.id,
                    bot.projectId,
                    bot.mainThreadId,
                    bot.providerInstanceId,
                    bot.model,
                    canOperate,
                  ])}
                  config={config}
                  environmentId={environmentId}
                  bot={bot}
                  disabled={saving || !canOperate}
                  patch={patch}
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
            {canOperate && (
              <SettingsRow
                title={gt`Backup and copies`}
                description={
                  canMoveBot(bot)
                    ? gt`Restore a backup from New bot.`
                    : gt`Wait for this bot to finish before making a copy.`
                }
                control={
                  <MatterBotBackup
                    key={JSON.stringify([environmentId, session, bot.id])}
                    bot={bot}
                    config={config}
                    environmentId={environmentId}
                    disabled={saving}
                  />
                }
              />
            )}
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
            {visibleBotGrants(bot.grants, addons.data, computer.data?.desktopApps === true).map(
              (grant) => {
                const openSection =
                  grant.key === "email" && emailOn
                    ? ("email" as const)
                    : grant.key === "phoneCalls" &&
                        hostAddonOn("matter-phone") &&
                        environmentId === primaryEnvironmentId
                      ? ("calls" as const)
                      : null;
                const toggle = (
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
                      void patch({
                        grants: { ...bot.grants, [grant.key]: checked },
                        expectedGrants: bot.grants,
                      })
                    }
                  />
                );
                return (
                  <SettingsRow
                    key={grant.key}
                    title={m(grant.title)}
                    description={m(grant.description)}
                    control={
                      openSection && onOpenSection ? (
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            onClick={() => onOpenSection(openSection)}
                          >
                            {openSection === "email"
                              ? gt({ context: "bot page section" })`Email`
                              : gt({ context: "bot page section" })`Calls`}
                          </Button>
                          {toggle}
                        </div>
                      ) : (
                        toggle
                      )
                    }
                  />
                );
              },
            )}
          </SettingsSection>

          <div ref={sendsRef} className="scroll-mt-4">
            <SettingsSection title={gt`Sends without asking`}>
              <MatterBotSendRules
                config={config}
                environmentId={environmentId}
                botId={bot.id}
                botName={bot.name}
                connected={connected}
              />
            </SettingsSection>
          </div>

          <MatterBotConnections config={config} bot={bot}>
            <MatterBotGmailSection config={config} environmentId={environmentId} bot={bot} />
            <MatterBotCalendarSection config={config} environmentId={environmentId} bot={bot} />
          </MatterBotConnections>
          <MatterBotIMessageSection key={config.baseUrl + bot.id} config={config} id={bot.id} />
          {slackOn ? <MatterBotSlackSection config={config} bot={bot} /> : null}
          {telegramOn ? (
            <MatterBotChannelSection config={config} bot={bot} channel="telegram" />
          ) : null}
          {discordOn ? (
            <MatterBotChannelSection config={config} bot={bot} channel="discord" />
          ) : null}

          <MatterBotNotifySetting
            environmentId={environmentId}
            botId={bot.id}
            name={bot.name}
            disabled={!canOperate}
          />

          <SettingsSection title={gt`Limits`}>
            <SettingsRow
              title={gt`Active`}
              description={gt`A paused bot keeps its chat but runs no routines and answers no one.`}
              control={
                <Switch
                  checked={bot.enabled}
                  disabled={saving || !canOperate}
                  aria-label={gt`Active`}
                  onCheckedChange={(enabled) => void patch({ enabled })}
                />
              }
            />
            <TurnCapRows
              key={JSON.stringify([environmentId, bot.id])}
              environmentId={environmentId}
              config={config}
              bot={bot}
              connected={connected}
              disabled={saving || !canOperate}
              onCommit={(usageCap) => patch({ usageCap })}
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

function SettingsModel({
  config,
  environmentId,
  bot,
  disabled,
  patch,
}: {
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  bot: MatterBotWithActivity;
  disabled: boolean;
  patch: (change: MatterBotUpdateRequest) => Promise<boolean>;
}) {
  const [proposed, setProposed] = useState<ModelSelection | null>(null);
  const current = createModelSelection(bot.providerInstanceId, bot.model, bot.options);
  const save = (selection: ModelSelection) =>
    patch({
      providerInstanceId: selection.instanceId,
      model: selection.model,
      options: selection.options ?? [],
    });
  return (
    <>
      <MatterBotModelField
        environmentId={environmentId}
        projectId={bot.projectId}
        value={current}
        disabled={disabled}
        onChange={(selection) => {
          if (disabled) return;
          const action = botModelSelectionAction(bot, selection);
          if (action === "confirm-account") setProposed(selection);
          else if (action === "save") void save(selection);
        }}
      />
      {proposed && (
        <ModelChangeDialog
          environmentId={environmentId}
          config={config}
          bot={bot}
          selection={proposed}
          disabled={disabled}
          close={() => setProposed(null)}
          confirm={() => {
            setProposed(null);
            void save(proposed);
          }}
        />
      )}
    </>
  );
}

const isConnectionsState = Schema.is(MatterBotConnectionsState);
const isGmailState = Schema.is(MatterBotGmailState);

function ModelChangeDialog({
  environmentId,
  config,
  bot,
  selection,
  disabled,
  close,
  confirm,
}: {
  environmentId: EnvironmentId;
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
  selection: ModelSelection;
  disabled: boolean;
  close: () => void;
  confirm: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const settings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const { entries } = useMatterBotModelChoices(environmentId, bot.projectId);
  const target = entries.find((entry) => entry.instanceId === selection.instanceId);
  const available = target && isProviderInstancePickerReady(target);
  const label = useMatterBotModelLabel(environmentId, {
    providerInstanceId: selection.instanceId,
    model: selection.model,
    projectId: bot.projectId,
  });
  const connections = useMatterBotsQuery(canRead ? bot.id : null, () =>
    matterBotConnectionsApi.state(config, bot.id),
  );
  const canReadGmail = canRead && settings;
  const gmail = useMatterBotsQuery(canReadGmail ? bot.id : null, () =>
    matterBotGmailApi.state(config),
  );
  const loading = connections.loading || gmail.loading;
  const main = useQuietThreadShell(
    canRead && bot.mainThreadId ? { environmentId, threadId: bot.mainThreadId } : null,
  );
  const { lines, waiting } = botModelChangePreview(
    {
      driver: target?.driverKind,
      hasMainChat: bot.mainThreadId !== null,
      switchingRunStatus:
        main?.providerInstanceId === selection.instanceId ? undefined : main?.runtime?.status,
      connections:
        canRead && !connections.error && isConnectionsState(connections.data)
          ? connections.data
          : null,
      gmail:
        canReadGmail && !gmail.error && isGmailState(gmail.data)
          ? gmail.data.accounts.map((account) => ({
              mode: gmailAccess(account, bot.id),
              sessionOnly: account.botId !== undefined,
            }))
          : null,
    },
    m,
  );
  return (
    <AlertDialog open onOpenChange={(open) => !open && close()}>
      <AlertDialogPopup data-matter-alert="">
        <AlertDialogHeader>
          <AlertDialogTitle>{gt`Switch to ${{ model: label ?? selection.model }}?`}</AlertDialogTitle>
          <AlertDialogDescription aria-live="polite">
            {!available
              ? gt`This account is unavailable.`
              : loading
                ? gt`Checking connections…`
                : lines.map((line) => (
                    <span key={line} className="mt-1.5 block first:mt-0">
                      {line}
                    </span>
                  ))}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose
            render={<Button variant="outline" size="sm-multiline" data-mns-cancel="" />}
          >
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            size="sm-multiline"
            disabled={disabled || loading || waiting || !available}
            onClick={confirm}
          >
            <T>Switch model</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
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

function TurnCapRows({
  config,
  environmentId,
  bot,
  connected,
  disabled,
  onCommit,
}: {
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  bot: MatterBotWithActivity;
  connected: boolean;
  disabled: boolean;
  onCommit: (value: number | null) => Promise<boolean>;
}) {
  const gt = useGT();
  const session = useEnvironmentSessionId(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const minute = useNowMinute();
  const day = turnCapDay(toServerClock(environmentId, Date.parse(minute + ":00Z")));
  const run = useQuietThreadShell(
    bot.mainThreadId ? { environmentId, threadId: bot.mainThreadId } : null,
  )?.latestRun;
  const [refresh, setRefresh] = useState(0);
  const available = connected && canRead;
  const result = useMatterBotsQuery(
    available
      ? JSON.stringify([
          session,
          day,
          bot.usageCap,
          bot.enabled,
          run?.startedAt,
          run?.completedAt,
          refresh,
        ])
      : null,
    () => matterBotsApi.health(config),
  );
  const { cap, used, left, changed, paused, waiting } = turnCapState(
    bot,
    available && !result.loading && !result.error ? result.data?.health : undefined,
  );
  const [draft, setDraft] = useState<string | null>(null);
  const parsed = draft === null ? cap : parseTurnCap(draft);
  const commit = async () => {
    if (draft === null || parsed === undefined || disabled || changed) return;
    if (parsed !== cap) await onCommit(parsed);
    setDraft(null);
  };
  const progress = result.loading
    ? gt`Checking usage…`
    : changed
      ? gt`The saved cap changed. Refresh to see the new limit.`
      : used === null
        ? gt`Turn count unavailable`
        : cap === null || left === null
          ? gt`${{ count: used }} · No cap`
          : gt`${{ count: used }} of ${{ cap }} · ${{ left }} left`;
  const reason =
    left === 0
      ? paused
        ? gt`Paused and at the cap. Turn on Active and either set the cap above today’s count or wait for the reset.`
        : gt`Cap reached. To start new turns, set the cap above today’s count, clear it or wait for the reset.`
      : paused
        ? gt`Paused. Turn on Active to resume.`
        : null;
  return (
    <>
      <SettingsRow
        title={gt`Daily turn cap`}
        description={gt`Leave empty for no limit. The count resets at 00:00 UTC.`}
        status={
          parsed === undefined ? (
            <span
              role="alert"
              className="text-destructive"
            >{gt`Enter a whole number greater than zero. The saved cap hasn’t changed.`}</span>
          ) : null
        }
        control={
          <Input
            size="sm"
            inputMode="numeric"
            className="w-24"
            placeholder={gt`No limit`}
            value={draft ?? String(cap ?? "")}
            disabled={disabled || changed}
            aria-invalid={parsed === undefined}
            aria-label={gt`Daily turn cap`}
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
        }
      />
      <SettingsRow
        title={
          <span
            className="tabular-nums"
            role="status"
          >{gt`Turns today (UTC) · ${{ progress }}`}</span>
        }
        description={gt`Each run in the main chat or a child chat counts once when it starts. This includes routines and runs that later fail.`}
        status={[
          reason,
          waiting && gt`Waiting routines keep their retry times. See Health for details.`,
        ]
          .filter(Boolean)
          .join(" ")}
        control={
          <Button
            size="xs"
            variant="outline"
            disabled={!available || result.loading}
            onClick={() => {
              setRefresh((value) => value + 1);
              if (changed) bumpMatterBots();
            }}
          >{gt`Refresh`}</Button>
        }
      />
    </>
  );
}
