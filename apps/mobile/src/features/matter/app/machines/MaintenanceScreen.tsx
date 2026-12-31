import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";

import { MATTER_ISSUES_URL } from "@t3tools/shared/matterLinks";
import { tryOpenExternalUrl } from "../../../../lib/openExternalUrl";
import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../../state/preferences";
import { serverEnvironment } from "../../../../state/server";
import { useEnvironmentsWithScope } from "../../../../state/session";
import { useAtomCommand } from "../../../../state/use-atom-command";
import type { SettingsTarget } from "../../../settings/settings-environment-filter";
import { MServerSwitchSection } from "../settings/agents/ServerSettingsChrome";
import { SettingsDestination } from "../settings/SettingsDestinations";
import { MNoteRow } from "../settings/kit/MSettingsRows";
import { useMatterServerSettings } from "../settings/kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../settings/kit/useSettingsScopeMenu";
import { useMatterNavigation, type SettingsStackParamList } from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { UnusedWorktreesSection } from "./UnusedWorktreesScreen";

/**
 * Keeping machines healthy: database space to reclaim, each machine's Matter and provider
 * updates, and how they behave around updates and sleep.
 */
export function MaintenanceScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  useSettingsScopeMenu({ projects: false });
  const settings = useMatterServerSettings(["continueThreadsAfterServerUpdate"]);
  const { selectedTargets, managedSubtitle } = settings;
  const providerManageable = useEnvironmentsWithScope(selectedTargets, AuthProvidersManageScope);
  const canManageProviders =
    settings.targets.length > 0 &&
    settings.targets.every((target) => providerManageable.has(target.environment.environmentId));
  if (selectedTargets.length === 0) {
    return (
      <MGroupedScreen>
        <DeviceSection />
        <MEmptyState
          symbol="wrench.and.screwdriver"
          title={gt`No Machines Connected`}
          description={gt`Connect a machine to manage its updates and storage.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      {settings.managedOrganizations.length > 0 ? (
        <MSection>
          <MNoteRow symbol="building.2">
            {gt`Some settings are managed by ${{ organizations: settings.managedOrganizations.join(", ") }} and can't be changed here.`}
          </MNoteRow>
        </MSection>
      ) : null}
      <DatabaseStorageSection
        targets={selectedTargets.filter(
          (target) => target.serverConfig.environment.capabilities.databaseStorage === true,
        )}
      />
      <MSection
        header={gt`Software Updates`}
        footer={gt`Check for and install Matter and provider updates on each machine.`}
      >
        {selectedTargets.map((target) => (
          <MRow
            key={target.environmentId}
            title={target.label}
            subtitle={gt`Matter ${{ version: target.serverConfig.environment.serverVersion }}`}
            onPress={() => navigation.navigate("Machine", { environmentId: target.environmentId })}
          />
        ))}
      </MSection>
      <MServerSwitchSection
        header={gt`Updates`}
        settings={settings}
        settingKey="enableProviderUpdateChecks"
        title={gt`Provider Update Checks`}
        description={gt`Check installed provider CLIs for newer available versions and fetch model catalog updates. When off, new models may not appear.`}
      />
      <MSection
        footer={managedSubtitle(
          "autoUpdateProviders",
          gt`Install newer provider CLIs when no agent is working. Needs provider update checks; pinned or manually installed CLIs are left alone.`,
        )}
      >
        <MSwitchRow
          title={gt`Automatically Update Provider CLIs`}
          value={settings.uniform("autoUpdateProviders") ?? false}
          disabled={settings.disabledFor("autoUpdateProviders") || !canManageProviders}
          onValueChange={(value) => settings.write({ autoUpdateProviders: value })}
        />
      </MSection>
      <MServerSwitchSection
        settings={settings}
        settingKey="continueThreadsAfterServerUpdate"
        title={gt`Continue Chats After Restarts`}
        description={gt`Automatically resume interrupted chats after an update, crash, or machine restart on the selected machines.`}
      />
      <MServerSwitchSection
        header={gt`Background Activity`}
        settings={settings}
        settingKey="keepAwakeWhileAgentsWork"
        title={gt`Keep Awake While Agents Work`}
        description={gt`Stop the machine from going to sleep while agents are working, and let it sleep once they finish. Closing a laptop lid still puts it to sleep.`}
      />
      <UnusedWorktreesSection targets={selectedTargets} />
      <DeviceSection />
    </MGroupedScreen>
  );
}

/** What this device keeps for itself, there with or without a machine. */
function DeviceSection() {
  const gt = useGT();
  return (
    <>
      <MSection header={gt`This Device`} iconInset>
        <SettingsDestination page="Storage" />
        <SettingsDestination page="Diagnostics" />
      </MSection>
      <MSection footer={gt`Kept on your machine. Report bugs on GitHub.`}>
        <MRow title={gt`Agent Feedback`} value={gt`Off`} />
        <MRow
          title={gt`Report a Bug`}
          action
          accessory="none"
          onPress={() => void tryOpenExternalUrl(MATTER_ISSUES_URL)}
        />
      </MSection>
    </>
  );
}

/** Suggests `t3 doctor` on each machine whose database still holds at least 1 GiB of freed pages. */
function DatabaseStorageSection(props: { readonly targets: readonly SettingsTarget[] }) {
  const gt = useGT();
  const recommendations = useAtomValue(
    serverEnvironment.databaseCompactionRecommendations(
      JSON.stringify(props.targets.map((target) => target.environmentId)),
    ),
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const updatePreferences = useAtomCommand(saveMobilePreferences);
  const dismissed = AsyncResult.isSuccess(preferences)
    ? (preferences.value.dismissedDatabaseStorageNotices ?? [])
    : [];
  const visible = recommendations.filter(
    (recommendation) => !dismissed.includes(recommendation.environmentId),
  );
  if (visible.length === 0) return null;
  return (
    <MSection
      header={gt`Reclaim Database Space`}
      footer={gt`These databases still hold space freed by history cleanup. Tap one to copy its command, then run it on that machine. It restarts the background service; quit the desktop app first if it hosts the machine.`}
    >
      {visible.map(({ environmentId, status }) => (
        <MRow
          key={environmentId}
          title={
            props.targets.find((target) => target.environmentId === environmentId)?.label ?? ""
          }
          subtitle={status.compactCommand}
          value={gt`${{ size: (status.reclaimableBytes / 1024 ** 3).toFixed(1) }} GB`}
          accessory="none"
          accessibilityHint={gt`Copies the command`}
          onPress={() => copyTextWithHaptic(status.compactCommand, { target: "command" })}
        />
      ))}
      <MRow
        action
        title={gt`Dismiss`}
        accessory="none"
        onPress={() =>
          void updatePreferences({
            transform: (current) => ({
              dismissedDatabaseStorageNotices: [
                ...new Set([
                  ...(current.dismissedDatabaseStorageNotices ?? []),
                  ...visible.map((recommendation) => recommendation.environmentId),
                ]),
              ],
            }),
          })
        }
      />
    </MSection>
  );
}
