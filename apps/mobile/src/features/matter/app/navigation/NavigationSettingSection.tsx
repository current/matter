import { useGT } from "gt-react-native";
import { Platform, useWindowDimensions } from "react-native";

import { MCheckRow, MSegmentedRow, type MChoice } from "../settings/kit/MSettingsRows";
import { MSection, MSwitchRow } from "../ui/MList";
import {
  setBotMode,
  setMatterNavigationMode,
  setZenMode,
  useMatterNavigationMode,
  type MatterNavigationMode,
} from "./matterNavigationStore";

type NavigationChoice = MatterNavigationMode | "bar";

/**
 * Settings → Appearance → Navigation: the drawer, the tab bar or the Glass Bar, applied at once.
 * The iPad has no tab bar, so it chooses between the sidebar and the Glass Bar.
 */
export function NavigationSettingSection() {
  const gt = useGT();
  const { loaded, value, zen, bot } = useMatterNavigationMode();
  // A segmented control can't grow with accessibility sizes, so it becomes a checklist there.
  const large = useWindowDimensions().fontScale >= 1.6;
  const supportsTabs = !(Platform.OS === "ios" && Platform.isPad);
  const choices: MChoice<NavigationChoice>[] = [
    { value: "sidebar", label: gt({ context: "navigation style: a side drawer" })`Sidebar` },
    ...(supportsTabs
      ? [
          {
            value: "tabs" as const,
            label: gt({ context: "navigation style: a bar of tabs" })`Tab Bar`,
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
