import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { AddonListResponse } from "@t3tools/contracts/matterAddons";
import type { MatterBotGrants } from "@t3tools/contracts/matterNativeBots";
import { visibleBotGrants } from "@t3tools/shared/matterBotGrantsCopy";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";

import * as Dialog from "../../../../components/ui/Dialog";
import { useEnvironmentScope } from "../../../../state/session";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import {
  matterBotsActions,
  matterBotsRequest,
  useMachineBot,
  type MachineBot,
} from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { errorHaptic } from "../ui/haptics";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { useMatterTintFill } from "../ui/tokens";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { describeBotError } from "./botErrors";
import { BotSendRules } from "./BotSendRules";
import { useBotRequest } from "./useBotRequest";

export function BotPermissionsSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { params } = useMatterRoute<MatterRootParamList, "BotPermissions">();
  const entry = useMachineBot(params.environmentId, params.botId);
  const id = entry?.environmentId ?? null;
  const connected = useWorkspaceEnvironments().some(
    (env) => env.environmentId === id && env.connectionState === "connected",
  );
  const read = useEnvironmentScope(id, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(id, AuthOrchestrationOperateScope);
  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Done lives in the native sheet header.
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
  }, [gt, navigation, tintFill]);
  if (!entry || !connected || !read) {
    return (
      <MGroupedScreen>
        <MSection>
          <MRow
            title={gt`Permissions unavailable`}
            subtitle={
              !read && connected
                ? gt`This device can’t read bots on this machine.`
                : gt`Check that the bot and its machine are available.`
            }
          />
        </MSection>
      </MGroupedScreen>
    );
  }
  return <Permissions key={JSON.stringify([id, entry.bot.id])} entry={entry} operate={operate} />;
}

function Permissions({
  entry,
  operate,
}: {
  readonly entry: MachineBot;
  readonly operate: boolean;
}) {
  const { environmentId, machineLabel, bot } = entry;
  const gt = useGT();
  const m = useMessages();
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);
  const addons = useBotRequest(
    () =>
      matterBotsRequest<AddonListResponse>(environmentId, {
        method: "GET",
        path: "/api/mattr/addons",
      }),
    true,
    environmentId,
  );
  const host = useBotRequest(
    () => matterBotsActions.hostStatus(environmentId),
    true,
    environmentId,
  );
  const grants = visibleBotGrants(bot.grants, addons.value, host.value?.desktopApps === true);
  const disabled = (key: keyof MatterBotGrants) =>
    !operate ||
    saving ||
    (!bot.grants[key] && (!bot.enabled || (key === "desktopApps" && !bot.grants.browser)));
  const toggle = async (key: keyof MatterBotGrants, value: boolean) => {
    if (pending.current || disabled(key)) return;
    pending.current = true;
    setSaving(true);
    await matterBotsActions
      .update(environmentId, bot.id, {
        grants: { ...bot.grants, [key]: value },
        expectedGrants: bot.grants,
      })
      .catch(async (error: unknown) => {
        errorHaptic();
        Dialog.alert(gt`Couldn’t Save the Bot`, describeBotError(error, gt));
        await matterBotsActions.refresh();
      })
      .finally(() => {
        pending.current = false;
        setSaving(false);
      });
  };
  return (
    <MGroupedScreen>
      <MSection>
        <MRow
          title={bot.name}
          subtitle={machineLabel}
          leading={
            <MatterBotAvatar
              identity={bot.id}
              avatar={bot.avatar}
              activity={bot.activity}
              size={40}
              motion="static"
            />
          }
        />
      </MSection>
      <MSection
        footer={
          !operate
            ? gt`This device isn’t allowed to change bots on that machine.`
            : !bot.enabled
              ? gt`You can remove access while this bot is paused. Resume it to allow more.`
              : bot.grants.desktopApps
                ? gt`Turning off browser access also turns off desktop apps.`
                : undefined
        }
      >
        {grants.map(({ key, title, description }) => (
          <MSwitchRow
            key={key}
            title={m(title)}
            subtitle={m(description)}
            value={bot.grants[key] === true}
            disabled={disabled(key)}
            onValueChange={(value) => void toggle(key, value)}
          />
        ))}
      </MSection>
      <BotSendRules environmentId={environmentId} botId={bot.id} botName={bot.name} />
      {addons.error || host.error ? (
        <MSection>
          <MRow
            title={gt`Some permissions are unavailable.`}
            subtitle={gt`The bot’s machine couldn’t list all its features.`}
          />
          <MRow
            action
            title={gt`Retry`}
            accessory="none"
            onPress={() => {
              addons.reload();
              host.reload();
            }}
          />
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}
