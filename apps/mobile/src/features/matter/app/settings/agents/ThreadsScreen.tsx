import { useDevicePreferences } from "../appearance/useDevicePreferences";
import type { ThreadEnvMode } from "@t3tools/contracts/environment";
import {
  DEFAULT_SERVER_SETTINGS,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  type ProjectScopedServerSettingKey,
  type ResponseStreamingMode,
} from "@t3tools/contracts/settings";
import { supportsSharedSettingsSync } from "@t3tools/client-runtime/state/shared-settings";
import { msg, useGT, useMessages, plural, part, type Msg } from "gt-react-native";

import { planAutoSettleSettingsSync } from "../../../../settings/autoSettleSettingsSync";
import { managedSettingReason } from "../../../../settings/settings-scoped-server";
import {
  RUNTIME_MODE_CHOICES,
  withManagedRuntimeModeLimits,
} from "../../../../threads/thread-settings-options";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { SettingsDestinations } from "../SettingsDestinations";
import { MMenuRow, MNoteRow } from "../kit/MSettingsRows";
import { useMatterServerSettings, type MatterServerSettings } from "../kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import {
  MServerSwitchSection,
  NoSettingsTargets,
  ServerSettingsHeader,
} from "./ServerSettingsChrome";

const PROJECT_KEYS: readonly ProjectScopedServerSettingKey[] = [
  "defaultThreadEnvMode",
  "defaultRuntimeMode",
  "responseStreamingMode",
  "sidebarAutoSettleOnMerge",
  "sidebarAutoSettleAfterDays",
  "sidebarAutoSettleKeepPullRequests",
];

const WORKSPACE_CHOICES: ReadonlyArray<{
  readonly mode: ThreadEnvMode | null;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    mode: null,
    label: msg({ context: "use the inherited value" })`Inherit`,
    description: msg("Use the repository's matter.json, or the current checkout."),
  },
  {
    mode: "local",
    label: msg("Current Checkout"),
    description: msg("Start new chats in the existing workspace."),
  },
  {
    mode: "worktree",
    label: msg("New Worktree"),
    description: msg("Give each new chat a separate checkout."),
  },
];

const STREAMING_CHOICES: ReadonlyArray<{
  readonly mode: ResponseStreamingMode;
  readonly label: string;
  readonly description: string;
}> = [
  {
    mode: "turn",
    label: msg("After the Turn"),
    description: msg("Show the answer when the agent finishes."),
  },
  {
    mode: "paragraph",
    label: msg("Finished Paragraphs"),
    description: msg("Show each paragraph or code block as it completes."),
  },
];

const AUTO_ARCHIVE_DEFAULT_DAYS = DEFAULT_SERVER_SETTINGS.sidebarAutoSettleAfterDays ?? 7;
const DAY_PRESETS = [1, 3, 7, 14, 30, 60, 90].filter(
  (days) =>
    days >= MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS && days <= MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
);

