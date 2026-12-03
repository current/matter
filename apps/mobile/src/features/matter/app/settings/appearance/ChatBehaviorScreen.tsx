import { useGT } from "gt-react-native";

import {
  DEFAULT_FOLLOW_UP_BEHAVIOR,
  type FollowUpBehavior,
} from "../../../../../lib/followUpBehavior";
import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow } from "../kit/MSettingsRows";
import { useDevicePreferences } from "./useDevicePreferences";

export function ChatBehaviorScreen() {
  const gt = useGT();
  const { preferences, ready, save } = useDevicePreferences();
  const selected =
    preferences === null ? null : (preferences.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR);
  const options: {
    readonly behavior: FollowUpBehavior;
    readonly label: string;
    readonly description: string;
  }[] = [
    {
      behavior: "queue",
      label: gt("Queue", { $context: "verb, follow-up behavior" }),
      description: gt("Your message waits and runs after the current turn finishes."),
    },
    {
      behavior: "steer",
      label: gt("Steer", { $context: "verb, follow-up behavior" }),
      description: gt("Your message reaches the agent right away, changing what it is working on."),
    },
  ];
  return (
    <MGroupedScreen>
      <MSection
        header={gt("While the agent is running")}
        footer={gt(
          "Long-press the send button to use the other option for a single message. With a hardware keyboard, hold {key} while sending.",
          { key: "Command" },
        )}
      >
        {options.map((option) => (
          <MCheckRow
            key={option.behavior}
            title={option.label}
            subtitle={option.description}
            checked={selected === option.behavior}
            disabled={!ready}
            onPress={() => save({ followUpBehavior: option.behavior })}
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}
