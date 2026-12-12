import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  botRoles,
  defaultBotInstructions,
  newBotProjects,
  newBotScope,
  type BotRole,
} from "@t3tools/client-runtime/matter/bot-presets";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useEnvironmentServerConfig, useProjects } from "../../../../state/entities";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { matterBotsActions, useMatterBots } from "../api/matterBots";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MGroupedScreen } from "../ui/MScreen";
import { useMatterTintFill } from "../ui/tokens";
import {
  BotAvatarSection,
  BotNameRoleSection,
  BotPlacementSection,
  useDefaultBotModel,
  type BotDraft,
  type MascotAvatar,
} from "./BotFields";
import { describeBotError } from "./botErrors";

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
  const [delegate, setDelegate] = useState(false);
  const [draft, setDraft] = useState<BotDraft>(() => ({
    name: "",
    avatar: startingAvatar(),
    providerInstanceId: null,
    model: null,
    projectId: null,
  }));
  const [saving, setSaving] = useState(false);
  const saved = useRef(false);
  const patch = (next: Partial<BotDraft>) => setDraft((current) => ({ ...current, ...next }));
  const model =
    draft.providerInstanceId !== null && draft.model !== null
      ? { providerInstanceId: draft.providerInstanceId, model: draft.model }
      : fallbackModel;
  const name = draft.name.trim();
  const rolePrompt = instructions[role].trim();
  const config = useEnvironmentServerConfig(machine);
  const projects = newBotProjects(useProjects(), machine, config?.scratchWorkspaceRoot);
  const scope = newBotScope(role, draft.projectId, projects, delegate);
  const connected = roster.machines.some((host) => host.environmentId === machine);
  const canAdd =
    name.length > 0 &&
    rolePrompt.length > 0 &&
    model !== null &&
    connected &&
    scope !== null &&
    !saving;
  const dirty =
    name.length > 0 ||
    botRoles.some(({ value }) => instructions[value] !== defaultBotInstructions[value]);

  const add = useStableCallback(() => {
    if (!canAdd || machine === null || model === null || !scope) return;
    setSaving(true);
    matterBotsActions
      .create(machine, {
        name,
        rolePrompt,
        avatar: draft.avatar,
        providerInstanceId: model.providerInstanceId,
        model: model.model,
        ...scope,
      })
      .then(
        (bot) => {
          saved.current = true;
          successHaptic();
          navigation.goBack();
          if (bot.mainThreadId !== null) {
            startOpeningEnvironmentThread(machine, ThreadId.make(bot.mainThreadId));
            openChat({ environmentId: machine, threadId: bot.mainThreadId });
          }
        },
        (error: unknown) => {
          setSaving(false);
          errorHaptic();
          Dialog.alert(gt`Couldn’t Add the Bot`, describeBotError(error, gt));
        },
      );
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
          label: gt({ context: "header button, save a new bot" })`Add`,
          variant: canAdd ? "done" : "plain",
          tintColor: canAdd ? tintFill : undefined,
          disabled: !canAdd,
          onPress: () => add(),
        },
      ],
    });
  }, [navigation, gt, canAdd, add, tintFill]);

  usePreventRemove(dirty, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.confirm({
      title: gt`Discard This Bot?`,
      message: gt`What you typed will be lost.`,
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
      <BotNameRoleSection
        autoFocus
        name={draft.name}
        preset={{
          value: role,
          onSelect: (next) => {
            if (next === role) return;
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
          if (next === machine) return;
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
      <View style={{ height: keyboardHeight }} />
    </MGroupedScreen>
  );
}
