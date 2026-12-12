import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type { MatterBotUpdateRequest } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { matterBotsActions, useMachineBot, useMatterBots } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { errorHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterTintFill } from "../ui/tokens";
import {
  BotAvatarSection,
  BotNameRoleSection,
  BotPlacementSection,
  type MascotAvatar,
} from "./BotFields";
import { describeBotError } from "./botErrors";

/**
 * A bot's settings, as a contact's details edit in place: each change saves as it is made, and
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
    <BotSettingsForm key={JSON.stringify([entry.environmentId, entry.bot.id])} entry={entry} />
  );
}

function BotSettingsForm(props: { readonly entry: NonNullable<ReturnType<typeof useMachineBot>> }) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { environmentId, bot } = props.entry;
  const [name, setName] = useState(bot.name);
  const [role, setRole] = useState(bot.rolePrompt);
  // What the fields started from: only text changed here is sent, so closing the sheet never
  // writes back a name or role an agent changed meanwhile.
  const seen = useRef({ name: bot.name, role: bot.rolePrompt });
  const save = (patch: MatterBotUpdateRequest) =>
    matterBotsActions.update(environmentId, bot.id, patch).catch((error: unknown) => {
      errorHaptic();
      Dialog.alert(gt`Couldn’t Save the Bot`, describeBotError(error, gt));
    });
  const commitText = useStableCallback(() => {
    const nextName = name.trim();
    const nextRole = role.trim();
    const patch: MatterBotUpdateRequest = {
      ...(nextName.length > 0 && nextName !== seen.current.name ? { name: nextName } : {}),
      ...(nextRole.length > 0 && nextRole !== seen.current.role ? { rolePrompt: nextRole } : {}),
    };
    if (Object.keys(patch).length === 0) return;
    seen.current = { name: nextName || seen.current.name, role: nextRole || seen.current.role };
    void save(patch);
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
      <BotPlacementSection
        environmentId={environmentId}
        projectLocked={bot.mainThreadId !== null}
        draft={bot}
        onChange={(patch) =>
          void save({
            ...(patch.providerInstanceId && patch.model
              ? { providerInstanceId: patch.providerInstanceId, model: patch.model }
              : {}),
            ...(patch.projectId !== undefined ? { projectId: patch.projectId } : {}),
          })
        }
      />
      <MSection
        footer={gt`A paused bot keeps its chat and memory but runs no routines and takes no messages.`}
      >
        <MSwitchRow
          title={gt({ context: "a bot is switched on" })`Active`}
          icon={{ name: "power", tile: MatterColors.green }}
          value={bot.enabled}
          onValueChange={(enabled) => void save({ enabled })}
        />
      </MSection>
    </MGroupedScreen>
  );
}
