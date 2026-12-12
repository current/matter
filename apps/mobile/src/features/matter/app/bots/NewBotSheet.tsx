import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  botRoles,
  botStarters,
  defaultBotInstructions,
  newBotProjects,
  newBotScope,
  type BotRole,
} from "@t3tools/client-runtime/matter/bot-presets";
import {
  AuthOrchestrationOperateScope,
  matterBotMainThreadId,
  type EnvironmentId,
  type MatterBot,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { ComposerAttachmentStrip } from "../../../../components/ComposerAttachmentStrip";
import * as Dialog from "../../../../components/ui/Dialog";
import type { DraftComposerAttachment } from "../../../../lib/composerImages";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useEnvironmentServerConfig, useProjects } from "../../../../state/entities";
import { readEnvironmentScope, useEnvironmentScope } from "../../../../state/session";
import { useComposerAttachmentActions } from "../../../../state/use-composer-attachment-actions";
import {
  appendComposerDraftAttachments,
  appendComposerDraftText,
  clearComposerDraft,
  getComposerDraftSnapshot,
  removeComposerDraftAttachment,
  useComposerDraft,
  waitForComposerDraftsLoaded,
} from "../../../../state/use-composer-drafts";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { matterBotsActions, useMatterBots } from "../api/matterBots";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { TaskMenuRow } from "../tasks/TaskMenuRow";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterTintFill } from "../ui/tokens";
import {
  BotAvatarSection,
  BotNameRoleSection,
  BotPlacementSection,
  useDefaultBotModel,
  type BotDraft,
  type MascotAvatar,
} from "./BotFields";
import { describeBotError } from "./botErrors";

function prepareFirstDraft(
  key: string,
  starter: string,
  attachments: readonly DraftComposerAttachment[],
) {
  if (!starter && !attachments.length) return true;
  const { text, attachments: currentFiles } = getComposerDraftSnapshot(key);
  const addStarter = starter !== "" && !text && !currentFiles.length;
  const rejected = appendComposerDraftAttachments(key, attachments, {
    insertion: { text, start: text.length, end: text.length },
    appendReference: true,
    skipImageReferencesWithoutText: !addStarter,
    allOrNothing: true,
  });
  if (rejected) return false;
  if (addStarter) {
    // Append after any file references, and only once the whole selection fits.
    appendComposerDraftText(key, starter);
  }
  return true;
}

/** A face to start from, different for each new sheet. */
function startingAvatar(): MascotAvatar {
  const colors = ["violet", "green", "orange", "cyan", "blue", "yellow", "magenta"] as const;
  const seed = Math.floor(Math.random() * 1_000_000);
  return { kind: "mascot", shape: seed % 8, color: colors[seed % colors.length]! };
}

/**
 * A new bot, as Contacts adds a contact: name and role first, then its face, then where it runs.
 * Add creates it on its machine and opens its chat.
 */