export function ThreadsScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  useSettingsScopeMenu({ projects: true });
  const { preferences, save } = useDevicePreferences();
  const settings = useMatterServerSettings(PROJECT_KEYS);
  const lastProject = (
    <MSection footer={gt`Start new chats in the last project you used on this device.`}>
      <MSwitchRow
        title={gt`Use Last Project`}
        value={preferences !== null && preferences.useLastProjectForNewThreads !== false}
        disabled={preferences === null}
        onValueChange={(value) => save({ useLastProjectForNewThreads: value })}
      />
    </MSection>
  );
  if (settings.targets.length === 0 || settings.reference === null) {
    return (
      <MGroupedScreen>
        <SettingsDestinations pages={["Hidden"]} />
        {lastProject}
        <NoSettingsTargets projectSelected={settings.projectSelected} />
      </MGroupedScreen>
    );
  }
  const runtimeModeChoices = withManagedRuntimeModeLimits(
    RUNTIME_MODE_CHOICES,
    settings.targets.map((target) => target.environment.serverConfig.managedPolicy),
    m,
  );
  const { projectSelected } = settings;
  const delegating = settings.uniform("mattrMultiProviderDelegation");
  return (
    <MGroupedScreen>
      <ServerSettingsHeader settings={settings} />
      {projectSelected ? null : <SettingsDestinations pages={["Hidden"]} />}
      {projectSelected ? null : (
        <MSection
          header={gt`New Chats`}
          footer={gt`Spread parallel subagents across all signed-in subscriptions based on remaining usage.`}
        >
          <MRow
            title={gt`Multi-Provider Delegation`}
            value={delegating === null ? gt`Mixed` : delegating ? gt`On` : gt`Off`}
            onPress={() => navigation.navigate("Delegation")}
          />
        </MSection>
      )}
      <MSection
        header={projectSelected ? gt`New Chats` : undefined}
        footer={settings.managedSubtitle(
          "defaultRuntimeMode",
          projectSelected
            ? gt`Permissions for new chats in this project.`
            : gt`Default permissions for new chats. Projects can override them.`,
        )}
      >
        <MMenuRow
          title={gt`Permissions`}
          choices={runtimeModeChoices.map((choice) => ({
            value: choice.mode,
            label: m(choice.label),
            description: choice.disabledReason ?? m(choice.description),
            disabled: choice.disabledReason !== undefined,
          }))}
          selected={settings.uniform("defaultRuntimeMode") ?? undefined}
          disabled={settings.disabledFor("defaultRuntimeMode")}
          onSelect={(mode) => settings.write({ defaultRuntimeMode: mode })}
        />
      </MSection>
      <MSection
        footer={settings.managedSubtitle(
          "defaultThreadEnvMode",
          projectSelected
            ? gt`Where new chats in this project start.`
            : gt`Where new chats start. Projects and their matter.json can override it.`,
        )}
      >
        <MMenuRow
          title={gt`Workspace`}
          choices={WORKSPACE_CHOICES.filter(
            (choice) => choice.mode !== null || !projectSelected,
          ).map((choice) => ({
            value: choice.mode,
            label: m(choice.label),
            description: m(choice.description),
          }))}
          selected={
            settings.isMixed("defaultThreadEnvMode")
              ? undefined
              : settings.uniform("defaultThreadEnvMode")
          }
          disabled={settings.disabledFor("defaultThreadEnvMode")}
          onSelect={(mode) => settings.write({ defaultThreadEnvMode: mode })}
        />
      </MSection>
      {projectSelected ? null : lastProject}
      <AutoArchiveSections settings={settings} />
      {projectSelected ? null : (
        <MServerSwitchSection
          header={gt`Text Generation`}
          settings={settings}
          settingKey="promptSuggestionsEnabled"
          title={gt`Suggest Next Prompt`}
          description={gt`Predict your next message after each answer and show it in the empty composer. Each prediction uses a little of a Claude or Codex plan.`}
        />
      )}
      {projectSelected ? null : (
        <MServerSwitchSection
          settings={settings}
          settingKey="matterLiveStatusNarrationEnabled"
          title={gt`AI Live Status Narration`}
          description={gt`On the selected environment, sends a redacted chat title and activity snippet to a fast account to summarize running agents (up to 60/day).`}
        />
      )}
      {projectSelected ? null : (
        <MServerSwitchSection
          settings={settings}
          settingKey="claudeSideAnswersEnabled"
          title={gt`Answer Questions While Claude Works`}
          description={gt`Get a quick answer when you ask something while Claude is busy. This uses a little extra of your Claude plan, and a message that steers Claude can wait up to 3 seconds.`}
        />
      )}
      <MSection footer={settings.managed("responseStreamingMode")}>
        <MMenuRow
          title={gt`Response Streaming`}
          choices={STREAMING_CHOICES.map((choice) => ({
            value: choice.mode,
            label: m(choice.label),
            description: m(choice.description),
          }))}
          selected={settings.uniform("responseStreamingMode") ?? undefined}
          disabled={settings.disabledFor("responseStreamingMode")}
          onSelect={(mode) => settings.write({ responseStreamingMode: mode })}
        />
      </MSection>
    </MGroupedScreen>
  );
}

