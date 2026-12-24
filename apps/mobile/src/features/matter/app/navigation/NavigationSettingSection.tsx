import { useGT } from "gt-react-native";

import type { MatterSettingsStackParamList } from "../settings/MatterSettingsTab";
import { MCheckRow } from "../settings/kit/MSettingsRows";
import { MRow, MSection } from "../ui/MList";
import { useMatterNavigation } from "./matterRoutes";
import {
  labsNavigation,
  setLabsNavigation,
  setMatterNavigationMode,
  useMatterNavigationMode,
  type LabsNavigation,
} from "./matterNavigationStore";
import { HOME_NAVIGATION_SUPPORTED, useHomeNavigation } from "./homeNavigation";

function useLabsNavigationNames(): Readonly<Record<LabsNavigation, string>> {
  const gt = useGT();
  return {
    home: gt({
      context: "navigation style: one home page of chats, each chat opening over it",
    })`Home`,
    bar: gt({
      context: "navigation style: one floating glass bar that opens a menu",
    })`Glass Bar`,
    zen: gt`Zen Mode`,
  };
}

/**
 * Settings → Appearance → Navigation: the sidebar or the tab bar, applied at once. The styles still
 * being tried live in Labs; one in use is named on the row that leads there. The iPad keeps its
 * sidebar, so it has no tab bar to pick.
 */
export function NavigationSettingSection() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const mode = useMatterNavigationMode();
  const labs = labsNavigation(mode);
  const names = useLabsNavigationNames();
  // The closed Duo is too narrow for a sidebar, so choosing it changes nothing there until it opens.
  const closedDuo = useHomeNavigation() && labs === null;
  return (
    <MSection
      header={gt`Navigation`}
      footer={
        labs !== null
          ? null
          : mode.value === "tabs"
            ? gt`A bar along the bottom switches between Home, Chats and the other sections.`
            : closedDuo
              ? gt`Used when your Duo is open. Closed, one page lists your chats and bots.`
              : HOME_NAVIGATION_SUPPORTED
                ? gt`The menu button opens your chats and the other sections.`
                : gt`The sidebar holds your chats and the other sections.`
      }
    >
      <MCheckRow
        title={gt({ context: "navigation style: a side drawer" })`Sidebar`}
        checked={labs === null && mode.value === "sidebar"}
        onPress={() => setMatterNavigationMode("sidebar")}
      />
      {HOME_NAVIGATION_SUPPORTED ? (
        <MCheckRow
          title={gt({ context: "navigation style: a bar of tabs" })`Tab Bar`}
          checked={labs === null && mode.value === "tabs"}
          onPress={() => setMatterNavigationMode("tabs")}
        />
      ) : null}
      <MRow
        title={gt`Labs`}
        value={labs === null ? null : names[labs]}
        onPress={() => navigation.navigate("Labs")}
      />
    </MSection>
  );
}

/** Settings → Labs → Navigation Styles: the ones that aren't finished, in place of the usual one. */
export function LabsNavigationSection() {
  const gt = useGT();
  const mode = useMatterNavigationMode();
  const selected = labsNavigation(mode);
  const names = useLabsNavigationNames();
  const choices: { readonly value: LabsNavigation; readonly description: string }[] = [
    ...(HOME_NAVIGATION_SUPPORTED
      ? [
          {
            value: "home" as const,
            description: gt`One page lists your chats and bots, with no sidebar. A chat opens over it, and Back returns to it.`,
          },
        ]
      : []),
    {
      value: "bar",
      description: gt`One floating bar opens a menu of your chats, bots and the other sections, with search.`,
    },
    {
      value: "zen",
      description: gt`Home shows recent conversations, with no sidebar or tabs. You can leave from the chat menu.`,
    },
  ];
  return (
    <MSection
      header={gt`Navigation Styles`}
      footer={gt`These styles are still being tried and may leave out some sections. Choose Off to go back to the sidebar or tab bar.`}
    >
      <MCheckRow
        title={gt`Off`}
        checked={selected === null}
        onPress={() => setLabsNavigation(null)}
      />
      {choices.map((choice) => (
        <MCheckRow
          key={choice.value}
          title={names[choice.value]}
          subtitle={choice.description}
          checked={selected === choice.value}
          onPress={() => setLabsNavigation(choice.value)}
        />
      ))}
    </MSection>
  );
}
