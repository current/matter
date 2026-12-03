import type { ProjectGroup } from "@t3tools/client-runtime/state/project-grouping";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { ProjectFavicon } from "../../../../../components/ProjectFavicon";
import { useSettingsEnvironmentFilter } from "../../../../settings/settings-environment-filter";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterSpace } from "../../ui/tokens";

/** Every project with a checkout on a connected machine: pinned, the rest, then archived. */
export function ProjectsScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const { projectGroups, availableTargets } = useSettingsEnvironmentFilter();
  const machineLabels = new Map(
    availableTargets.map((target) => [target.environmentId, target.label]),
  );
  const groups = projectGroups.filter((group) =>
    group.members.some((member) => machineLabels.has(member.project.environmentId)),
  );
  if (groups.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="folder"
          title={gt("No Projects")}
          description={
            availableTargets.length === 0
              ? gt("Connect a machine to manage its projects.")
              : gt("Projects you add on a connected machine show here.")
          }
        />
      </MGroupedScreen>
    );
  }
  const row = (group: ProjectGroup) => {
    const machines = [
      ...new Set(
        group.members.flatMap((member) => {
          const label = machineLabels.get(member.project.environmentId);
          return label === undefined ? [] : [label];
        }),
      ),
    ];
    const { representative } = group;
    return (
      <MRow
        key={group.key}
        title={group.label}
        subtitle={machines.join(", ")}
        leading={
          // The row already says the project's name; the icon's own label would repeat it.
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <ProjectFavicon
              environmentId={representative.environmentId}
              projectTitle={representative.title}
              workspaceRoot={representative.workspaceRoot}
              faviconPath={representative.faviconPath}
              projectIcon={representative.projectIcon}
              size={MatterSpace.iconTile}
            />
          </View>
        }
        onPress={() => navigation.navigate("Project", { projectKey: group.key })}
      />
    );
  };
  const pinned = groups.filter((group) => group.pinned && !group.archived);
  const open = groups.filter((group) => !group.pinned && !group.archived);
  const archived = groups.filter((group) => group.archived);
  return (
    <MGroupedScreen>
      {pinned.length > 0 ? (
        <MSection header={gt("Pinned")} iconInset>
          {pinned.map(row)}
        </MSection>
      ) : null}
      {open.length > 0 ? (
        <MSection header={pinned.length > 0 ? gt("Projects") : undefined} iconInset>
          {open.map(row)}
        </MSection>
      ) : null}
      {archived.length > 0 ? (
        <MSection
          header={gt("Archived", { $context: "archived projects" })}
          footer={gt("Archived projects are left out of project pickers.", {
            $context: "archived projects",
          })}
          iconInset
        >
          {archived.map(row)}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}
