import {
  changeThreadSwipe,
  DEFAULT_THREAD_SWIPES,
  THREAD_SWIPE_ACTIONS,
} from "@t3tools/client-runtime/state/thread-list";
import type { SidebarProjectGroupingMode } from "@t3tools/contracts/settings";
import { useGT } from "gt-react-native";

import { isDuoDevice } from "../../../../../lib/device-type";
import { useDeviceType } from "../../../../../native/native-layout-metrics";
import {
  mobileProjectGroupingModePatch,
  resolveMobileProjectGroupingSettings,
} from "../../../../../state/project-grouping";
import { NavigationSettingSection } from "../../navigation/NavigationSettingSection";
import {
  setSidebarButtonStyle,
  useSidebarButtonStyle,
} from "../../navigation/sidebarButtonStyleStore";
import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow, MMenuRow } from "../kit/MSettingsRows";
import { useDevicePreferences } from "./useDevicePreferences";

/** How this device gets around, and how its list of chats behaves. */
export function SidebarScreen() {
  const duo = isDuoDevice(useDeviceType());
  return (
    <MGroupedScreen>
      <NavigationSettingSection />
      {duo ? <SidebarButtonSection /> : null}
      <SwipeSettings />
      <ProjectGroupingSection />
    </MGroupedScreen>
  );
}

function SidebarButtonSection() {
  const gt = useGT();
  const style = useSidebarButtonStyle();
  return (
    <MSection>
      <MMenuRow
        title={gt`Sidebar Button Style`}
        selected={style.value}
        disabled={!style.loaded}
        onSelect={setSidebarButtonStyle}
        choices={[
          { value: "sidebar", label: gt`Sidebar Icon`, icon: "sidebar.left" },
          { value: "morph", label: gt`Animated Menu`, icon: "line.3.horizontal" },
        ]}
      />
    </MSection>
  );
}

function ProjectGroupingSection() {
  const gt = useGT();
  const { preferences, ready, save } = useDevicePreferences();
  const selected =
    preferences === null
      ? null
      : resolveMobileProjectGroupingSettings(preferences).sidebarProjectGroupingMode;
  const groupings: {
    readonly mode: SidebarProjectGroupingMode;
    readonly label: string;
    readonly description: string;
  }[] = [
    {
      mode: "repository",
      label: gt`Group by Repository`,
      description: gt`Matching repositories appear as one project.`,
    },
    {
      mode: "repository_path",
      label: gt`Group by Repository Path`,
      description: gt`Keep monorepo paths separate.`,
    },
    {
      mode: "separate",
      label: gt`Keep Separate`,
      description: gt`Show every workspace as its own project.`,
    },
  ];
  return (
    <MSection
      header={gt`Project Grouping`}
      footer={gt`Combine matching repositories across machines.`}
    >
      {groupings.map((option) => (
        <MCheckRow
          key={option.mode}
          title={option.label}
          subtitle={option.description}
          checked={selected === option.mode}
          disabled={!ready}
          onPress={() => save(mobileProjectGroupingModePatch(option.mode))}
        />
      ))}
    </MSection>
  );
}

function SwipeSettings() {
  const gt = useGT();
  const { preferences, ready, save } = useDevicePreferences();
  const swipes = preferences?.threadSwipes ?? DEFAULT_THREAD_SWIPES;
  const labels = {
    settle: gt({ context: "verb, thread action" })`Settle`,
    pin: gt({ context: "verb, thread action" })`Pin`,
    "copy-thread": gt`Copy Chat`,
    "mark-unread": gt`Mark Unread`,
    snooze: gt({ context: "verb, thread action" })`Snooze`,
  };
  return (
    <MSection
      header={gt`Swipe Actions`}
      footer={gt`A full swipe runs the first button. Snooze opens a time picker.`}
    >
      {(["full", "secondary"] as const).map((slot) => (
        <MMenuRow
          key={slot}
          title={slot === "full" ? gt`Full Swipe` : gt`Second Button`}
          disabled={!ready}
          choices={THREAD_SWIPE_ACTIONS.filter((id) => slot === "full" || id !== swipes.full).map(
            (value) => ({ value, label: labels[value] }),
          )}
          selected={swipes[slot]}
          onSelect={(id) =>
            save({
              transform: (current) => ({
                threadSwipes: changeThreadSwipe(
                  current.threadSwipes ?? DEFAULT_THREAD_SWIPES,
                  slot,
                  id,
                ),
              }),
            })
          }
        />
      ))}
    </MSection>
  );
}
