import { defaultMatterBotAvatar } from "@t3tools/client-runtime/matter/bot-avatar";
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
  botTemplateExtras,
  type MatterBotTemplate,
} from "@t3tools/client-runtime/matter/bot-templates";
import { transferComputer } from "@t3tools/client-runtime/matter/bot-transfer";
import { usePreferredBotMachine } from "./botHost";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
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
import { confirmBarItems } from "../ui/confirmBarItem";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { useMatterTintFill } from "../ui/tokens";
import {
  BotAvatarSection,
  BotInstructionsField,
  BotMachineRow,
  BotNameField,
  BotPlacementSection,
  BotRoleMenu,
  type BotDraft,
  type MascotAvatar,
} from "./BotFields";
import { describeBotError } from "./botErrors";
import { pickBotTemplate } from "./botTemplateFiles";
import { BotTemplateRows, NewBotTemplateSection } from "./BotTemplateRows";
import { useNewBotModelRows } from "./NewBotModelRows";
import { useBotRequest } from "./useBotRequest";
import { useNewBotModel } from "./useNewBotModel";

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

/**
 * A new bot asks for a name, a job and where it runs. Everything else has a default and waits under
 * More Options. Add creates the bot on its machine and opens its chat.
 */
export function NewBotSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const roster = useMatterBots();
  const preferred = usePreferredBotMachine(roster.machines);
  const [machine, setEnvironmentId] = useState<EnvironmentId | null>(preferred);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native Cancel item also dismisses an empty sheet
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
    });
  }, [navigation, gt]);
  if (machine === null && preferred) setEnvironmentId(preferred);
  if (machine === null) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="person.2"
          title={gt`Matter Bots Is Off`}
          description={gt`Turn on Matter Bots in Settings → Bots and add-ons on a connected machine to add a bot there.`}
        />
      </MGroupedScreen>
    );
  }
  return <NewBotForm machine={machine} setEnvironmentId={setEnvironmentId} roster={roster} />;
}

