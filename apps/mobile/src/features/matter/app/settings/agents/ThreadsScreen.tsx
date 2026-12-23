import { backgroundCompactionDescription } from "@t3tools/client-runtime/contract-labels";
import {
  changeThreadSwipe,
  DEFAULT_THREAD_SWIPES,
  THREAD_SWIPE_ACTIONS,
} from "@t3tools/client-runtime/state/thread-list";
import { useDevicePreferences } from "../appearance/useDevicePreferences";
import {
  DEFAULT_SERVER_SETTINGS,
  MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  type ProjectScopedServerSettingKey,
  type ResponseStreamingMode,
  type ThreadEnvMode,
} from "@t3tools/contracts";
import { supportsSharedSettingsSync } from "@t3tools/client-runtime/state/shared-settings";
import { msg, useGT, useMessages, plural, part, type Msg } from "gt-react-native";

import { planAutoSettleSettingsSync } from "../../../../settings/autoSettleSettingsSync";
import {
  managedSettingReason,
  uniformMobileSetting,
} from "../../../../settings/settings-scoped-server";
import {
  RUNTIME_MODE_CHOICES,
  withManagedRuntimeModeLimits,
} from "../../../../threads/thread-settings-options";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { MCheckRow, MMenuRow, MNoteRow } from "../kit/MSettingsRows";
import { useMatterServerSettings, type MatterServerSettings } from "../kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import {
  choiceFooter,
  MServerSwitchRow,
  NoSettingsTargets,
  ServerSettingsHeader,
} from "./ServerSettingsChrome";

const PROJECT_KEYS: readonly ProjectScopedServerSettingKey[] = [
  "defaultThreadEnvMode",
  "defaultRuntimeMode",
  "responseStreamingMode",
  "enableAgentBrowserAccess",
  "sidebarAutoSettleOnMerge",
  "sidebarAutoSettleAfterDays",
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
    description: msg("Start new threads in the existing workspace."),
  },
  {
    mode: "worktree",
    label: msg("New Worktree"),
    description: msg("Give each new thread a separate checkout."),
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
  const settings = useMatterServerSettings(PROJECT_KEYS);
  if (settings.targets.length === 0 || settings.reference === null) {
    return (
      <MGroupedScreen>
        <SwipeSettings />
        <NoSettingsTargets projectSelected={settings.projectSelected} />
      </MGroupedScreen>
    );
  }
  const runtimeModeChoices = withManagedRuntimeModeLimits(
    RUNTIME_MODE_CHOICES,
    settings.targets.map((target) => target.environment.serverConfig.managedPolicy),
    m,
  );
  const workspaceMixed = settings.isMixed("defaultThreadEnvMode");
  return (
    <MGroupedScreen>
      <ServerSettingsHeader settings={settings} />
      <SwipeSettings />
      <MSection
        header={gt`Default Workspace`}
        footer={choiceFooter(gt, settings, "defaultThreadEnvMode", workspaceMixed)}
      >
        {WORKSPACE_CHOICES.filter(
          (choice) => choice.mode !== null || !settings.projectSelected,
        ).map((choice) => (
          <MCheckRow
            key={choice.mode ?? "inherit"}
            title={m(choice.label)}
            subtitle={m(choice.description)}
            checked={!workspaceMixed && settings.uniform("defaultThreadEnvMode") === choice.mode}
            disabled={settings.disabledFor("defaultThreadEnvMode")}
            onPress={() => settings.write({ defaultThreadEnvMode: choice.mode })}
          />
        ))}
      </MSection>
      <MSection
        header={gt`Default Permissions`}
        footer={choiceFooter(
          gt,
          settings,
          "defaultRuntimeMode",
          settings.uniform("defaultRuntimeMode") === null,
        )}
      >
        {runtimeModeChoices.map((choice) => (
          <MCheckRow
            key={choice.mode}
            title={m(choice.label)}
            subtitle={choice.disabledReason ?? m(choice.description)}
            checked={settings.uniform("defaultRuntimeMode") === choice.mode}
            disabled={
              settings.disabledFor("defaultRuntimeMode") || choice.disabledReason !== undefined
            }
            onPress={() => settings.write({ defaultRuntimeMode: choice.mode })}
          />
        ))}
      </MSection>
      <MSection
        header={gt`Response Streaming`}
        footer={choiceFooter(
          gt,
          settings,
          "responseStreamingMode",
          settings.uniform("responseStreamingMode") === null,
        )}
      >
        {STREAMING_CHOICES.map((choice) => (
          <MCheckRow
            key={choice.mode}
            title={m(choice.label)}
            subtitle={m(choice.description)}
            checked={settings.uniform("responseStreamingMode") === choice.mode}
            disabled={settings.disabledFor("responseStreamingMode")}
            onPress={() => settings.write({ responseStreamingMode: choice.mode })}
          />
        ))}
      </MSection>
      <MSection
        header={gt`Preview Browser`}
        footer={settings.managedSubtitle(
          "enableAgentBrowserAccess",
          gt`Allow agents to use the in-app preview browser.`,
        )}
      >
        <MServerSwitchRow
          settings={settings}
          settingKey="enableAgentBrowserAccess"
          title={gt`Agent Browser Access`}
        />
      </MSection>
      {!settings.projectSelected ? (
        <MSection
          header={gt`Quick Answers`}
          footer={settings.managedSubtitle(
            "claudeSideAnswersEnabled",
            gt`Get a quick answer when you ask something while Claude is busy. Uses a little extra of your Claude plan.`,
          )}
        >
          <MServerSwitchRow
            settings={settings}
            settingKey="claudeSideAnswersEnabled"
            title={gt`Answer While Claude Works`}
          />
        </MSection>
      ) : null}
      {!settings.projectSelected ? (
        <MSection
          header={gt`Background compaction`}
          footer={settings.managedSubtitle(
            "backgroundCompactionEnabled",
            m(backgroundCompactionDescription),
          )}
        >
          <MServerSwitchRow
            settings={settings}
            settingKey="backgroundCompactionEnabled"
            title={gt`Background compaction`}
          />
        </MSection>
      ) : null}
      {!settings.projectSelected ? (
        <MSection
          footer={gt`Which accounts work moves onto when usage runs out, and how agents spread subagents across them.`}
        >
          <MRow
            title={gt`Accounts & Delegation`}
            onPress={() => navigation.navigate("Delegation")}
          />
        </MSection>
      ) : null}
      <AutoArchiveSections settings={settings} />
    </MGroupedScreen>
  );
}

