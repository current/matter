import { useGT } from "gt-react-native";

import {
  DEFAULT_COMPOSER_ENTER_BEHAVIOR,
  type ComposerEnterBehavior,
} from "../../../../../lib/composerEnterBehavior";
import {
  DEFAULT_FOLLOW_UP_BEHAVIOR,
  type FollowUpBehavior,
} from "../../../../../lib/followUpBehavior";
import { setHideWork, useHideWorkSetting } from "../../chat/hideWorkStore";
import { setSendToTop, useSendToTopSetting } from "../../chat/sendToTopStore";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MMenuRow, type MChoice } from "../kit/MSettingsRows";
import { SettingsDestinations } from "../SettingsDestinations";
import { useDevicePreferences } from "./useDevicePreferences";

/** How messages, follow-ups and replies behave, in the Mac's groups. */
export function ChatBehaviorScreen() {
  return (
    <MGroupedScreen>
      <SettingsDestinations pages={["Threads"]} />
      <ComposerSection />
      <FollowUpsSection />
      <ActivitySection />
    </MGroupedScreen>
  );
}

function ComposerSection() {
  const gt = useGT();
  const { preferences, ready, save } = useDevicePreferences();
  const sendToTop = useSendToTopSetting();
  // The key as Apple prints it, so it isn't translated.
  const returnKey = "Return";
  const choices: MChoice<ComposerEnterBehavior>[] = [
    {
      value: "send",
      label: returnKey,
    },
    {
      value: "newline",
      label: gt`Command-${{ returnKey }}`,
    },
  ];
  return (
    <>
      <MSection
        header={gt`Composer`}
        footer={gt`Choose when Return sends a prompt or inserts a new line on a hardware keyboard.`}
      >
        <MMenuRow
          title={gt`Send Shortcut`}
          choices={choices}
          selected={
            preferences === null
              ? undefined
              : (preferences.composerEnterBehavior ?? DEFAULT_COMPOSER_ENTER_BEHAVIOR)
          }
          placeholder=""
          disabled={!ready}
          onSelect={(behavior) => save({ composerEnterBehavior: behavior })}
        />
      </MSection>
      <MSection
        footer={gt`A message you send moves near the top of the chat and the reply appears below it. When off, the chat only follows if you are at the end.`}
      >
        <MSwitchRow
          title={gt`Scroll to New Messages`}
          value={sendToTop.value}
          disabled={!sendToTop.loaded}
          onValueChange={setSendToTop}
        />
      </MSection>
    </>
  );
}

function FollowUpsSection() {
  const gt = useGT();
  const { preferences, ready, save } = useDevicePreferences();
  const choices: MChoice<FollowUpBehavior>[] = [
    {
      value: "queue",
      label: gt({ context: "verb, follow-up behavior" })`Queue`,
      description: gt`Your message waits and runs after the current turn finishes.`,
    },
    {
      value: "steer",
      label: gt({ context: "verb, follow-up behavior" })`Steer`,
      description: gt`Your message reaches the agent right away, changing what it is working on.`,
    },
  ];
  return (
    <MSection
      header={gt`Follow-ups`}
      footer={gt`Queue follow-ups while the agent runs or steer the current run. Long-press the send button to do the opposite for one message, or hold ${{ key: "Command" }} on a hardware keyboard.`}
    >
      <MMenuRow
        title={gt`Follow-up Behavior`}
        choices={choices}
        selected={
          preferences === null
            ? undefined
            : (preferences.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR)
        }
        placeholder=""
        disabled={!ready}
        onSelect={(behavior) => save({ followUpBehavior: behavior })}
      />
    </MSection>
  );
}

/** Replies stand alone: a tap on one unfolds its steps, and a running turn shows only its status. */
function ActivitySection() {
  const gt = useGT();
  const { loaded, value } = useHideWorkSetting();
  return (
    <MSection
      header={gt`Activity`}
      footer={gt`Replies show only the answer. Tap a reply to see its steps. While the agent works, tap its status to follow along.`}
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
