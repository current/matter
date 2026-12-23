import { botTemplateStarters } from "@t3tools/client-runtime/matter/bot-templates";
import { transferComputer } from "@t3tools/client-runtime/matter/bot-transfer";
import { botModelSelectionAction } from "@t3tools/client-runtime/matter/new-bot-models";
import { useIsFocused } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  type MatterBotReplyMode,
  type MatterBotUpdateRequest,
  type ModelSelection,
} from "@t3tools/contracts";
import { botModelChangePreview } from "@t3tools/shared/matterBotGrantsCopy";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT, useMessages, part, plural } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useNowMinuteMs } from "../../../../lib/clock";
import { buildModelOptions } from "../../../../lib/modelOptions";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useEnvironmentServerConfig, useQuietThreadShell } from "../../../../state/entities";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import { useEnvironmentScope, useEnvironmentSessionId } from "../../../../state/session";
import { botConnections, botGmail } from "../api/matterBotConnections";
import {
  matterBotsActions,
  useMachineBot,
  useMatterBots,
  type MachineBot,
} from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { errorHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSegmentedRow } from "../settings/kit/MSettingsRows";
import { MatterColors, useMatterTintFill } from "../ui/tokens";
import {
  BotAvatarSection,
  BotNameRoleSection,
  BotPlacementSection,
  type MascotAvatar,
} from "./BotFields";
import { describeBotError } from "./botErrors";
import { shareBotTemplate } from "./botTemplateFiles";
import { parseTurnCap, turnCapDay, turnCapState } from "./botTurnCap";
import { useBotRequest } from "./useBotRequest";

/**
 * A bot’s settings edit in place. Account switches need confirmation, and
 * the name and role save when their field is left or the sheet closes.
 */
export function BotSettingsSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotSettings">();
  const entry = useMachineBot(params.environmentId, params.botId);
  const roster = useMatterBots();
  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Done is a native bar item
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => navigation.goBack(),
        },
      ],
    });
  }, [navigation, gt, tintFill]);
  if (entry === null) {
    return (
      <MGroupedScreen>
        {roster.loaded ? (
          <MEmptyState
            symbol="person.2"
            title={gt`Bot Not Found`}
            description={gt`It may have been archived on another device.`}
          />
        ) : null}
      </MGroupedScreen>
    );
  }
  return (
    <BotSettingsForm
      key={JSON.stringify([entry.environmentId, entry.bot.id])}
      entry={entry}
      computer={
        roster.machines.length > 1
          ? transferComputer(
              { environmentId: entry.environmentId, label: entry.machineLabel },
              roster.machines,
            ).label
          : null
      }
    />
  );
}