/**
 * Auto-archive settings. Only machines that sync shared settings store them, so
 * they read those machines while saving through the page's queue to every machine in scope.
 */
function AutoArchiveSections(props: { readonly settings: MatterServerSettings }) {
  const gt = useGT();
  const { settings } = props;
  const targets = settings.targets.filter((target) =>
    supportsSharedSettingsSync(target.environment),
  );
  const reference = targets[0];
  if (reference === undefined) return null;
  const { patch, mismatches } = planAutoSettleSettingsSync(
    {
      environmentId: reference.environment.environmentId,
      projectId: reference.projectId,
      settings: reference.settings,
    },
    targets.map((target) => ({
      environmentId: target.environment.environmentId,
      projectId: target.projectId,
      label: target.environment.label,
      settings: target.settings,
    })),
  );
  const disabledFor = (...keys: string[]) =>
    !settings.canWrite || managedSettingReason(targets, keys) !== undefined;
  const keepsPullRequests = settings.targets.every(
    (target) =>
      target.environment.serverConfig.environment.capabilities.threadAutoSettlementScope === true,
  );
  const afterDays = reference.settings.sidebarAutoSettleAfterDays;
  const dayChoices = [...new Set([...DAY_PRESETS, ...(afterDays === null ? [] : [afterDays])])]
    .sort((left, right) => left - right)
    .map((days) => ({
      value: days,
      label: gt`${plural(
        { count: days },
        { one: part`${{ count: days }} day`, other: part`${{ count: days }} days` },
      )}`,
    }));
  return (
    <>
      <MSection
        header={gt`Auto-Settle`}
        footer={gt`Settle a chat when its pull request merges. Closed pull requests still settle automatically.`}
      >
        <MSwitchRow
          title={gt`Auto-Settle Merged Chats`}
          value={reference.settings.sidebarAutoSettleOnMerge}
          disabled={disabledFor("sidebarAutoSettleOnMerge")}
          onValueChange={(value) => settings.write({ sidebarAutoSettleOnMerge: value })}
        />
      </MSection>
      <MSection footer={gt`Sidebar chats with no activity for this long settle automatically.`}>
        <MSwitchRow
          title={gt`Auto-Settle Inactive Chats`}
          value={afterDays !== null}
          disabled={disabledFor("sidebarAutoSettleAfterDays")}
          onValueChange={(value) =>
            settings.write({ sidebarAutoSettleAfterDays: value ? AUTO_ARCHIVE_DEFAULT_DAYS : null })
          }
        />
      </MSection>
      {afterDays !== null ? (
        <MSection footer={gt`Any new activity un-settles a chat automatically.`}>
          <MMenuRow
            title={gt`Days of Inactivity Before Auto-Settle`}
            choices={dayChoices}
            selected={afterDays}
            disabled={disabledFor("sidebarAutoSettleAfterDays")}
            onSelect={(days) => settings.write({ sidebarAutoSettleAfterDays: days })}
          />
        </MSection>
      ) : null}
      {afterDays !== null && keepsPullRequests ? (
        <MServerSwitchSection
          settings={settings}
          settingKey="sidebarAutoSettleKeepPullRequests"
          title={gt`Keep Chats with a PR`}
          description={gt`Inactivity does not settle chats with a pull request. Merge and close still do.`}
        />
      ) : null}
      {!settings.pending && mismatches.length > 0 ? (
        <MSection
          header={gt`Across Machines`}
          footer={gt`Applies the values above to every machine in scope.`}
        >
          <MNoteRow symbol="exclamationmark.triangle.fill" tone="orange">
            {gt`Auto-settle settings differ on ${{ machines: mismatches.map((mismatch) => mismatch.label).join(", ") }}.`}
          </MNoteRow>
          <MRow
            title={gt`Apply Auto-Settle Settings`}
            action
            accessory="none"
            disabled={disabledFor("sidebarAutoSettleOnMerge", "sidebarAutoSettleAfterDays")}
            onPress={() => settings.write(patch)}
          />
        </MSection>
      ) : null}
    </>
  );
}
