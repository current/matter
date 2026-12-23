import { AuthSettingsWriteScope, isManagedSettingPath } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { useEnvironments } from "../../../../../state/environments";
import { serverEnvironment } from "../../../../../state/server";
import { useEnvironmentsWithScope } from "../../../../../state/session";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { MEmptyState } from "../../ui/MEmptyState";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";

type MachineBetaSetting = "fastWorktreeCheckout";

function useSupportingMachines(capability: MachineBetaSetting) {
  const { environments } = useEnvironments();
  return environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities[capability] === true,
  );
}

/** Betas each machine turns on for itself, so every connected machine that offers one has its own control. */
export function LabsScreen() {
  const gt = useGT();
  const fastCheckout = useSupportingMachines("fastWorktreeCheckout");
  if (fastCheckout.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="flask"
          title={gt`No Betas`}
          description={gt`Connect a machine that offers beta features to try them here.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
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
    <MSection header={gt`Beta: ${{ feature: props.title }}`} footer={props.description}>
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