function BotSettingsForm(props: {
  readonly computer: string | null;
  readonly entry: NonNullable<ReturnType<typeof useMachineBot>>;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { environmentId, bot } = props.entry;
  const { presentation } = useEnvironmentPresentation(environmentId);
  const connected = presentation?.connection.phase === "connected";
  const focused = useIsFocused();
  const session = useEnvironmentSessionId(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope) && connected;
  const [name, setName] = useState(bot.name);
  const [role, setRole] = useState(bot.rolePrompt);
  // What the fields started from: only text changed here is sent, so closing the sheet never
  // writes back a name or role an agent changed meanwhile.
  const acknowledged = useRef({ name: bot.name, role: bot.rolePrompt });
  const textWrites = useRef(Promise.resolve());
  const [saving, setSaving] = useState(0);
  const save = (patch: MatterBotUpdateRequest) => {
    setSaving((n) => n + 1);
    return matterBotsActions
      .update(environmentId, bot.id, patch)
      .then((saved) => {
        if (patch.name !== undefined) acknowledged.current.name = saved.name;
        if (patch.rolePrompt !== undefined) acknowledged.current.role = saved.rolePrompt;
      })
      .catch((error: unknown) => {
        errorHaptic();
        Dialog.alert(gt`Couldn’t Save the Bot`, describeBotError(error, gt));
      })
      .finally(() => setSaving((n) => n - 1));
  };
  const m = useMessages();
  const [sharing, setSharing] = useState(false);
  const current = useMatterBots().bots.find(
    (entry) =>
      entry.environmentId === environmentId &&
      entry.bot.primary === true &&
      entry.bot.id !== bot.id,
  )?.bot;
  const setPrimary = (primary: boolean) => {
    setSaving((n) => n + 1);
    void matterBotsActions
      .setPrimary(environmentId, primary ? bot.id : null)
      .catch((error: unknown) => {
        errorHaptic();
        Dialog.alert(gt`Couldn’t Save the Bot`, describeBotError(error, gt));
      })
      .finally(() => setSaving((n) => n - 1));
  };
  // Says what the file holds before the share sheet opens; memory and access never go in it.
  const shareTemplate = () => {
    if (sharing) return;
    setSharing(true);
    void matterBotsActions
      .template(environmentId, bot.id)
      .then((shared) => {
        const template = { ...shared.template, starters: botTemplateStarters(bot.rolePrompt, m) };
        const parts = [
          gt`Its name, face and instructions.`,
          template.starters.length
            ? gt`${plural({ count: template.starters.length }, { one: part`${{ count: template.starters.length }} first message.`, other: part`${{ count: template.starters.length }} first messages.` })}`
            : null,
          template.routines.length
            ? gt`${plural({ count: template.routines.length }, { one: part`${{ count: template.routines.length }} routine.`, other: part`${{ count: template.routines.length }} routines.` })}`
            : null,
          template.playbooks.length
            ? gt`${plural({ count: template.playbooks.length }, { one: part`${{ count: template.playbooks.length }} playbook.`, other: part`${{ count: template.playbooks.length }} playbooks.` })}`
            : null,
        ].filter(Boolean);
        Dialog.confirm({
          title: gt`Share ${{ name: bot.name }} as a Template?`,
          message: `${parts.join(" ")}\n${gt`Anyone with the file can read it.`}`,
          confirmText: gt`Share`,
          onConfirm: () => void shareBotTemplate(template),
        });
      })
      .catch((error: unknown) => {
        errorHaptic();
        Dialog.alert(gt`Couldn’t Read the Bot`, describeBotError(error, gt));
      })
      .finally(() => setSharing(false));
  };
  const profileSaved = name.trim() === bot.name && role.trim() === bot.rolePrompt && !saving;
  const openMove = useStableCallback(() => {
    if (canOperate && navigation.isFocused() && profileSaved && bot.mainThreadId)
      navigation.push("BotMove", { environmentId, botId: bot.id });
  });
  const commitText = useStableCallback(() => {
    const nextName = name.trim();
    const nextRole = role.trim();
    textWrites.current = textWrites.current.then(async () => {
      const last = acknowledged.current;
      const patch: MatterBotUpdateRequest = {
        ...(nextName && nextName !== last.name ? { name: nextName } : {}),
        ...(nextRole && nextRole !== last.role ? { rolePrompt: nextRole } : {}),
      };
      if (Object.keys(patch).length) await save(patch);
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a swipe down closes the sheet without blurring its fields, so typed text saves as the sheet leaves
  useEffect(
    () => navigation.addListener("beforeRemove", () => commitText()),
    [navigation, commitText],
  );

  return (
    <MGroupedScreen keyboard>
      <BotNameRoleSection
        name={name}
        rolePrompt={role}
        onNameChange={setName}
        onRoleChange={setRole}
        onNameBlur={() => {
          if (name.trim().length === 0) setName(bot.name);
          else commitText();
        }}
        onRoleBlur={() => {
          if (role.trim().length === 0) setRole(bot.rolePrompt);
          else commitText();
        }}
      />
      <MSection iconInset>
        <MRow
          title={gt`Permissions`}
          icon={{ name: "hand.raised.fill", tile: MatterColors.indigo }}
          onPress={() => navigation.push("BotPermissions", { environmentId, botId: bot.id })}
        />
        <MRow
          title={gt`Connections`}
          subtitle={gt`Apps, Google accounts, MCP servers and APIs`}
          icon={{ name: "link", tile: MatterColors.blue }}
          onPress={() => navigation.push("BotConnections", { environmentId, botId: bot.id })}
        />
        {bot.enabled && bot.grants.browser ? (
          <MRow
            title={gt`Computer`}
            icon={{ name: "display", tile: MatterColors.blue }}
            onPress={() => navigation.push("BotComputer", { environmentId, botId: bot.id })}
          />
        ) : null}
        <MRow
          title={gt`Artifacts`}
          icon={{ name: "doc.on.doc.fill", tile: MatterColors.indigo }}
          onPress={() => navigation.push("BotArtifacts", { environmentId, botId: bot.id })}
        />
        {bot.mainThreadId ? (
          <MRow
            title={gt`Files`}
            icon={{ name: "folder.fill", tile: MatterColors.blue }}
            onPress={() =>
              navigation.push("BotConversationFiles", { environmentId, botId: bot.id })
            }
          />
        ) : null}
      </MSection>
      {bot.avatar.kind === "mascot" ? (
        <BotAvatarSection
          identity={bot.id}
          avatar={bot.avatar as MascotAvatar}
          onChange={(avatar) => void save({ avatar })}
        />
      ) : null}
      <SettingsPlacement
        key={JSON.stringify([
          session,
          focused,
          bot.projectId,
          bot.mainThreadId,
          bot.providerInstanceId,
          bot.model,
          canOperate,
        ])}
        entry={props.entry}
        canOperate={canOperate && focused}
        save={save}
      />
      <MSection
        header={gt`Reply Mode`}
        footer={
          (bot.replyMode ?? "chat") === "messages"
            ? gt`Replies in short, conversational updates instead of long messages.`
            : gt`Writes full replies in a single message.`
        }
      >
        <MSegmentedRow<MatterBotReplyMode>
          choices={[
            { value: "chat", label: gt`Chat` },
            { value: "messages", label: gt`Messages` },
          ]}
          selected={bot.replyMode ?? "chat"}
          disabled={!canOperate || saving > 0 || bot.archivedAt !== null}
          onSelect={(replyMode) => void save({ replyMode })}
        />
      </MSection>
      <MSection footer={gt`Check in once a day on unfinished work in this bot’s scratchpad.`}>
        <MSwitchRow
          title={gt`Daily Check-Ins`}
          icon={{ name: "checkmark.circle.fill", tile: MatterColors.blue }}
          value={bot.dailyCheckIns === true}
          disabled={!canOperate || saving > 0 || bot.archivedAt !== null}
          onValueChange={(dailyCheckIns) => void save({ dailyCheckIns })}
        />
      </MSection>
      <MSection
        footer={gt`A paused bot keeps its chat and memory but runs no routines and takes no messages.`}
      >
        <MSwitchRow
          title={gt({ context: "a bot is switched on" })`Active`}
          icon={{ name: "power", tile: MatterColors.green }}
          {...(props.computer ? { subtitle: props.computer } : {})}
          value={bot.enabled}
          disabled={!canOperate}
          onValueChange={(enabled) => void save({ enabled })}
        />
      </MSection>
      <MSection
        footer={
          current && bot.primary !== true
            ? gt`${{ name: current.name }} is the primary bot on this computer. Turning this on replaces it.`
            : props.computer
              ? gt`Listed first and gets your questions by default on ${{ computer: props.computer }}. One bot per computer.`
              : gt`Listed first and gets your questions by default on this computer. One bot per computer.`
        }
      >
        <MSwitchRow
          title={gt`Primary Bot`}
          icon={{ name: "star.fill", tile: MatterColors.orange }}
          value={bot.primary === true}
          disabled={!canOperate || saving > 0}
          onValueChange={setPrimary}
        />
      </MSection>
      <BotTurnCap
        entry={props.entry}
        connected={connected}
        canEdit={canOperate}
        onCommit={(usageCap) => save({ usageCap })}
      />
      <MSection
        iconInset
        footer={gt`Others can start their own bot from the file. Memory, chats, permissions, models and sign-ins stay here.`}
      >
        <MRow
          title={gt`Share as Template…`}
          icon={{ name: "square.and.arrow.up", tile: MatterColors.blue }}
          disabled={!connected || sharing || !profileSaved}
          accessory="none"
          onPress={shareTemplate}
        />
      </MSection>
      {bot.mainThreadId && canOperate ? (
        <MSection
          iconInset
          footer={!profileSaved ? gt`Finish saving the profile before moving this bot.` : undefined}
        >
          <MRow
            title={gt`Move to Another Computer`}
            icon={{ name: "arrow.right.arrow.left", tile: MatterColors.indigo }}
            disabled={!profileSaved}
            onPress={openMove}
          />
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

function SettingsPlacement({
  entry,
  canOperate,
  save,
}: {
  entry: MachineBot;
  canOperate: boolean;
  save: (patch: MatterBotUpdateRequest) => Promise<unknown>;
}) {
  const { environmentId, bot } = entry;
  const [proposed, setProposed] = useState<ModelSelection | null>(null);
  const [saving, setSaving] = useState(false);
  function saveModel(selection: ModelSelection) {
    if (!canOperate || saving) return;
    setSaving(true);
    void save({
      providerInstanceId: selection.instanceId,
      model: selection.model,
      options: selection.options ?? [],
    }).then(() => setSaving(false));
  }
  if (proposed) {
    return (
      <ModelChangeReview
        entry={entry}
        selection={proposed}
        saving={saving}
        cancel={() => setProposed(null)}
        confirm={() => saveModel(proposed)}
      />
    );
  }
  return (
    <BotPlacementSection
      environmentId={environmentId}
      projectLocked={bot.mainThreadId !== null}
      draft={bot}
      modelDisabled={!canOperate || saving}
      onChange={(patch) => {
        if (patch.providerInstanceId && patch.model && canOperate && !saving) {
          const selection = createModelSelection(
            patch.providerInstanceId,
            patch.model,
            patch.options,
          );
          const action = botModelSelectionAction(bot, selection);
          if (action === "confirm-account") setProposed(selection);
          else if (action === "save") saveModel(selection);
        } else if (patch.projectId !== undefined) void save({ projectId: patch.projectId });
      }}
    />
  );
}

function ModelChangeReview({
  entry: { environmentId, bot },
  selection,
  saving,
  cancel,
  confirm,
}: {
  entry: MachineBot;
  selection: ModelSelection;
  saving: boolean;
  cancel: () => void;
  confirm: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const settings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const config = useEnvironmentServerConfig(environmentId);
  const target = buildModelOptions(config, null, undefined, bot.projectId).find(
    (option) =>
      option.selection.instanceId === selection.instanceId &&
      option.selection.model === selection.model &&
      !option.isHidden &&
      !option.isLegacy &&
      !option.isUnavailable,
  );
  const owner = { environmentId, botId: bot.id };
  const connections = useBotRequest(() => botConnections.read(owner), canRead, bot.id);
  const gmail = useBotRequest(() => botGmail.read(owner), canRead && settings, bot.id);
  const loading =
    canRead &&
    ((!connections.value && !connections.error) || (settings && !gmail.value && !gmail.error));
  const main = useQuietThreadShell(
    canRead && bot.mainThreadId ? { environmentId, threadId: bot.mainThreadId } : null,
  );
  const { lines, waiting } = botModelChangePreview(
    {
      driver: target?.providerDriver,
      hasMainChat: bot.mainThreadId !== null,
      switchingRunStatus:
        main?.providerInstanceId === selection.instanceId ? undefined : main?.runtime?.status,
      connections: canRead ? connections.value : null,
      gmail: canRead && settings ? gmail.value : null,
    },
    m,
  );
  return (
    <MSection>
      <MRow
        title={
          target
            ? gt`Switch to ${{ model: (target.providerBadge?.displayName ?? target.providerLabel) + " · " + target.label }}?`
            : gt`This account is unavailable.`
        }
        subtitle={!target ? null : loading ? gt`Checking connections…` : lines.join("\n")}
        detailColor="secondaryInk"
      />
      <MRow
        action
        title={gt`Switch Model`}
        accessory={saving || loading ? "spinner" : "none"}
        disabled={!target || saving || loading || waiting}
        onPress={confirm}
      />
      <MRow action title={gt`Cancel`} accessory="none" disabled={saving} onPress={cancel} />
    </MSection>
  );
}

function BotTurnCap({
  entry: { environmentId, bot },
  connected,
  canEdit,
  onCommit,
}: {
  entry: MachineBot;
  connected: boolean;
  canEdit: boolean;
  onCommit: (cap: number | null) => Promise<unknown>;
}) {
  const gt = useGT();
  const focused = useIsFocused();
  const session = useEnvironmentSessionId(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const available = focused && connected && canRead;
  const day = turnCapDay(toServerClock(environmentId, useNowMinuteMs(focused)));
  const run = useQuietThreadShell(
    bot.mainThreadId ? { environmentId, threadId: bot.mainThreadId } : null,
  )?.latestRun;
  const [refresh, setRefresh] = useState(0);
  const result = useBotRequest(
    () => matterBotsActions.health(environmentId),
    available,
    JSON.stringify([
      session,
      day,
      bot.usageCap,
      bot.enabled,
      run?.startedAt,
      run?.completedAt,
      refresh,
    ]),
  );
  const { cap, used, left, changed, paused, waiting } = turnCapState(
    bot,
    available ? result.value?.health : undefined,
  );
  const [saving, setSaving] = useState(false);
  const edit = () =>
    Dialog.prompt({
      title: gt`Daily turn cap`,
      message: gt`Enter a whole number greater than zero, or leave empty for no limit.`,
      initialValue: String(cap ?? ""),
      confirmText: gt`Save`,
      onConfirm: (value) => {
        const next = parseTurnCap(value);
        if (next === undefined) {
          Dialog.alert(
            gt`Cap unchanged`,
            gt`Enter a whole number greater than zero, or leave empty for no limit.`,
          );
        } else if (next !== cap) {
          setSaving(true);
          void onCommit(next).then(() => setSaving(false));
        }
      },
    });
  const loading = available && !result.value && !result.error;
  const progress = loading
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
    <MSection
      captionInk={MatterColors.secondaryInk}
      footer={gt`Each run in the main chat or a child chat counts once when it starts. This includes routines and runs that later fail. The count resets at 00:00 UTC.`}
    >
      <MRow
        title={gt`Daily turn cap`}
        value={cap === null ? gt`No limit` : String(cap)}
        detailColor="secondaryInk"
        disabled={!canEdit || changed || saving}
        accessory={saving ? "spinner" : "chevron"}
        onPress={edit}
      />
      <MRow
        title={gt`Turns today (UTC)`}
        subtitle={[
          progress,
          reason,
          waiting && gt`Waiting routines keep their retry times. See Bots for details.`,
        ]
          .filter(Boolean)
          .join("\n")}
        detailColor="secondaryInk"
        value={available && !loading ? gt`Refresh` : null}
        accessory={loading ? "spinner" : "none"}
        onPress={
          available && !loading
            ? () => {
                setRefresh((value) => value + 1);
                if (changed) void matterBotsActions.refresh();
              }
            : undefined
        }
      />
    </MSection>
  );
}
