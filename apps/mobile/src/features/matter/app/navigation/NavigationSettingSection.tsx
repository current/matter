import { useGT } from "gt-react-native";
import { Platform, useWindowDimensions } from "react-native";

import { MCheckRow, MSegmentedRow, type MChoice } from "../settings/kit/MSettingsRows";
import { MSection, MSwitchRow } from "../ui/MList";
import {
  setMatterNavigationMode,
  setZenMode,
  useMatterNavigationMode,
  type MatterNavigationMode,
} from "./matterNavigationStore";

/**
 * Settings → Appearance → Navigation: the drawer or the tab bar, applied at once. The iPad
 * always shows the sidebar, so it has no choice to make.
 */
export function NavigationSettingSection() {
  const gt = useGT();
  const { loaded, value, zen } = useMatterNavigationMode();
  // A segmented control can't grow with accessibility sizes, so it becomes a checklist there.
  const large = useWindowDimensions().fontScale >= 1.6;
  const supportsTabs = !(Platform.OS === "ios" && Platform.isPad);
  const choices: MChoice<MatterNavigationMode>[] = [
    { value: "sidebar", label: gt({ context: "navigation style: a side drawer" })`Sidebar` },
    { value: "tabs", label: gt({ context: "navigation style: a bar of tabs" })`Tab Bar` },
  ];
  const footer =
    value === "tabs"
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
      {supportsTabs && !zen ? (
        <MSection footer={footer}>
          {large ? (
            choices.map((choice) => (
              <MCheckRow
                key={choice.value}
                title={choice.label}
                checked={value === choice.value}
                disabled={!loaded}
                onPress={() => setMatterNavigationMode(choice.value)}
              />
            ))
          ) : (
            <MSegmentedRow
              choices={choices}
              selected={value}
              disabled={!loaded}
              onSelect={setMatterNavigationMode}
            />
          )}
        </MSection>
      ) : null}
    </>
  );
}
