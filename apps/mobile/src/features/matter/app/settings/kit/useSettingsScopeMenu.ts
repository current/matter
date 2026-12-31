import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { useGT } from "gt-react-native";
import { useLayoutEffect } from "react";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../../../components/EnvironmentMachineSymbol";
import { useSettingsEnvironmentFilter } from "../../../../settings/settings-environment-filter";
import { noteMenusShut, useFilterGlyph } from "../../ui/filterGlyph";

/**
 * The bar's scope menu on pages that write machine settings: which machines (and, where the page
 * has per-project values, which project) a change applies to. Hidden while there is nothing to
 * choose between.
 */
export function useSettingsScopeMenu(options: { readonly projects: boolean }) {
  const gt = useGT();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, undefined>>>();
  const {
    availableTargets,
    selectedIds,
    selectAll,
    toggleEnvironment,
    selectableProjectGroups,
    selectedProjectKey,
    selectProject,
  } = useSettingsEnvironmentFilter();
  const showMachines = availableTargets.length > 1;
  const showProjects = options.projects && selectableProjectGroups.length > 0;
  const { glyph, hold } = useFilterGlyph(selectedIds !== null || selectedProjectKey !== null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar's menu is a native UIMenu, set through the navigator's options
  useLayoutEffect(() => {
    if (!showMachines && !showProjects) {
      navigation.setOptions({ unstable_headerRightItems: undefined });
      return;
    }
    navigation.setOptions({
      unstable_headerRightItems: () => [
        {
          type: "menu",
          label: gt`Applies To`,
          icon: { type: "sfSymbol", name: glyph },
          menu: {
            title: gt`Changes here apply to`,
            items: [
              ...(showMachines
                ? [
                    {
                      type: "submenu" as const,
                      label: gt`Machines`,
                      inline: true,
                      items: [
                        {
                          type: "action" as const,
                          label: gt`All Machines`,
                          state: selectedIds === null ? ("on" as const) : ("off" as const),
                          onPress: () => {
                            noteMenusShut();
                            selectAll();
                          },
                        },
                        ...availableTargets.map((entry) => ({
                          type: "action" as const,
                          label: entry.label,
                          subtitle: entry.displayUrl ?? undefined,
                          icon: {
                            type: "sfSymbol" as const,
                            name: ENVIRONMENT_MACHINE_SYMBOLS[
                              resolveEnvironmentMachineKind(entry.serverConfig)
                            ],
                          },
                          state:
                            selectedIds !== null && selectedIds.has(entry.environmentId)
                              ? ("on" as const)
                              : ("off" as const),
                          keepsMenuPresented: true,
                          onPress: () => {
                            hold();
                            toggleEnvironment(entry.environmentId);
                          },
                        })),
                      ],
                    },
                  ]
                : []),
              ...(showProjects
                ? [
                    {
                      type: "submenu" as const,
                      label: gt`Project`,
                      inline: true,
                      items: [
                        {
                          type: "action" as const,
                          label: gt`All Projects`,
                          state: selectedProjectKey === null ? ("on" as const) : ("off" as const),
                          onPress: () => {
                            noteMenusShut();
                            selectProject(null);
                          },
                        },
                        ...selectableProjectGroups.map((group) => ({
                          type: "action" as const,
                          label: group.label,
                          subtitle: group.archived ? gt`Archived` : undefined,
                          state:
                            selectedProjectKey === group.key ? ("on" as const) : ("off" as const),
                          onPress: () => {
                            noteMenusShut();
                            selectProject(group.key);
                          },
                        })),
                      ],
                    },
                  ]
                : []),
            ],
          },
        },
      ],
    });
  }, [
    navigation,
    gt,
    showMachines,
    showProjects,
    glyph,
    hold,
    availableTargets,
    selectedIds,
    selectAll,
    toggleEnvironment,
    selectableProjectGroups,
    selectedProjectKey,
    selectProject,
  ]);
}
