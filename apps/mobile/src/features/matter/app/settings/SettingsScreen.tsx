import { useAuth, useUser } from "@clerk/expo";
import * as Application from "expo-application";
import Constants from "expo-constants";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import type { ColorValue } from "react-native";

import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { useSettingsEnvironmentFilter } from "../../../settings/settings-environment-filter";
import { filterSettingsSections, type SettingsSearchRow } from "../../../settings/settings-search";
import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import { useMatterNavigation, type SettingsStackParamList } from "../navigation/matterRoutes";
import { useLargeTitle } from "../navigation/matterScreenOptions";
import { useShellChrome } from "../navigation/shellChrome";
import { useMatterNavigationMode } from "../navigation/matterNavigationStore";
import { BarSettingsHero } from "../barnav/BarSettingsHero";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";
import { supportsLocalRunActivity } from "../widgets/widgetNative";
import {
  MATTER_APPEARANCE_TERMS,
  MATTER_CHAT_TERMS,
  MATTER_LABS_TERMS,
} from "./matterSettingsTerms";

type PageRoute = {
  [Name in keyof SettingsStackParamList]: SettingsStackParamList[Name] extends undefined
    ? Name
    : never;
}[keyof SettingsStackParamList];

/** A product name, so it isn't translated. */
const MATTER_CONNECT = "Matter Connect";

interface SettingsEntry {
  /** The classic page's id, so search also finds a page by the settings it holds. */
  readonly id: string;
  /** Words for what the page holds here and the classic one doesn't. */
  readonly terms?: SettingsSearchRow["terms"];
  readonly label: string;
  readonly route: PageRoute;
  readonly icon: SFSymbol;
  readonly tile: ColorValue;
  readonly value?: string | null;
  /** Machine settings: nothing to show until one is connected. */
  readonly needsMachine?: boolean;
}

/** Settings, grouped as the system's own app is, with a search field for every page. */
const BAR_HERO_ROWS = new Set(["SettingsEnvironments", "SettingsUsage"]);

