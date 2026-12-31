import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { useGT } from "gt-react-native";

import { useEnvironmentsWithScope } from "../../../../../state/session";
import { useSettingsEnvironmentFilter } from "../../../../settings/settings-environment-filter";
import type { MatterServerSettings } from "../kit/useMatterServerSettings";
import { MNoteRow } from "../kit/MSettingsRows";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";

/** What a machine settings page shows when its scope reaches no connected machine. */
export function NoSettingsTargets(props: { readonly projectSelected: boolean }) {
  const gt = useGT();
  return props.projectSelected ? (
    <MEmptyState
      symbol="folder.badge.questionmark"
      title={gt`No Checkout`}
      description={gt`This project has no checkout on a connected machine. Choose another in Applies To.`}
    />
  ) : (
    <MEmptyState
      symbol="desktopcomputer"
      title={gt`No Connected Machine`}
      description={gt`Connect a machine, or choose one in Applies To.`}
    />
  );
}

/** The managed policy note and, while a project is in scope, its overrides. */
export function ServerSettingsHeader(props: { readonly settings: MatterServerSettings }) {
  const gt = useGT();
  const { settings } = props;
  return (
    <>
      {settings.managedOrganizations.length > 0 ? (
        <MSection>
          <MNoteRow symbol="building.2">
            {gt`Some settings are managed by ${{ organizations: settings.managedOrganizations.join(", ") }} and can't be changed here.`}
          </MNoteRow>
        </MSection>
      ) : null}
      {settings.projectSelected ? (
        <MSection
          header={gt`${{ project: settings.projectLabel ?? "" }} Overrides`}
          footer={
            settings.hasProjectOverrides
              ? gt`This project overrides some machine defaults on this page.`
              : gt`This project uses the machine defaults. Changes here apply only to it.`
          }
        >
          {settings.hasProjectOverrides ? (
            <MRow
              title={gt`Clear Project Overrides`}
              destructive
              accessory={settings.pending ? "spinner" : "none"}
              disabled={!settings.canWrite || settings.pending}
              accessibilityHint={gt`Use the machine defaults for this project`}
              onPress={settings.clearProjectOverrides}
            />
          ) : null}
        </MSection>
      ) : null}
    </>
  );
}

/** A choice section's footer: who manages it, or that the machines in scope disagree. */
export function choiceFooter(
  gt: ReturnType<typeof useGT>,
  settings: MatterServerSettings,
  key: string,
  mixed: boolean,
) {
  const parts = [
    settings.managed(key),
    mixed
      ? settings.projectSelected
        ? gt`Mixed: the project's checkouts use different values.`
        : gt`Mixed: the machines use different values.`
      : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join(" ") : undefined;
}

type BooleanSettingKey = {
  readonly [K in keyof ServerSettings]-?: ServerSettings[K] extends boolean ? K : never;
}[keyof ServerSettings] &
  string;

/** A machine setting's switch; machines that disagree show it off, with "Mixed" under it. */
export function MServerSwitchRow(props: {
  readonly settings: MatterServerSettings;
  readonly settingKey: BooleanSettingKey;
  readonly title: string;
}) {
  const gt = useGT();
  const { settings, settingKey } = props;
  const value = settings.uniform(settingKey);
  return (
    <MSwitchRow
      title={props.title}
      subtitle={value === null ? gt`Mixed` : null}
      value={value === true}
      disabled={settings.disabledFor(settingKey)}
      onValueChange={(next) => settings.write({ [settingKey]: next })}
    />
  );
}

/** A machine setting that needs a sentence: its own group with the sentence as the footer, as iOS Settings has it. */
export function MServerSwitchSection(props: {
  readonly header?: string;
  readonly settings: MatterServerSettings;
  readonly settingKey: BooleanSettingKey;
  readonly title: string;
  readonly description: string;
}) {
  return (
    <MSection
      header={props.header}
      footer={props.settings.managedSubtitle(props.settingKey, props.description)}
    >
      <MServerSwitchRow
        settings={props.settings}
        settingKey={props.settingKey}
        title={props.title}
      />
    </MSection>
  );
}

/** One connected machine a detail page edits, and whether this session may change its settings. */
export function useDetailEnvironment(environmentId: string) {
  const { availableTargets } = useSettingsEnvironmentFilter();
  const environment = availableTargets.find((entry) => entry.environmentId === environmentId);
  const writable = useEnvironmentsWithScope(
    environment ? [environment] : [],
    AuthSettingsWriteScope,
  );
  return {
    environment,
    canWrite: writable.has(environmentId as EnvironmentId),
  };
}
