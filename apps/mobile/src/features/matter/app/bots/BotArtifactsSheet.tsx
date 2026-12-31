import type { StaticScreenProps } from "@react-navigation/native";
import { artifactScreenOptions } from "./ArtifactHeader";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type {
  MatterBotArtifact,
  MatterBotArtifactCreateRequest,
} from "@t3tools/contracts/matterBotArtifacts";
import { matterArtifactStarters } from "@t3tools/shared/matterArtifactStarters";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { Pressable, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useNowMinuteMs } from "../../../../lib/clock";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import { ShellBarItemsContext } from "../../../../native/header-shell-items";
import { botArtifacts, isArtifactsUnavailable } from "../api/matterBotArtifacts";
import { type ArtifactOwner, trashArtifact } from "../api/artifactClient";
import { chatArtifacts } from "../api/chatArtifacts";
import { isMatterBotsRequestError } from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { pageOptions } from "../navigation/matterScreenOptions";
import { TabletopMenu } from "../navigation/TabletopDeck";
import { selectionHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { matterSymbol } from "../ui/matterGlyphs";
import { MSymbol } from "../ui/MSymbol";
import { MatterColors, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import { artifactIcons } from "./artifactIcons";
import { artifactLibrarySections } from "./artifactLibrary";
import { BotArtifactLink } from "./BotArtifactLink";
import { BotArtifactEditor } from "./BotArtifactEditor";
import { BotArtifactTrash, useArtifactPage } from "./BotArtifactTrash";
import { describeArtifactError } from "./botErrors";
import { setBotPinned, useBotPins } from "./botPins";

type Kind = MatterBotArtifact["kind"];
const starterIcons = {
  brief: { name: "briefcase" },
  bugs: { name: "ladybug" },
  review: { name: "list.clipboard" },
  release: { glyph: "tasks" },
  lookup: { glyph: "search" },
} as const;

export type ArtifactStackParams = {
  ArtifactLibrary: ArtifactOwner;
  ArtifactTrash: ArtifactOwner;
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
export function BotArtifactsRoute() {
  const route = useMatterRoute<MatterRootParamList, "BotArtifacts">();
  return <BotArtifactsSheet route={route} />;
}

export function BotArtifactsSheet({
  route: { params },
}: StaticScreenProps<MatterRootParamList["BotArtifacts"]>) {
  const gt = useGT();
  return (
    <ShellBarItemsContext value={null}>
      <Stack.Navigator
        screenOptions={artifactScreenOptions}
        key={JSON.stringify([params.environmentId, params.botId, params.threadId])}
      >
        <Stack.Screen
          name="ArtifactLibrary"
          initialParams={
            params.botId === undefined
              ? { environmentId: params.environmentId, threadId: params.threadId }
              : {
                  environmentId: params.environmentId,
                  botId: params.botId,
                  ...(params.threadId === undefined ? {} : { threadId: params.threadId }),
                }
          }
          component={ArtifactLibrary}
          options={pageOptions(gt`Artifacts`)}
        />
        <Stack.Screen
          name="ArtifactTrash"
          component={BotArtifactTrash}
          options={pageOptions(gt`Trash`)}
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
  const { entry, focused, allowed, canManage, list, busyId, change } = useArtifactPage(
    owner,
    async (target) =>
      target.botId === undefined
        ? { artifacts: await chatArtifacts(target).list(), canTrash: true }
        : botArtifacts.readLibrary(target),
  );
  const canAdd = owner.botId !== undefined && canManage && list.value !== null;
  const canTrash = canManage && list.value?.canTrash === true;
  const openTrash = useStableCallback(() => {
    if (canTrash && busyId === null && navigation.isFocused())
      navigation.push("ArtifactTrash", owner);
  });
  const create = useStableCallback(
    (kind: Kind, starter?: ReturnType<typeof matterArtifactStarters>[number]) => {
      if (!canAdd || busyId !== null || !navigation.isFocused()) return;
      navigation.push("Artifact", {
        owner,
        kind,
        ...(starter?.id === "bugs" ? { openTable: true } : {}),
        ...(starter ? { starter: { title: starter.title, content: starter.content } } : {}),
      });
    },
  );
  const labels = {
    doc: gt`Document`,
    ui: gt`Interactive UI`,
    html: gt`HTML Page`,
    react: gt`React App`,
  };
  const starters = matterArtifactStarters(useMessages());
  const choices = [
    {
      key: "blank",
      header: gt`Blank Files`,
      rows: (["doc", "ui", "html", "react"] as const).map((kind) => ({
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
  const populated = !!list.value?.artifacts.length;
  if (list.value?.artifacts.length === 0 && query) setQuery("");
  const term = query.trim().toLocaleLowerCase();
  const visible =
    list.value?.artifacts.filter(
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
              items: (["all", "doc", "ui", "html", "react"] as const).map((kind) => ({
                type: "action",
                label: kind === "all" ? gt`All Types` : labels[kind],
                state: filter === kind ? "on" : "off",
                onPress: () => setFilter(kind),
              })),
            },
          });
        }
        if (canTrash) {
          items.push({
            type: "button",
            label: gt`Trash`,
            icon: { type: "sfSymbol", name: "trash" },
            onPress: openTrash,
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
                  icon: {
                    type: "sfSymbol" as const,
                    name: "glyph" in row.icon ? matterSymbol(row.icon.glyph) : row.icon.name,
                  },
                  onPress: row.onPress,
                })),
              })),
            },
          });
        }
        return items;
      },
    });
  }, [navigation, gt, canAdd, canTrash, openTrash, tint, choices, labels, populated, filter]);

  const error = list.error;
  const unavailable =
    isArtifactsUnavailable(error) ||
    (isMatterBotsRequestError(error) && (error.status === 405 || error.status === 404));
  return (
    <MGroupedScreen keyboard>
      {!allowed ? (
        <MEmptyState
          page
          symbol="doc.on.doc"
          title={gt`Artifacts Unavailable`}
          description={gt`Check your connection and try again.`}
        />
      ) : error !== null ? (
        <MEmptyState
          symbol={unavailable ? "doc.on.doc" : "exclamationmark.triangle"}
          title={unavailable ? gt`Artifacts Unavailable` : gt`Couldn’t Load Artifacts`}
          description={
            unavailable && owner.botId === undefined
              ? gt`Check your connection and try again.`
              : unavailable
                ? gt`Update Matter on the bot’s machine to use artifacts.`
                : describeArtifactError(error, gt)
          }
        >
          <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={list.reload} />
        </MEmptyState>
      ) : list.value === null ? (
        <MSkeletonSection rows={4} />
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
      ) : !populated ? (
        <MEmptyState
          page
          symbol="doc.on.doc"
          title={gt`No Artifacts Yet`}
          description={
            owner.botId === undefined
              ? gt`Artifacts saved in this chat appear here.`
              : gt`Documents, HTML pages, and React apps saved by this bot appear here.`
          }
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
              {rows.map(({ key, pinned, item }) => {
                const { id, kind, title, version, updatedAt } = item;
                const togglePin = () => {
                  selectionHaptic();
                  setBotPinned(key, !pinned);
                };
                return (
                  <MRow
                    key={id}
                    title={title}
                    icon={artifactIcons[kind]}
                    subtitle={[
                      kind === "doc"
                        ? gt`Document`
                        : kind === "html"
                          ? "HTML"
                          : kind === "ui"
                            ? gt`Interactive UI`
                            : "React",
                      gt`Version ${{ version }}`,
                      ...("botReadOnly" in item && item.botReadOnly ? [gt`Read-only for bot`] : []),
                      new Date(updatedAt).toLocaleString([], {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }),
                    ].join(" · ")}
                    detailColor="secondaryInk"
                    disabled={busyId !== null}
                    accessory={
                      busyId === id ? (
                        "spinner"
                      ) : canTrash ? (
                        <TabletopMenu
                          icon="ellipsis.circle"
                          label={gt`Actions for ${{ name: title }}`}
                          title={title}
                          items={[
                            {
                              id: "pin",
                              title: pinned ? gt`Unpin` : gt`Pin`,
                              icon: pinned ? "pin.slash" : "pin",
                              onPress: togglePin,
                            },
                            {
                              id: "trash",
                              title: gt`Move to Trash`,
                              icon: "trash",
                              destructive: true,
                              disabled: busyId !== null,
                              onPress: () =>
                                Dialog.confirm({
                                  title: gt`Move “${{ title }}” to Trash?`,
                                  message: gt`You can restore all versions. Shared links will stop working permanently.`,
                                  confirmText: gt`Move to Trash`,
                                  destructive: true,
                                  onConfirm: () =>
                                    void change(id, gt`Couldn’t Move to Trash`, () =>
                                      trashArtifact(owner, item),
                                    ),
                                }),
                            },
                          ]}
                        />
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            pinned ? gt`Unpin ${{ title }}` : gt`Pin ${{ title }}`
                          }
                          hitSlop={12}
                          style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
                          onPress={togglePin}
                        >
                          <MSymbol
                            name={pinned ? "pin.fill" : "pin"}
                            size={20 * scale}
                            tintColor={pinned ? tint : MatterColors.secondaryInk}
                          />
                        </Pressable>
                      )
                    }
                    onPress={() => navigation.push("Artifact", { owner, kind, id })}
                  />
                );
              })}
            </MSection>
          ))}
        </View>
      )}
    </MGroupedScreen>
  );
}
