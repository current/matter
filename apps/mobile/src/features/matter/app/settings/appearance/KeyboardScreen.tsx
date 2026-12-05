import { useGT } from "gt-react-native";

import {
  DEFAULT_COMPOSER_ENTER_BEHAVIOR,
  type ComposerEnterBehavior,
} from "../../../../../lib/composerEnterBehavior";
import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow } from "../kit/MSettingsRows";
import { useDevicePreferences } from "./useDevicePreferences";

export function KeyboardScreen() {
  const gt = useGT();
  const { preferences, ready, save } = useDevicePreferences();
  const selected =
    preferences === null
      ? null
      : (preferences.composerEnterBehavior ?? DEFAULT_COMPOSER_ENTER_BEHAVIOR);
  const options: {
    readonly behavior: ComposerEnterBehavior;
    readonly label: string;
    readonly description: string;
  }[] = [
    {
      behavior: "send",
      label: gt`Send Message`,
      description: gt`${{ returnKey: "Return" }} sends the message. ${{ shiftReturn: "Shift-Return" }} inserts a new line.`,
    },
    {
      behavior: "newline",
      label: gt`Insert New Line`,
      description: gt`${{ returnKey: "Return" }} inserts a new line. ${{ sendKeys: "Command-Return" }} sends the message.`,
    },
  ];
  return (
    <MGroupedScreen>
      <MSection
        header={gt`Return Key`}
        footer={gt`Applies to the composer when a hardware keyboard is connected.`}
      >
        {options.map((option) => (
          <MCheckRow
            key={option.behavior}
            title={option.label}
            subtitle={option.description}
            checked={selected === option.behavior}
            disabled={!ready}
            onPress={() => save({ composerEnterBehavior: option.behavior })}
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}