/**
 * Usage-limit and auto-archive settings. Only machines that sync shared settings store them, so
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
    !settings.canWrite || settings.pending || managedSettingReason(targets, keys) !== undefined;
  const usageSwitch = (
    key: "autoResumeLimitedThreads" | "snoozeLimitedThreads" | "agentUsageLimitsVisible",
    title: string,
  ) => {
    const value = uniformMobileSetting(targets, key);
    return (
      <MSwitchRow
        title={title}
        subtitle={value === null && !settings.pending ? gt`Mixed` : null}
        value={value === true}
        disabled={disabledFor(key)}
        onValueChange={(value) => settings.write({ [key]: value })}
      />
    );
  };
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
      {!settings.projectSelected ? (
        <>
          <MSection
            header={gt`Usage Limits`}
            footer={gt`Resume threads automatically when their usage limits reset. You can cancel it in each thread.`}
          >
            {usageSwitch("autoResumeLimitedThreads", gt`Resume After Usage Limits`)}
          </MSection>
          <MSection
            footer={gt`Snooze threads until their usage limits reset. Turn on Resume After Usage Limits to continue the agent after the reset.`}
          >
            {usageSwitch("snoozeLimitedThreads", gt`Snooze Until Limits Reset`)}
          </MSection>
          <MSection
            footer={gt`Agents can read the usage left and are warned when they delegate to a used-up account.`}
          >
            {usageSwitch("agentUsageLimitsVisible", gt`Agents See Usage Limits`)}
          </MSection>
        </>
      ) : null}
      <MSection
        header={gt`Auto-Settle`}
        footer={gt`Settle a thread when its pull request merges, or after it has been inactive for a while. Find them later in Settled.`}
      >
        <MSwitchRow
          title={gt`Settle Merged Threads`}
          value={reference.settings.sidebarAutoSettleOnMerge}
          disabled={disabledFor("sidebarAutoSettleOnMerge")}
          onValueChange={(value) => settings.write({ sidebarAutoSettleOnMerge: value })}
        />
        <MSwitchRow
          title={gt`Settle Inactive Threads`}
          value={afterDays !== null}
          disabled={disabledFor("sidebarAutoSettleAfterDays")}
          onValueChange={(value) =>
            settings.write({ sidebarAutoSettleAfterDays: value ? AUTO_ARCHIVE_DEFAULT_DAYS : null })
          }
        />
        {afterDays !== null ? (
          <MMenuRow
            title={gt`Inactive For`}
            choices={dayChoices}
            selected={afterDays}
            disabled={disabledFor("sidebarAutoSettleAfterDays")}
            onSelect={(days) => settings.write({ sidebarAutoSettleAfterDays: days })}
          />
        ) : null}
      </MSection>
      {!settings.pending && mismatches.length > 0 ? (
        <MSection
          header={gt`Across Machines`}
          footer={gt`Applies the values above to every machine in scope.`}
        >
          <MNoteRow symbol="exclamationmark.triangle.fill" tone="orange">
            {gt`Auto-archive settings differ on ${{ machines: mismatches.map((mismatch) => mismatch.label).join(", ") }}.`}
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

function SwipeSettings() {
  const gt = useGT();
  const { preferences, ready, save } = useDevicePreferences();
  const swipes = preferences?.threadSwipes ?? DEFAULT_THREAD_SWIPES;
  const labels = {
    settle: gt({ context: "verb, thread action" })`Settle`,
    pin: gt({ context: "verb, thread action" })`Pin`,
    "copy-thread": gt`Copy thread`,
    "mark-unread": gt`Mark unread`,
    snooze: gt({ context: "verb, thread action" })`Snooze`,
  };
  return (
    <MSection
      header={gt`Swipe actions`}
      footer={gt`A full swipe runs the first button. Snooze opens a time picker.`}
    >
      {(["full", "secondary"] as const).map((slot) => (
        <MMenuRow
          key={slot}
          title={slot === "full" ? gt`Full swipe` : gt`Second button`}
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
