import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type {
  ProjectScopedServerSettingKey,
  SourceControlProviderDiscoveryItem,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { SourceControlIcon } from "../../../../projects/SourceControlIcon";
import { IssueTrackerMark } from "../../../../settings/components/IssueTrackerSection";
import type { SettingsTarget } from "../../../../settings/settings-environment-filter";
import { issueTrackerEnvironment } from "../../../../../state/issueTrackers";
import { useEnvironmentQuery } from "../../../../../state/query";
import { sourceControlEnvironment } from "../../../../../state/sourceControl";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { useMatterServerSettings } from "../kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterSpace } from "../../ui/tokens";
import { MServerSwitchRow, NoSettingsTargets, ServerSettingsHeader } from "./ServerSettingsChrome";

const PROJECT_KEYS: readonly ProjectScopedServerSettingKey[] = [
  "defaultAutoPull",
  "removeAgentCreditsOnMerge",
];

/** Hosts and issue trackers per machine, then how pull requests, the default branch and clones behave. */
export function SourceControlScreen() {
  const gt = useGT();
  useSettingsScopeMenu({ projects: true });
  const settings = useMatterServerSettings(PROJECT_KEYS);
  if (settings.targets.length === 0 || settings.reference === null) {
    return (
      <MGroupedScreen>
        <NoSettingsTargets projectSelected={settings.projectSelected} />
      </MGroupedScreen>
    );
  }
  const machines = settings.selectedTargets;
  return (
    <MGroupedScreen>
      <ServerSettingsHeader settings={settings} />
      {settings.projectSelected
        ? null
        : machines.map((environment) => (
            <MachineHosts
              key={environment.environmentId}
              environment={environment}
              header={
                machines.length > 1
                  ? gt("Hosts on {environment}", { environment: environment.label })
                  : gt("Hosts")
              }
            />
          ))}
      {settings.projectSelected
        ? null
        : machines.map((environment) =>
            environment.serverConfig.environment.capabilities.issues === true ? (
              <MachineTrackers
                key={environment.environmentId}
                environment={environment}
                header={
                  machines.length > 1
                    ? gt("Issue Trackers on {environment}", { environment: environment.label })
                    : gt("Issue Trackers")
                }
              />
            ) : null,
          )}
      <MSection
        header={gt("Pull Requests")}
        footer={settings.managedSubtitle(
          "removeAgentCreditsOnMerge",
          gt(
            "Remove recognized agent credits from merge and squash messages on hosts that support it, keeping human co-authors. Includes auto-merge. Excludes merge queues, stack merges, and existing commits.",
          ),
        )}
      >
        <MServerSwitchRow
          settings={settings}
          settingKey="removeAgentCreditsOnMerge"
          title={gt("Remove Agent Credits When Merging")}
        />
      </MSection>
      <MSection
        header={gt("Default Branch")}
        footer={settings.managedSubtitle(
          "defaultAutoPull",
          gt("Keep the default branch current when there are no local changes."),
        )}
      >
        <MServerSwitchRow
          settings={settings}
          settingKey="defaultAutoPull"
          title={gt("Automatically Pull")}
        />
      </MSection>
      <MSection
        header={gt("Clones")}
        footer={
          settings.projectSelected
            ? gt("A machine-wide setting. Choose All Projects in Applies To to change it.")
            : gt("Clones go to {path} under the Add project folder, like {tool}.", {
                path: "github.com/owner/repo",
                tool: "ghq",
              })
        }
      >
        <MServerSwitchRow
          settings={settings}
          settingKey="ghqCloneLayout"
          title={gt("Clone Into Host Folders")}
        />
      </MSection>
    </MGroupedScreen>
  );
}

export function MarkTile(props: { readonly children: ReactNode }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: MatterSpace.iconTile,
        height: MatterSpace.iconTile,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.children}
    </View>
  );
}

function MachineHosts(props: { readonly environment: SettingsTarget; readonly header: string }) {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const { environmentId } = props.environment;
  const discovery = useEnvironmentQuery(
    sourceControlEnvironment.discovery({ environmentId, input: {} }),
  );
  const items = discovery.data?.sourceControlProviders ?? [];
  if (items.length === 0 && !discovery.error) return null;
  return (
    <MSection
      header={props.header}
      iconInset
      footer={
        discovery.error ?? gt("Choose a host to see its sign-in, or whether projects offer it.")
      }
    >
      {items.map((item) => {
        const definition = sourceControlClients.find(item.kind);
        return (
          <MRow
            key={item.kind}
            title={item.label}
            subtitle={hostStatus(item, gt)}
            leading={
              <MarkTile>
                <SourceControlIcon
                  icon={definition?.icon ?? null}
                  size={22}
                  colorClassName="accent-icon"
                />
              </MarkTile>
            }
            onPress={() =>
              navigation.navigate("SourceControlProvider", { environmentId, kind: item.kind })
            }
          />
        );
      })}
      <MRow
        title={gt("Scan Again")}
        action
        accessory={discovery.isPending ? "spinner" : "none"}
        leading={<MarkTile>{null}</MarkTile>}
        disabled={discovery.isPending}
        onPress={discovery.refresh}
      />
    </MSection>
  );
}

function MachineTrackers(props: { readonly environment: SettingsTarget; readonly header: string }) {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const { environmentId } = props.environment;
  const query = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  );
  const trackers = (query.data?.trackers ?? []).flatMap((tracker) => [
    tracker,
    ...(query.data?.accounts ?? []).filter((account) => account.tracker === tracker.tracker),
  ]);
  if (trackers.length === 0) {
    return query.error ? (
      <MSection header={props.header} footer={query.error}>
        <MRow
          title={gt("Try Again")}
          action
          accessory={query.isPending ? "spinner" : "none"}
          onPress={query.refresh}
        />
      </MSection>
    ) : null;
  }
  return (
    <MSection header={props.header} iconInset>
      {trackers.map((tracker) => (
        <MRow
          key={`${tracker.tracker}-${tracker.accountId ?? ""}`}
          title={
            tracker.workspace
              ? `${tracker.displayName} · ${tracker.workspace}`
              : tracker.displayName
          }
          subtitle={
            !tracker.connected
              ? gt("Not connected")
              : tracker.account === null
                ? gt("Sign-in refused")
                : gt("Connected as {account}", { account: tracker.account })
          }
          leading={
            <MarkTile>
              <IssueTrackerMark tracker={tracker.tracker} />
            </MarkTile>
          }
          onPress={() =>
            navigation.navigate("IssueTracker", {
              environmentId,
              tracker: tracker.tracker,
              ...(tracker.accountId === undefined ? {} : { accountId: tracker.accountId }),
            })
          }
        />
      ))}
    </MSection>
  );
}

/** A host's state in a word or two; its page has the install and sign-in details. */
function hostStatus(item: SourceControlProviderDiscoveryItem, gt: ReturnType<typeof useGT>) {
  if (item.status !== "available") return gt("Not installed on this machine");
  const { auth } = item;
  if (auth.status === "authenticated") {
    const account = Option.getOrNull(auth.account);
    return account ? gt("Signed in as {account}", { account }) : gt("Signed in");
  }
  if (auth.status === "unauthenticated") {
    if (!item.executable) return gt("Not installed on this machine");
    if (auth.accounts?.some((entry) => entry.authenticated)) return gt("Turned off");
    return gt("Not signed in");
  }
  return gt("Couldn't check");
}
