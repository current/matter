import { useGT } from "gt-react-native";

import {
  DEFAULT_FOLLOW_UP_BEHAVIOR,
  type FollowUpBehavior,
} from "../../../../../lib/followUpBehavior";
import { setHideWork, useHideWorkSetting } from "../../chat/hideWorkStore";
import { setSendToTop, useSendToTopSetting } from "../../chat/sendToTopStore";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow } from "../kit/MSettingsRows";
import { useDevicePreferences } from "./useDevicePreferences";

/** This device's "New messages scroll to top", as the desktop's Settings → Chat has it. */
function SendToTopSection() {
  const gt = useGT();
  const { loaded, value } = useSendToTopSetting();
  return (
    <MSection
      footer={gt`A message you send moves to the top of the chat and the reply appears below it, without the chat scrolling as it grows.`}
    >
      <MSwitchRow
        title={gt`New Messages Scroll to Top`}
        value={value}
        disabled={!loaded}
        onValueChange={setSendToTop}
      />
    </MSection>
  );
}

/** Replies stand alone: a tap on one unfolds its steps, and a running turn shows only its status. */
function HideWorkSection() {
  const gt = useGT();
  const { loaded, value } = useHideWorkSetting();
  return (
    <MSection
      footer={gt`Replies hide how long the agent worked. Tap a reply to see its steps. While the agent works, only its status shows.`}
    >
      <MSwitchRow
        title={gt`Hide Work Details`}
        value={value}
        disabled={!loaded}
        onValueChange={setHideWork}
      />
    </MSection>
  );
}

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
      label: gt({ context: "verb, follow-up behavior" })`Queue`,
      description: gt`Your message waits and runs after the current turn finishes.`,
    },
    {
      behavior: "steer",
      label: gt({ context: "verb, follow-up behavior" })`Steer`,
      description: gt`Your message reaches the agent right away, changing what it is working on.`,
    },
  ];
  return (
    <MGroupedScreen>
      <MSection
        header={gt`While the Agent Is Running`}
        footer={gt`Long-press the send button to use the other option for a single message. With a hardware keyboard, hold ${{ key: "Command" }} while sending.`}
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
      <SendToTopSection />
      <HideWorkSection />
    </MGroupedScreen>
  );
}
