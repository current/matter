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
      label: gt("Send Message"),
      description: gt("{returnKey} sends the message. {shiftReturn} inserts a new line.", {
        returnKey: "Return",
        shiftReturn: "Shift-Return",
      }),
    },
    {
      behavior: "newline",
      label: gt("Insert New Line"),
      description: gt("{returnKey} inserts a new line. {sendKeys} sends the message.", {
        returnKey: "Return",
        sendKeys: "Command-Return",
      }),
    },
  ];
  return (
    <MGroupedScreen>
      <MSection
        header={gt("Return key")}
        footer={gt("Applies to the composer when a hardware keyboard is connected.")}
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