function NewBotForm({
  machine,
  setEnvironmentId,
  roster,
}: {
  machine: EnvironmentId;
  setEnvironmentId: (id: EnvironmentId) => void;
  roster: ReturnType<typeof useMatterBots>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation();
  const openChat = useOpenChat();
  const [identity] = useState(() => `new-${Math.random().toString(36).slice(2)}`);
  const [role, setRole] = useState<BotRole>("assistant");
  const [instructions, setInstructions] = useState(defaultBotInstructions);
  const [starters, setStarters] = useState<Partial<Record<BotRole, string>>>({});
  const starter = starters[role] ?? "";
  const [delegate, setDelegate] = useState(false);
  // Null until the user picks, so the computer's own default applies.
  const [dailyCheckIns, setDailyCheckIns] = useState<boolean | null>(null);
  const [draft, setDraft] = useState<BotDraft>(() => ({
    name: "",
    avatar: defaultMatterBotAvatar(identity),
    providerInstanceId: null,
    model: null,
    projectId: null,
  }));
  const [saving, setSaving] = useState(false);
  // The draft a template replaced, so Remove Template puts it back.
  const [template, setTemplate] = useState<{
    value: MatterBotTemplate;
    before: { draft: BotDraft; role: BotRole; instructions: typeof instructions };
  } | null>(null);
  const [created, setCreated] = useState<MatterBot | null>(null);
  const [picking, setPicking] = useState(false);
  const [showOptions, setShowOptions] = useState(false);
  const saved = useRef(false);
  const adding = useRef(false);
  const patch = (next: Partial<BotDraft>) => setDraft((current) => ({ ...current, ...next }));
  const name = draft.name.trim();
  const rolePrompt = instructions[role].trim();
  const config = useEnvironmentServerConfig(machine);
  const canOperate = useEnvironmentScope(machine, AuthOrchestrationOperateScope);
  const projects = newBotProjects(useProjects(), machine, config?.scratchWorkspaceRoot);
  const scope = newBotScope(role, draft.projectId, projects, {
    scratchWorkspaceRoot: config?.scratchWorkspaceRoot,
    delegate,
  });
  const machines = roster.machines.map((item) => ({
    environmentId: item.environmentId,
    label: transferComputer(item, roster.machines).label,
  }));
  const computer = machines.find((host) => host.environmentId === machine);
  const connected = !!computer && !roster.failedIds.includes(machine);
  const hostStatus = useBotRequest(() => matterBotsActions.hostStatus(machine), connected, machine);
  const workspace =
    draft.projectId === null
      ? config?.scratchWorkspaceRoot
      : projects.find((project) => project.id === draft.projectId)?.workspaceRoot;
  const model = useNewBotModel(
    machine,
    connected ? computer.label : null,
    draft.projectId,
    workspace ?? null,
    config,
    saving || picking || !!created,
  );
  const placementDisabled = saving || picking || model.writing;
  const modelRows = useNewBotModelRows(model, computer?.label ?? machine, placementDisabled);
  // No environment prefix until the host returns the bot's chat. The upload worker ignores this key.
  const { attachments } = useComposerDraft(identity);
  const picker = useComposerAttachmentActions({
    draftKey: identity,
    serverConfig: config,
    locked: placementDisabled || !canOperate,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel outstanding native pickers and release files when the sheet closes
  useLayoutEffect(() => () => clearComposerDraft(identity), [identity]);
  const fillFromTemplate = (value: MatterBotTemplate) => {
    const before = template?.before ?? { draft, role, instructions };
    setTemplate({ value, before });
    setDraft((current) => ({
      ...current,
      name: value.name,
      ...(value.avatar ? { avatar: value.avatar } : {}),
    }));
    setInstructions((current) => ({ ...current, custom: value.rolePrompt }));
    setStarters((current) => ({ ...current, custom: "" }));
    setRole("custom");
    setDelegate(false);
  };
  const chooseTemplate = () => {
    if (placementDisabled) return;
    setPicking(true);
    void pickBotTemplate().then(
      (result) => {
        setPicking(false);
        if (!result) return;
        if ("error" in result) {
          errorHaptic();
          Dialog.alert(gt`Can’t Use This Template`, m(result.error));
          return;
        }
        const replacing = name.length > 0 && name !== result.template.name;
        if (!replacing) return fillFromTemplate(result.template);
        Dialog.confirm({
          title: gt`Replace Your Draft?`,
          message: gt`The template fills in the name, face and instructions.`,
          cancelText: gt`Keep Editing`,
          confirmText: gt`Replace`,
          onConfirm: () => fillFromTemplate(result.template),
        });
      },
      () => {
        setPicking(false);
        Dialog.alert(gt`Couldn’t Open the File`, gt`Try again.`);
      },
    );
  };
  const removeTemplate = () => {
    if (!template) return;
    setDraft((current) => ({
      ...current,
      name: template.before.draft.name,
      avatar: template.before.draft.avatar,
    }));
    setInstructions(template.before.instructions);
    setRole(template.before.role);
    setTemplate(null);
  };
  const pick = (kind: "photos" | "files") => {
    if (placementDisabled || !canOperate) return;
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
  const selection = model.selection;
  const input =
    name && rolePrompt && model.ready && selection && scope
      ? {
          name,
          rolePrompt,
          avatar: draft.avatar,
          providerInstanceId: selection.instanceId,
          model: selection.model,
          ...(selection.options ? { options: selection.options } : {}),
          ...(dailyCheckIns === null ? {} : { dailyCheckIns }),
          ...scope,
        }
      : null;
  const canAdd =
    !!(created || input) && connected && model.online && canOperate && !placementDisabled;
  const dirty =
    template !== null ||
    attachments.length > 0 ||
    name.length > 0 ||
    botRoles.some(({ value }) => instructions[value] !== defaultBotInstructions[value]);

  const binding = model.binding;
  const option = model.option;
  const add = useStableCallback(
    async (expected: typeof binding, chosen: typeof selection, account: typeof option) => {
      if (
        !canAdd ||
        adding.current ||
        expected !== binding ||
        chosen !== selection ||
        account !== option ||
        !model.current() ||
        !readEnvironmentScope(machine, AuthOrchestrationOperateScope)
      )
        return;
      adding.current = true;
      setSaving(true);
      let bot = created;
      if (!bot && input) {
        bot = await model.create(input).catch((error: unknown) => {
          adding.current = false;
          setSaving(false);
          errorHaptic();
          model.retry();
          void matterBotsActions.refresh().catch(() => undefined);
          Dialog.alert(
            gt`Couldn’t Confirm the New Bot`,
            gt`${{ reason: describeBotError(error, gt) }} Check your bots before adding another.`,
          );
          return null;
        });
      }
      if (!bot) return;
      const extras = template && !created ? botTemplateExtras(template.value) : null;
      if (extras) {
        // The bot exists either way: say what's missing rather than offering to add it again.
        await matterBotsActions
          .applyTemplate(machine, bot.id, extras)
          .catch((error: unknown) =>
            Dialog.alert(
              gt`Couldn’t Add Routines and Playbooks`,
              gt`${{ name: bot.name }} was created. ${{ reason: describeBotError(error, gt) }}`,
            ),
          );
      }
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
        !model.current() ||
        !ready ||
        target.environmentId !== machine ||
        target.threadId !== matterBotMainThreadId(bot.id) ||
        !readEnvironmentScope(machine, AuthOrchestrationOperateScope) ||
        !prepareFirstDraft(scopedThreadKey(machine, target.threadId), starter, attachments)
      ) {
        adding.current = false;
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
    },
  );

  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Add is a native bar item
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        ...confirmBarItems({
          title: created ? gt`Open Chat` : gt({ context: "header button, save a new bot" })`Add`,
          enabled: canAdd,
          busy: saving,
          fill: tintFill,
          onPress: () => {
            if (canAdd) void add(binding, selection, option);
          },
        }),
      ],
    });
  }, [navigation, gt, canAdd, saving, add, tintFill, created, binding, selection, option]);

  usePreventRemove(
    model.writing || (created ? attachments.length > 0 || saving : dirty),
    ({ data }) => {
      if (saved.current) {
        navigation.dispatch(data.action);
        return;
      }
      if (saving || model.writing) return;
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
    },
  );

  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const requiresProject = role === "lead" || !config?.scratchWorkspaceRoot;
  // What keeps Add off while the rows that fix it are hidden.
  const missing = !model.online
    ? gt`Connect with permission to read and operate bots.`
    : model.failed
      ? gt`Couldn’t check the default on ${{ host: computer?.label ?? machine }}.`
      : model.review !== undefined && !model.available
        ? gt`Choose a model for this bot.`
        : role !== "custom" && rolePrompt === ""
          ? gt`Write instructions for this bot.`
          : null;
  const changeMachine = (next: EnvironmentId) => {
    if (
      next === machine ||
      adding.current ||
      placementDisabled ||
      !machines.some((host) => host.environmentId === next) ||
      !model.changePlacement(null, null, true)
    )
      return;
    clearComposerDraft(identity);
    setEnvironmentId(next);
    setDelegate(false);
    // Models and projects belong to the machine.
    patch({ providerInstanceId: null, model: null, projectId: null });
  };
  const placement = {
    environmentId: machine,
    draft,
    newBotModelRows: modelRows,
    placementDisabled,
    newBotProjects: projects,
    lead:
      role === "lead"
        ? {
            delegate: scope?.grants.delegate ?? false,
            disabled: !scope || !connected || saving,
            onDelegateChange: setDelegate,
          }
        : null,
    onChange: (next: Partial<BotDraft>) => {
      if (
        adding.current ||
        placementDisabled ||
        next.projectId === undefined ||
        next.projectId === draft.projectId
      )
        return;
      const root =
        next.projectId === null
          ? config?.scratchWorkspaceRoot
          : projects.find((project) => project.id === next.projectId)?.workspaceRoot;
      if (!model.changePlacement(next.projectId, root ?? null)) return;
      setDelegate(false);
      patch(next);
    },
  };
  const instructionsField = (
    <BotInstructionsField
      label={gt`Instructions`}
      placeholder={gt`Instructions`}
      value={instructions[role]}
      onChange={(value) => setInstructions((current) => ({ ...current, [role]: value }))}
    />
  );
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
          <MSection>
            <BotNameField
              autoFocus
              name={draft.name}
              onNameChange={(value) => patch({ name: value })}
            />
            <BotRoleMenu
              value={role}
              onSelect={(next) => {
                if (next === role || saving) return;
                setRole(next);
                setDelegate(false);
              }}
            />
            {role === "custom" ? instructionsField : null}
            <BotMachineRow
              environmentId={machine}
              machines={machines}
              disabled={placementDisabled}
              onMachine={changeMachine}
            />
          </MSection>
          {requiresProject ? <BotPlacementSection {...placement} part="project" /> : null}
          <MSection>
            <MRow
              title={showOptions ? gt`Hide Options` : gt`More Options`}
              subtitle={showOptions ? null : (missing ?? gt`Face, model, project, files`)}
              action
              accessory="none"
              onPress={() => setShowOptions(!showOptions)}
            />
          </MSection>
        </>
      )}
      {showOptions && !created ? (
        <>
          <NewBotTemplateSection
            template={template?.value ?? null}
            disabled={placementDisabled}
            onPick={chooseTemplate}
            onRemove={removeTemplate}
          />
          {role === "custom" ? null : (
            <MSection header={gt`Instructions`}>{instructionsField}</MSection>
          )}
          <BotAvatarSection
            identity={identity}
            avatar={draft.avatar as MascotAvatar}
            onChange={(avatar) => patch({ avatar })}
          />
          <BotPlacementSection {...placement} {...(requiresProject ? { part: "model" } : {})} />
          {hostStatus.value ? (
            <MSection footer={gt`Check in once a day on unfinished work in this bot’s scratchpad.`}>
              <MSwitchRow
                title={gt`Daily check-ins`}
                icon={{ glyph: "done" }}
                value={dailyCheckIns ?? hostStatus.value.newBotsCheckInDaily ?? true}
                disabled={!canOperate || saving}
                onValueChange={setDailyCheckIns}
              />
            </MSection>
          ) : null}
          {template ? <BotTemplateRows template={template.value} /> : null}
        </>
      ) : null}
      {showOptions || created ? (
        <MSection
          header={gt`First message`}
          footer={gt`You can edit your first message and review attachments in chat before sending.`}
        >
          <TaskMenuRow
            title={gt({ context: "optional first message for a new bot" })`Draft`}
            icon={{ glyph: "messages" }}
            choices={[
              { value: "", label: gt({ context: "no first message for a bot" })`None` },
              ...(role === "custom" && template?.value.starters.length
                ? template.value.starters.map(({ label, prompt }) => ({ value: prompt, label }))
                : botStarters[role].map(({ label, prompt }) => ({
                    value: prompt,
                    label: m(label),
                  }))),
            ]}
            selected={starter}
            disabled={placementDisabled || !canOperate}
            onSelect={(prompt) => setStarters((current) => ({ ...current, [role]: prompt }))}
          />
          <MRow
            title={gt`Photo Library`}
            action
            disabled={placementDisabled || !canOperate}
            accessory="none"
            onPress={() => pick("photos")}
          />
          {config?.environment.capabilities.fileAttachments ? (
            <MRow
              title={gt`Choose Files`}
              action
              disabled={placementDisabled || !canOperate}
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
      ) : null}
      <View style={{ height: keyboardHeight }} />
    </MGroupedScreen>
  );
}