export function SettingsScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const large = useLargeTitle();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const { availableTargets } = useSettingsEnvironmentFilter();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const { setSearching: setShellSearching } = useShellChrome();
  const search = (next: boolean) => {
    setSearching(next);
    setShellSearching(next);
  };
  const connected = connectedEnvironments.filter(
    (machine) => machine.connectionState === "connected",
  ).length;
  const version = Constants.expoConfig?.version ?? "0.0.0";
  const build = Application.nativeBuildVersion;
  const cloud = hasCloudPublicConfig();
  const noMachine = availableTargets.length === 0;
  // Under the Glass Bar, Machines and Usage lead the page as cards, so their rows step aside.
  const bar = useMatterNavigationMode().bot;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is the native bar's, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      // iOS 26 keeps a stacked field's large title on screen while it searches, blurred under the
      // raised field, whatever `hideNavigationBar` says; the title steps aside instead.
      title: searching ? "" : gt`Settings`,
      headerSearchBarOptions: {
        placeholder: gt`Search`,
        // Under the title, not iOS 26's bottom placement, which would float over the nav. A page
        // wider than its column takes it on the bar's trailing edge, as iPad's do, rather than
        // stretch a field past the column.
        placement: large ? "stacked" : "integrated",
        allowToolbarIntegration: false,
        hideWhenScrolling: true,
        onFocus: () => search(true),
        onBlur: () => search(false),
        onChangeText: (event) => setQuery(event.nativeEvent.text),
        onCancelButtonPress: () => {
          setQuery("");
          search(false);
        },
      },
    });
  }, [navigation, gt, searching, search, large]);

  const sections: { readonly title?: string; readonly rows: readonly SettingsEntry[] }[] = [
    {
      rows: [
        {
          id: "SettingsEnvironments",
          label: gt`Machines`,
          route: "Machines",
          icon: "desktopcomputer",
          tile: MatterColors.blue,
          value:
            connectedEnvironments.length === 0
              ? null
              : gt`${{ connected }} of ${{ total: connectedEnvironments.length }}`,
        },
        ...(cloud || supportsLocalRunActivity
          ? [
              {
                id: "SettingsNotifications",
                label: gt`Notifications`,
                route: "Notifications" as const,
                icon: "bell.badge.fill" as const,
                tile: MatterColors.red,
              },
            ]
          : []),
      ],
    },
    {
      rows: [
        {
          id: "SettingsOrganization",
          label: gt`General`,
          route: "General",
          icon: "gearshape.fill",
          tile: MatterColors.gray,
        },
        {
          id: "MatterAppearance",
          terms: MATTER_APPEARANCE_TERMS,
          label: gt`Appearance`,
          route: "Appearance",
          icon: "paintbrush.fill",
          tile: MatterColors.blue,
        },
        {
          id: "SettingsFollowUp",
          terms: MATTER_CHAT_TERMS,
          label: gt`Chat`,
          route: "ChatBehavior",
          icon: "bubble.left.and.bubble.right.fill",
          tile: MatterColors.green,
        },
        {
          id: "SettingsVoice",
          label: gt`Voice`,
          route: "Voice",
          icon: "waveform",
          tile: MatterColors.red,
        },
        {
          id: "SettingsKeyboard",
          label: gt`Keyboard`,
          route: "Keyboard",
          icon: "keyboard.fill",
          tile: MatterColors.gray,
        },
      ],
    },
    {
      title: gt`Agents`,
      rows: [
        {
          id: "SettingsProviderAccounts",
          label: gt`Providers`,
          route: "Providers",
          icon: "person.2.fill",
          tile: MatterColors.indigo,
          needsMachine: true,
        },
        {
          id: "SettingsThreads",
          label: gt`Chat Defaults`,
          route: "Threads",
          icon: "text.bubble.fill",
          tile: MatterColors.orange,
          needsMachine: true,
        },
        {
          id: "SettingsScheduledTasks",
          label: gt`Scheduled Tasks`,
          route: "ScheduledTasks",
          icon: "calendar.badge.clock",
          tile: MatterColors.red,
          needsMachine: true,
        },
      ],
    },
    {
      title: gt`Code`,
      rows: [
        {
          id: "SettingsProjectOverview",
          label: gt`Projects`,
          route: "Projects",
          icon: "folder.fill",
          tile: MatterColors.blue,
          needsMachine: true,
        },
        {
          id: "SettingsEnvironmentSourceControl",
          label: gt`Source Control`,
          route: "SourceControl",
          icon: "arrow.triangle.branch",
          tile: MatterColors.gray,
          needsMachine: true,
        },
        {
          id: "SettingsWorktrees",
          label: gt`Worktrees`,
          route: "Worktrees",
          icon: "square.stack.3d.up.fill",
          tile: MatterColors.green,
          needsMachine: true,
        },
        {
          id: "SettingsPullRequests",
          label: gt`Pull Requests`,
          route: "PullRequests",
          icon: PullRequestGlyph.pullRequest,
          tile: MatterColors.indigo,
        },
        {
          id: "SettingsUsage",
          label: gt`Usage`,
          route: "Usage",
          icon: "gauge.with.dots.needle.33percent",
          tile: MatterColors.green,
        },
      ],
    },
    {
      rows: [
        {
          id: "SettingsEnvironmentMaintenance",
          label: gt`Maintenance`,
          route: "Maintenance",
          icon: "wrench.and.screwdriver.fill",
          tile: MatterColors.gray,
          needsMachine: true,
        },
        {
          id: "MatterLabs",
          terms: MATTER_LABS_TERMS,
          label: gt`Labs`,
          route: "Labs",
          icon: "flask.fill",
          tile: MatterColors.indigo,
        },
        {
          id: "SettingsAbout",
          label: gt`About`,
          route: "About",
          icon: "info.circle.fill",
          tile: MatterColors.gray,
          value: build ? `${version} (${build})` : version,
        },
      ],
    },
  ];

  // Every page here takes no params, which the route-by-route overloads can't see through a union.
  const open = navigation.navigate as (route: PageRoute) => void;
  const trimmed = query.trim();
  const shown = trimmed ? filterSettingsSections(sections, trimmed, m) : sections;
  const row = (entry: SettingsEntry) => (
    <MRow
      key={entry.id}
      icon={{ name: entry.icon, tile: entry.tile }}
      title={entry.label}
      value={entry.value}
      disabled={entry.needsMachine === true && noMachine}
      onPress={() => open(entry.route)}
    />
  );

  // As System Settings: the field rises over the page, so until a query names something the page
  // stays empty rather than leaving rows readable behind the raised field.
  if (searching && !trimmed)
    return (
      <MGroupedScreen key="search" keyboard>
        {null}
      </MGroupedScreen>
    );

  if (trimmed) {
    return (
      <MGroupedScreen key="search" keyboard>
        {shown.length === 0 ? (
          <MEmptyState
            symbol="magnifyingglass"
            title={gt`No Results for “${{ query: trimmed }}”`}
            description={gt`Check the spelling or try a new search.`}
          />
        ) : (
          <MSection iconInset>{shown.flatMap((section) => section.rows.map(row))}</MSection>
        )}
      </MGroupedScreen>
    );
  }

  // Its own scroll view, so leaving a search returns to the top with the large title. It never
  // shows with the keyboard up, and React Native's keyboard insets would put back a stale offset on
  // the keyboard frame change a fold or turn sends, leaving the list under the bar.
  return (
    <MGroupedScreen key="list">
      {cloud ? (
        <MSection>
          <AccountRow onPress={() => navigation.navigate("MatterConnect")} />
        </MSection>
      ) : null}
      {bar ? (
        <BarSettingsHero onMachines={() => open("Machines")} onUsage={() => open("Usage")} />
      ) : null}
      {(bar
        ? shown
            .map((section) => ({
              ...section,
              rows: section.rows.filter((entry) => !BAR_HERO_ROWS.has(entry.id)),
            }))
            .filter((section) => section.rows.length > 0)
        : shown
      ).map((section, index) => (
        <MSection
          key={section.title ?? index}
          header={section.title}
          iconInset
          footer={
            noMachine && section.rows.some((entry) => entry.id === "SettingsProviderAccounts")
              ? gt`Connect a machine to change its agent and code settings.`
              : undefined
          }
        >
          {section.rows.map(row)}
        </MSection>
      ))}
    </MGroupedScreen>
  );
}

function AccountRow(props: { readonly onPress: () => void }) {
  const gt = useGT();
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress ?? null;
  return (
    <MRow
      icon={{ name: "person.crop.circle.fill", tile: MatterColors.blue }}
      title={
        isSignedIn
          ? (user?.fullName ?? email ?? MATTER_CONNECT)
          : gt`Sign in to ${{ product: MATTER_CONNECT }}`
      }
      subtitle={
        isSignedIn
          ? gt`${{ product: MATTER_CONNECT }}, registered servers`
          : gt`Reach your machines from anywhere.`
      }
      onPress={props.onPress}
    />
  );
}
