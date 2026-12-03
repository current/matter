import type { SidebarProjectGroupingMode } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import {
  mobileProjectGroupingModePatch,
  resolveMobileProjectGroupingSettings,
} from "../../../../../state/project-grouping";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow } from "../kit/MSettingsRows";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { useLanguageLabel } from "./LanguageScreen";
import { useDevicePreferences } from "./useDevicePreferences";

export function GeneralScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const languageLabel = useLanguageLabel();
  const { preferences, ready, save } = useDevicePreferences();
  const groupingMode =
    preferences === null
      ? null
      : resolveMobileProjectGroupingSettings(preferences).sidebarProjectGroupingMode;
  const useLastProject = preferences !== null && preferences.useLastProjectForNewThreads !== false;
  const groupings: {
    readonly mode: SidebarProjectGroupingMode;
    readonly label: string;
    readonly description: string;
  }[] = [
    {
      mode: "repository",
      label: gt("Group by Repository"),
      description: gt("Matching repositories appear as one project."),
    },
    {
      mode: "repository_path",
      label: gt("Group by Repository Path"),
      description: gt("Keep monorepo paths separate."),
    },
    {
      mode: "separate",
      label: gt("Keep Separate"),
      description: gt("Show every workspace as its own project."),
    },
  ];
  return (
    <MGroupedScreen>
      <MSection>
        <MRow
          title={gt("Language")}
          value={languageLabel}
          onPress={() => navigation.navigate("Language")}
        />
      </MSection>
      <MSection header={gt("Project grouping")}>
        {groupings.map((option) => (
          <MCheckRow
            key={option.mode}
            title={option.label}
            subtitle={option.description}
            checked={groupingMode === option.mode}
            disabled={!ready}
            onPress={() => save(mobileProjectGroupingModePatch(option.mode))}
          />
        ))}
      </MSection>
      <MSection
        header={gt("New threads")}
        footer={gt("Start new threads in the last project you used on this device.")}
      >
        <MSwitchRow
          title={gt("Use Last Project")}
          value={useLastProject}
          disabled={preferences === null}
          onValueChange={(value) => save({ useLastProjectForNewThreads: value })}
        />
      </MSection>
    </MGroupedScreen>
  );
}