export function NewBotSheet() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation();
  const openChat = useOpenChat();
  const roster = useMatterBots();
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | null>(
    roster.machines[0]?.environmentId ?? null,
  );
  const machine = environmentId ?? roster.machines[0]?.environmentId ?? null;
  const fallbackModel = useDefaultBotModel(machine);
  const [identity] = useState(() => `new-${Math.random().toString(36).slice(2)}`);
  const [role, setRole] = useState<BotRole>("assistant");
  const [instructions, setInstructions] = useState(defaultBotInstructions);
  const [starters, setStarters] = useState<Partial<Record<BotRole, string>>>({});
  const starter = starters[role] ?? "";
  const [delegate, setDelegate] = useState(false);
  const [draft, setDraft] = useState<BotDraft>(() => ({
    name: "",
    avatar: startingAvatar(),
    providerInstanceId: null,
    model: null,
    projectId: null,
  }));
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<MatterBot | null>(null);
  const [picking, setPicking] = useState(false);
  const saved = useRef(false);
  const patch = (next: Partial<BotDraft>) => setDraft((current) => ({ ...current, ...next }));
  const model =
    draft.providerInstanceId !== null && draft.model !== null
      ? { providerInstanceId: draft.providerInstanceId, model: draft.model }
      : fallbackModel;
  const name = draft.name.trim();
  const rolePrompt = instructions[role].trim();
  const config = useEnvironmentServerConfig(machine);
  const canOperate = useEnvironmentScope(machine, AuthOrchestrationOperateScope);
  // No environment prefix until the host returns the bot's chat. The upload worker ignores this key.
  const { attachments } = useComposerDraft(identity);
  const picker = useComposerAttachmentActions({
    draftKey: identity,
    serverConfig: config,
    locked: saving || picking || !canOperate,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel outstanding native pickers and release files when the sheet closes
  useLayoutEffect(() => () => clearComposerDraft(identity), [identity]);
  const pick = (kind: "photos" | "files") => {
    if (!machine || saving || picking || !canOperate) return;
    setEnvironmentId(machine);
    setPicking(true);
    const request =
      kind === "files" ? picker.onPickDraftFiles() : picker.onPickDraftMedia("library");
    void request.then(
      () => setPicking(false),
      () => {
        setPicking(false);
        Dialog.alert(gt`Could not attach file`, gt`Try again.`);
      },
    );
  };
  const projects = newBotProjects(useProjects(), machine, config?.scratchWorkspaceRoot);
  const scope = newBotScope(role, draft.projectId, projects, {
    scratchWorkspaceRoot: config?.scratchWorkspaceRoot,
    delegate,
  });
  const connected = roster.machines.some((host) => host.environmentId === machine);
  const input =
    name && rolePrompt && model && scope
      ? {
          name,
          rolePrompt,
          avatar: draft.avatar,
          providerInstanceId: model.providerInstanceId,
          model: model.model,
          ...scope,
        }
      : null;
  const canAdd = !!(created || input) && connected && canOperate && !picking && !saving;
  const dirty =
    attachments.length > 0 ||
    name.length > 0 ||
    botRoles.some(({ value }) => instructions[value] !== defaultBotInstructions[value]);

  const add = useStableCallback(async () => {
    if (
      !canAdd ||
      machine === null ||
      !readEnvironmentScope(machine, AuthOrchestrationOperateScope)
    )
      return;
    setEnvironmentId(machine);
    setSaving(true);
    let bot = created;
    if (!bot && input) {
      bot = await matterBotsActions.create(machine, input).catch((error: unknown) => {
        setSaving(false);
        errorHaptic();
        Dialog.alert(gt`Couldn’t Add the Bot`, describeBotError(error, gt));
        return null;
      });
    }
    if (!bot) return;
    const target = bot.mainThreadId
      ? { environmentId: machine, threadId: bot.mainThreadId }
      : await matterBotsActions.prepareChat(machine, bot.id).catch(() => null);
    const ready =
      !(starter || attachments.length) ||
      (await waitForComposerDraftsLoaded().then(
        () => true,
        () => false,
      ));
    if (
      !target ||
      !ready ||
      target.environmentId !== machine ||
      target.threadId !== matterBotMainThreadId(bot.id) ||
      !readEnvironmentScope(machine, AuthOrchestrationOperateScope) ||
      !prepareFirstDraft(scopedThreadKey(machine, target.threadId), starter, attachments)
    ) {
      setCreated(bot);
      setSaving(false);
      errorHaptic();
      Dialog.alert(
        gt`Couldn’t Open Chat`,
        gt`The bot was created. Your draft is still here. Try again.`,
      );
      return;
    }
    saved.current = true;
    successHaptic();
    navigation.goBack();
    startOpeningEnvironmentThread(machine, target.threadId);
    openChat(target);
  });

  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel and Add are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: created ? gt`Open Chat` : gt({ context: "header button, save a new bot" })`Add`,
          variant: canAdd ? "done" : "plain",
          tintColor: canAdd ? tintFill : undefined,
          disabled: !canAdd,
          onPress: () => void add(),
        },
      ],
    });
  }, [navigation, gt, canAdd, add, tintFill, created]);

  usePreventRemove(created ? attachments.length > 0 || saving : dirty, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.confirm({
      title: created ? gt`Discard Attachments?` : gt`Discard This Bot?`,
      message: attachments.length
        ? gt`Your selected files will be removed from the draft.`
        : gt`What you typed will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt({ context: "throw away an unsaved bot" })`Discard`,
      destructive: true,
      onConfirm: () => navigation.dispatch(data.action),
    });
  });

  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  if (machine === null) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="person.2"
          title={gt`Matter Bots Is Off`}
          description={gt`Turn on Matter Bots in Settings → Add-ons on a connected machine to add a bot there.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      {created ? (
        <MSection>
          <MRow
            title={created.name}
            subtitle={gt`Bot created. Open the chat to review your draft.`}
          />
        </MSection>
      ) : (
        <>
          <BotNameRoleSection
            autoFocus
            name={draft.name}
            preset={{
              value: role,
              onSelect: (next) => {
                if (next === role || saving) return;
                setRole(next);
                setDelegate(false);
              },
            }}
            rolePrompt={instructions[role]}
            onNameChange={(value) => patch({ name: value })}
            onRoleChange={(value) => setInstructions((current) => ({ ...current, [role]: value }))}
          />
          <BotAvatarSection
            identity={identity}
            avatar={draft.avatar as MascotAvatar}
            onChange={(avatar) => patch({ avatar })}
          />
          <BotPlacementSection
            environmentId={machine}
            draft={{ ...draft, ...model }}
            machines={roster.machines}
            newBotProjects={projects}
            lead={
              role === "lead"
                ? {
                    delegate: scope?.grants.delegate ?? false,
                    disabled: !scope || !connected || saving,
                    onDelegateChange: setDelegate,
                  }
                : null
            }
            onMachine={(next) => {
              if (next === machine || saving || picking) return;
              clearComposerDraft(identity);
              setEnvironmentId(next);
              setDelegate(false);
              // Models and projects belong to the machine.
              patch({ providerInstanceId: null, model: null, projectId: null });
            }}
            onChange={(next) => {
              if (next.projectId !== undefined && next.projectId !== draft.projectId)
                setDelegate(false);
              patch(next);
            }}
          />
        </>
      )}
      <MSection
        header={gt`First Message`}
        footer={gt`You can edit your first message and review attachments in chat before sending.`}
      >
        <TaskMenuRow
          title={gt({ context: "optional first message for a new bot" })`Draft`}
          icon={{ name: "text.bubble.fill", tile: MatterColors.blue }}
          choices={[
            { value: "", label: gt({ context: "no first message for a bot" })`None` },
            ...botStarters[role].map(({ label, prompt }) => ({ value: prompt, label: m(label) })),
          ]}
          selected={starter}
          disabled={saving || picking || !canOperate}
          onSelect={(prompt) => setStarters((current) => ({ ...current, [role]: prompt }))}
        />
        <MRow
          title={gt`Photo Library`}
          action
          disabled={saving || picking || !canOperate}
          accessory="none"
          onPress={() => pick("photos")}
        />
        {config?.environment.capabilities.fileAttachments ? (
          <MRow
            title={gt`Choose Files`}
            action
            disabled={saving || picking || !canOperate}
            accessory="none"
            onPress={() => pick("files")}
          />
        ) : null}
        {attachments.length ? (
          <View style={{ padding: 12 }} pointerEvents={saving || picking ? "none" : "auto"}>
            <ComposerAttachmentStrip
              attachments={attachments}
              onRemove={(id) => removeComposerDraftAttachment(identity, id)}
            />
          </View>
        ) : null}
      </MSection>
      <View style={{ height: keyboardHeight }} />
    </MGroupedScreen>
  );
}
