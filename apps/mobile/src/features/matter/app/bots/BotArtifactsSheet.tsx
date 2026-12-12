import { useIsFocused } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { AuthOrchestrationOperateScope, type MatterBotArtifact } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect } from "react";
import { ActivityIndicator } from "react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { ShellBarItemsContext } from "../../../../native/header-shell-items";
import { useEnvironmentScope } from "../../../../state/session";
import {
  botArtifacts,
  isArtifactsUnavailable,
  type ArtifactOwner,
} from "../api/matterBotArtifacts";
import { isMatterBotsRequestError, useMachineBot } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { pageOptions } from "../navigation/matterScreenOptions";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterTint } from "../ui/tokens";
import { BotArtifactEditor } from "./BotArtifactEditor";
import { describeBotError } from "./botErrors";
import { useBotRequest } from "./useBotRequest";

type Kind = MatterBotArtifact["kind"];
export type ArtifactStackParams = {
  ArtifactLibrary: ArtifactOwner;
  Artifact: { readonly owner: ArtifactOwner; readonly kind: Kind; readonly id?: string };
};

const Stack = createV5StackNavigator<ArtifactStackParams>();
const icons = {
  doc: { name: "doc.text.fill", tile: MatterColors.blue },
  html: { name: "globe", tile: MatterColors.orange },
  react: { name: "chevron.left.forwardslash.chevron.right", tile: MatterColors.indigo },
} as const;

export function BotArtifactsSheet() {
  const gt = useGT();
  const { params } = useMatterRoute<MatterRootParamList, "BotArtifacts">();
  return (
    <ShellBarItemsContext value={null}>
      <Stack.Navigator key={JSON.stringify([params.environmentId, params.botId])}>
        <Stack.Screen
          name="ArtifactLibrary"
          initialParams={params}
          component={ArtifactLibrary}
          options={pageOptions(gt`Artifacts`)}
        />
        <Stack.Screen
          name="Artifact"
          component={BotArtifactEditor}
          options={pageOptions(gt`Artifact`)}
        />
      </Stack.Navigator>
    </ShellBarItemsContext>
  );
}

function ArtifactLibrary() {
  const gt = useGT();
  const navigation = useMatterNavigation<ArtifactStackParams>();
  const { params: owner } = useMatterRoute<ArtifactStackParams, "ArtifactLibrary">();
  const entry = useMachineBot(owner.environmentId, owner.botId);
  const focused = useIsFocused();
  const list = useBotRequest(
    () => botArtifacts.list(owner),
    focused,
    JSON.stringify([owner.environmentId, owner.botId]),
  );
  const operate = useEnvironmentScope(owner.environmentId, AuthOrchestrationOperateScope);
  const canAdd = operate && list.value !== null && entry != null;
  const tint = useMatterTint();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit owns the sheet's Done button and creation menu
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Done`, onPress: () => navigation.getParent()?.goBack() },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        canAdd
          ? [
              {
                type: "menu",
                label: gt`New Artifact`,
                icon: { type: "sfSymbol", name: "plus" },
                tintColor: tint,
                menu: {
                  items: (["doc", "html", "react"] as const).map((kind) => ({
                    type: "action",
                    label:
                      kind === "doc"
                        ? gt`Document`
                        : kind === "html"
                          ? gt`HTML Page`
                          : gt`React App`,
                    icon: { type: "sfSymbol", name: icons[kind].name },
                    onPress: () => navigation.push("Artifact", { owner, kind }),
                  })),
                },
              },
            ]
          : [],
    });
  }, [navigation, gt, canAdd, tint, owner]);

  const error = list.error;
  const unavailable =
    isArtifactsUnavailable(error) ||
    (isMatterBotsRequestError(error) && (error.status === 405 || error.status === 404));
  return (
    <MGroupedScreen>
      {error !== null ? (
        <MEmptyState
          symbol={unavailable ? "doc.on.doc" : "exclamationmark.triangle"}
          title={unavailable ? gt`Artifacts Unavailable` : gt`Couldn’t Load Artifacts`}
          description={
            unavailable
              ? gt`Update Matter on the bot’s computer to use artifacts.`
              : describeBotError(error, gt)
          }
        >
          <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={list.reload} />
        </MEmptyState>
      ) : list.value === null ? (
        <ActivityIndicator style={{ marginTop: 64 }} />
      ) : list.value.length === 0 ? (
        <MEmptyState
          page
          symbol="doc.on.doc"
          title={gt`No Artifacts Yet`}
          description={gt`Documents, HTML pages, and React apps saved by this bot appear here.`}
        />
      ) : (
        <MSection header={entry?.bot.name} iconInset captionInk={MatterColors.secondaryInk}>
          {list.value.map(({ id, kind, title, version, updatedAt }) => (
            <MRow
              key={id}
              title={title}
              icon={icons[kind]}
              subtitle={[
                kind === "doc" ? gt`Document` : kind === "html" ? "HTML" : "React",
                gt`Version ${{ version }}`,
                new Date(updatedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }),
              ].join(" · ")}
              detailColor="secondaryInk"
              onPress={() => navigation.push("Artifact", { owner, kind, id })}
            />
          ))}
        </MSection>
      )}
    </MGroupedScreen>
  );
}
