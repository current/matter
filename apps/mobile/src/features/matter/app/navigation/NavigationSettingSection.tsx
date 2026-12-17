import { useGT } from "gt-react-native";
import { useWindowDimensions } from "react-native";

import { MCheckRow, MSegmentedRow, type MChoice } from "../settings/kit/MSettingsRows";
import { MSection, MSwitchRow } from "../ui/MList";
import {
  setBotMode,
  setMatterNavigationMode,
  setZenMode,
  useMatterNavigationMode,
  type MatterNavigationMode,
} from "./matterNavigationStore";
import { HOME_NAVIGATION_SUPPORTED } from "./homeNavigation";

type NavigationChoice = MatterNavigationMode | "bar";

/**
 * Settings → Appearance → Navigation: the drawer, the tab bar, a home page or the Glass Bar,
 * applied at once. The iPad keeps its sidebar, so it chooses between the sidebar and the Glass Bar.
 */
export function NavigationSettingSection() {
  const gt = useGT();
  const { loaded, value, zen, bot } = useMatterNavigationMode();
  // A segmented control can't grow with accessibility sizes, so it becomes a checklist there.
  const large = useWindowDimensions().fontScale >= 1.6;
  const supportsTabs = HOME_NAVIGATION_SUPPORTED;
  const choices: MChoice<NavigationChoice>[] = [
    { value: "sidebar", label: gt({ context: "navigation style: a side drawer" })`Sidebar` },
    ...(supportsTabs
      ? [
          {
            value: "tabs" as const,
            label: gt({ context: "navigation style: a bar of tabs" })`Tab Bar`,
          },
          {
            value: "home" as const,
            label: gt({
              context: "navigation style: one home page of chats, each chat opening over it",
            })`Home`,
          },
        ]
      : []),
    {
      value: "bar",
      label: gt({
        context: "navigation style: one floating glass bar that opens a menu",
      })`Glass Bar`,
    },
  ];
  const selected: NavigationChoice = bot ? "bar" : value;
  const select = (choice: NavigationChoice) =>
    choice === "bar" ? setBotMode(true) : setMatterNavigationMode(choice);
  const footer =
    selected === "bar"
      ? gt`One floating bar opens a menu of your chats, bots and the other sections, with search.`
      : selected === "tabs"
        ? gt`A bar along the bottom switches between Home, Chats and the other sections.`
        : selected === "home"
          ? gt`One page lists your chats and bots, with no sidebar. A chat opens over it, and Back returns to it.`
          : gt`The menu button opens your chats and the other sections.`;
  return (
    <>
      <MSection
        header={gt`Navigation`}
        footer={gt`Zen Mode opens Home to recent conversations and hides the sidebar and tabs while you chat. You can leave from the chat menu.`}
      >
        <MSwitchRow
          title={gt`Zen Mode`}
          value={zen}
          disabled={!loaded}
          onValueChange={setZenMode}
        />
      </MSection>
      {zen ? null : (
        <MSection footer={footer}>
          {large ? (
            choices.map((choice) => (
              <MCheckRow
                key={choice.value}
                title={choice.label}
                checked={selected === choice.value}
                disabled={!loaded}
                onPress={() => select(choice.value)}
              />
            ))
          ) : (
            <MSegmentedRow
              choices={choices}
              selected={selected}
              disabled={!loaded}
              onSelect={select}
            />
          )}
        </MSection>
      )}
    </>
  );
}
