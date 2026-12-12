import { useIsFocused } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type MatterBotArtifact,
  type MatterBotArtifactCreateRequest,
} from "@t3tools/contracts";
import { matterArtifactStarters } from "@t3tools/shared/matterArtifactStarters";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";

import { useNowMinuteMs } from "../../../../lib/clock";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { ShellBarItemsContext } from "../../../../native/header-shell-items";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import { useEnvironmentScope, useEnvironmentSessionId } from "../../../../state/session";
import {
  botArtifacts,
  isArtifactsUnavailable,
  type ArtifactOwner,
} from "../api/matterBotArtifacts";
import { isMatterBotsRequestError, useMachineBot, useMatterBots } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { pageOptions } from "../navigation/matterScreenOptions";
import { selectionHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { MatterColors, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import { artifactIcons } from "./artifactIcons";
import { artifactLibrarySections } from "./artifactLibrary";
import { BotArtifactLink } from "./BotArtifactLink";
import { BotArtifactEditor } from "./BotArtifactEditor";
import { describeBotError } from "./botErrors";
import { setBotPinned, useBotPins } from "./botPins";
import { useBotRequest } from "./useBotRequest";

type Kind = MatterBotArtifact["kind"];
const starterIcons = {
  assignments: { name: "checklist", tile: MatterColors.blue },
  rubric: { name: "list.clipboard.fill", tile: MatterColors.green },
  brief: { name: "briefcase.fill", tile: MatterColors.orange },
  cards: { name: "rectangle.stack.fill", tile: MatterColors.indigo },
  packing: { name: "backpack.fill", tile: MatterColors.blue },
} as const;

export type ArtifactStackParams = {
  ArtifactLibrary: ArtifactOwner;
  Artifact: {
    readonly owner: ArtifactOwner;
    readonly kind: Kind;
    readonly starter?: Pick<MatterBotArtifactCreateRequest, "title" | "content">;
    readonly openTable?: boolean;
    readonly id?: string;
    readonly version?: number;
  };
  ArtifactLink: {
    readonly owner: ArtifactOwner;
    readonly id: string;
    readonly title: string;
    readonly version: number;
  };
};

const Stack = createV5StackNavigator<ArtifactStackParams>();
export function BotArtifactsSheet() {
  const gt = useGT();
  const { params } = useMatterRoute<MatterRootParamList, "BotArtifacts">();
  return (
    <ShellBarItemsContext value={null}>
      <Stack.Navigator key={JSON.stringify([params.environmentId, params.botId, params.threadId])}>
        <Stack.Screen
          name="ArtifactLibrary"
          initialParams={{
            environmentId: params.environmentId,
            botId: params.botId,
            ...(params.threadId === undefined ? {} : { threadId: params.threadId }),
          }}
          component={ArtifactLibrary}
          options={pageOptions(gt`Artifacts`)}
        />
        <Stack.Screen
          name="Artifact"
          component={BotArtifactEditor}
          options={{ ...pageOptions(gt`Artifact`), headerTransparent: false }}
        />
        <Stack.Screen
          name="ArtifactLink"
          component={BotArtifactLink}
          options={pageOptions(gt`Read-Only Link`)}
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
  const roster = useMatterBots();
  const { presentation } = useEnvironmentPresentation(owner.environmentId);
  const session = useEnvironmentSessionId(owner.environmentId);
  const canRead = useEnvironmentScope(owner.environmentId, AuthOrchestrationReadScope);
  const focused = useIsFocused();
  const list = useBotRequest(
    () => botArtifacts.list(owner),
    focused,
    JSON.stringify([owner.environmentId, owner.botId, session]),
  );
  const operate = useEnvironmentScope(owner.environmentId, AuthOrchestrationOperateScope);
  const canAdd =
    operate &&
    canRead &&
    session !== null &&
    presentation?.connection.phase === "connected" &&
    list.value !== null &&
    entry !== null &&
    !roster.failedIds.includes(owner.environmentId);
  const create = useStableCallback(
    (kind: Kind, starter?: ReturnType<typeof matterArtifactStarters>[number]) => {
      if (!canAdd || !navigation.isFocused()) return;
      navigation.push("Artifact", {
        owner,
        kind,
        ...(starter?.id === "assignments" ? { openTable: true } : {}),
        ...(starter ? { starter: { title: starter.title, content: starter.content } } : {}),
      });
    },
  );
  const labels = { doc: gt`Document`, html: gt`HTML Page`, react: gt`React App` };
  const starters = matterArtifactStarters(useMessages());
  const choices = [
    {
      key: "blank",
      header: gt`Blank Files`,
      rows: (["doc", "html", "react"] as const).map((kind) => ({
        key: kind,
        kind,
        title: labels[kind],
        icon: artifactIcons[kind],
        subtitle: null,
        onPress: () => create(kind),
      })),
    },
    {
      key: "templates",
      header: gt`Templates`,
      rows: starters.map((starter) => ({
        key: starter.id,
        kind: starter.kind,
        title: starter.title,
        icon: starterIcons[starter.id],
        subtitle: starter.description,
        onPress: () => create(starter.kind, starter),
      })),
    },
  ];
  const tint = useMatterTint();
  const scale = useMatterGlyphScale();
  const pins = useBotPins();
  const today = new Date(useNowMinuteMs(focused)).setHours(0, 0, 0, 0);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const populated = !!list.value?.length;
  const term = query.trim().toLocaleLowerCase();
  const visible =
    list.value?.filter(
      (file) =>
        (filter === "all" || file.kind === filter) && file.title.toLocaleLowerCase().includes(term),
    ) ?? [];
  const sections = artifactLibrarySections(visible, owner.environmentId, pins, today);
  const headings = {
    pinned: gt`Pinned`,
    today: gt`Today`,
    yesterday: gt`Yesterday`,
    week: gt`Previous 7 Days`,
    earlier: gt`Earlier`,
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit owns the sheet's Done button and creation menu
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Done`, onPress: () => navigation.getParent()?.goBack() },
      ],
      headerSearchBarOptions: populated
        ? {
            placeholder: gt`Search Artifacts`,
            hideWhenScrolling: false,
            autoCapitalize: "none",
            onChangeText: (event) => setQuery(event.nativeEvent.text),
            onCancelButtonPress: () => setQuery(""),
          }
        : undefined,
      unstable_headerRightItems: (): NativeStackHeaderItem[] => {
        const items: NativeStackHeaderItem[] = [];
        if (populated) {
          items.push({
            type: "menu",
            label: gt`Filter Artifacts`,
            icon: {
              type: "sfSymbol",
              name:
                filter === "all"
                  ? "line.3.horizontal.decrease.circle"
                  : "line.3.horizontal.decrease.circle.fill",
            },
            tintColor: filter === "all" ? undefined : tint,
            menu: {
              items: (["all", "doc", "html", "react"] as const).map((kind) => ({
                type: "action",
                label: kind === "all" ? gt`All Types` : labels[kind],
                state: filter === kind ? "on" : "off",
                onPress: () => setFilter(kind),
              })),
            },
          });
        }
        if (canAdd) {
          items.push({
            type: "menu",
            label: gt`New Artifact`,
            icon: { type: "sfSymbol", name: "plus" },
            tintColor: tint,
            menu: {
              items: choices.map(({ header, rows }) => ({
                type: "submenu",
                inline: true,
                label: header,
                items: rows.map((row) => ({
                  type: "action" as const,
                  label: row.title,
                  ...(row.subtitle ? { description: labels[row.kind] } : {}),
                  icon: { type: "sfSymbol" as const, name: row.icon.name },
                  onPress: row.onPress,
                })),
              })),
            },
          });
        }
        return items;
      },
    });
  }, [navigation, gt, canAdd, tint, choices, labels, populated, filter]);

  const error = list.error;
  const unavailable =
    isArtifactsUnavailable(error) ||
    (isMatterBotsRequestError(error) && (error.status === 405 || error.status === 404));
  return (
    <MGroupedScreen keyboard>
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
      ) : !populated && canAdd ? (
        choices.map(({ key, header, rows }) => (
          <MSection key={key} header={header} iconInset captionInk={MatterColors.secondaryInk}>
            {rows.map((row) => (
              <MRow
                key={row.key}
                title={row.title}
                icon={row.icon}
                subtitle={row.subtitle}
                detailColor="secondaryInk"
                onPress={row.onPress}
              />
            ))}
          </MSection>
        ))
      ) : list.value.length === 0 ? (
        <MEmptyState
          page
          symbol="doc.on.doc"
          title={gt`No Artifacts Yet`}
          description={gt`Documents, HTML pages, and React apps saved by this bot appear here.`}
        />
      ) : visible.length === 0 ? (
        <MEmptyState
          symbol="magnifyingglass"
          title={gt`No Matching Artifacts`}
          description={gt`Try another title or file type.`}
        >
          {filter !== "all" ? (
            <MButton
              size="small"
              variant="tinted"
              title={gt`Show All Types`}
              onPress={() => setFilter("all")}
            />
          ) : null}
        </MEmptyState>
      ) : (
        <View style={{ paddingBottom: 52 }}>
          {sections.map(([section, rows]) => (
            <MSection
              key={section}
              header={
                sections.length > 1 || section === "pinned" ? headings[section] : entry?.bot.name
              }
              iconInset
              captionInk={MatterColors.secondaryInk}
            >
              {rows.map(({ key, pinned, item: { id, kind, title, version, updatedAt } }) => (
                <MRow
                  key={id}
                  title={title}
                  icon={artifactIcons[kind]}
                  subtitle={[
                    kind === "doc" ? gt`Document` : kind === "html" ? "HTML" : "React",
                    gt`Version ${{ version }}`,
                    new Date(updatedAt).toLocaleString([], {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  ].join(" · ")}
                  detailColor="secondaryInk"
                  accessory={
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={pinned ? gt`Unpin ${{ title }}` : gt`Pin ${{ title }}`}
                      hitSlop={12}
                      style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
                      onPress={() => {
                        selectionHaptic();
                        void setBotPinned(key, !pinned);
                      }}
                    >
                      <MSymbol
                        name={pinned ? "pin.fill" : "pin"}
                        size={20 * scale}
                        tintColor={pinned ? tint : MatterColors.secondaryInk}
                      />
                    </Pressable>
                  }
                  onPress={() => navigation.push("Artifact", { owner, kind, id })}
                />
              ))}
            </MSection>
          ))}
        </View>
      )}
    </MGroupedScreen>
  );
}
