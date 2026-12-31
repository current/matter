import { backgroundCompactionDescription } from "@t3tools/client-runtime/contract-labels";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import { useGT, useMessages } from "gt-react-native";

import { useEnvironments } from "../../../../../state/environments";
import { serverEnvironment } from "../../../../../state/server";
import { useEnvironmentsWithScope } from "../../../../../state/session";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { LabsNavigationSection } from "../../navigation/NavigationSettingSection";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";

type MachineBetaSetting =
  | "backgroundCompactionEnabled"
  | "fastWorktreeCheckout"
  | "matterOrchestrateEnabled";

function useSupportingMachines(capability: "fastWorktreeCheckout") {
  const { environments } = useEnvironments();
  return environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities[capability] === true,
  );
}

/**
 * This device's unfinished navigation styles, then the betas each machine turns on for itself, so
 * every connected machine that offers one has its own control.
 */
export function LabsScreen() {
  const gt = useGT();
  const fastCheckout = useSupportingMachines("fastWorktreeCheckout");
  const m = useMessages();
  const connected = useEnvironments().environments.filter(
    (environment) =>
      environment.connection.phase === "connected" && environment.serverConfig !== null,
  );
  return (
    <MGroupedScreen>
      <LabsNavigationSection />
      <MachineBetaSection
        title={gt`Orchestrate`}
        machines={connected}
        setting="matterOrchestrateEnabled"
        description={gt`Adds Orchestrate to a chat’s + menu. The agent then plans, hands the work to subagents, and comes back to you with decisions. Chats that already orchestrate keep going when this is off.`}
      />
      <MachineBetaSection
        title={gt`Background Compaction`}
        machines={connected}
        setting="backgroundCompactionEnabled"
        description={m(backgroundCompactionDescription)}
      />
      <MachineBetaSection
        title={gt`Fast Worktree Checkout`}
        machines={fastCheckout}
        setting="fastWorktreeCheckout"
        description={gt`On a Mac, clone new worktrees from a checkout cached in the T3 home folder instead of writing every file. Uses Git’s normal checkout when it can’t. Turning it off deletes the cache.`}
      />
    </MGroupedScreen>
  );
}

type Machines = ReturnType<typeof useSupportingMachines>;

function MachineBetaSection(props: {
  readonly title: string;
  readonly machines: Machines;
  readonly setting: MachineBetaSetting;
  readonly description: string;
}) {
  const gt = useGT();
  const { machines, setting } = props;
  const writable = useEnvironmentsWithScope(machines, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: `${setting} beta update`,
    reportFailure: true,
  });
  if (machines.length === 0) return null;
  return (
    <MSection header={props.title} footer={props.description}>
      {machines.map((environment) => {
        const policy = environment.serverConfig?.managedPolicy;
        const managed = isManagedSettingPath(policy, setting);
        return (
          <MSwitchRow
            key={environment.environmentId}
            title={environment.label}
            subtitle={managed ? gt`Managed by ${{ organization: policy?.organization }}.` : null}
            value={environment.serverConfig?.settings[setting] === true}
            disabled={managed || !writable.has(environment.environmentId)}
            onValueChange={(value) =>
              void updateSettings({
                environmentId: environment.environmentId,
                input: { patch: { [setting]: value } },
              })
            }
          />
        );
      })}
    </MSection>
  );
}
