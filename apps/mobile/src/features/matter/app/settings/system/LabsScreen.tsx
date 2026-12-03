import {
  type AgentFeedbackMode,
  AuthSettingsWriteScope,
  isManagedSettingPath,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";

import { useEnvironments } from "../../../../../state/environments";
import { serverEnvironment } from "../../../../../state/server";
import { useEnvironmentsWithScope } from "../../../../../state/session";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { MEmptyState } from "../../ui/MEmptyState";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MCheckRow } from "../kit/MSettingsRows";

type MachineBetaSetting = "linkedEnvironmentsEnabled" | "fastWorktreeCheckout";
type MachineBetaCapability = "peerLinks" | "fastWorktreeCheckout" | "agentFeedback";

const AGENT_FEEDBACK_CHOICES: ReadonlyArray<{
  readonly mode: AgentFeedbackMode;
  readonly label: string;
  readonly description: string;
}> = [
  { mode: "off", label: msg("Off"), description: msg("Agents send no feedback to the T3 team.") },
  {
    mode: "on-request",
    label: msg("When I Ask"),
    description: msg("When you ask, you see a short report and send it if you approve."),
  },
  {
    mode: "auto",
    label: msg("Automatic"),
    description: msg("Agents also report T3 Code problems they hit on their own."),
  },
];

function useSupportingMachines(capability: MachineBetaCapability) {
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
  const linked = useSupportingMachines("peerLinks");
  const fastCheckout = useSupportingMachines("fastWorktreeCheckout");
  const feedback = useSupportingMachines("agentFeedback");
  if (linked.length + fastCheckout.length + feedback.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="flask"
          title={gt("No Betas")}
          description={gt("Connect a machine that offers beta features to try them here.")}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <MachineBetaSection
        title={gt("Linked Environments")}
        machines={linked}
        setting="linkedEnvironmentsEnabled"
        description={gt(
          "Let agents on a machine work on your other machines, and theirs on it. Turn it on for each machine. While off, nothing new starts over a link; running tasks finish.",
        )}
      />
      <MachineBetaSection
        title={gt("Fast Worktree Checkout")}
        machines={fastCheckout}
        setting="fastWorktreeCheckout"
        description={gt(
          "On a Mac, clone new worktrees from a checkout cached in the T3 home folder instead of writing every file. Uses Git’s normal checkout when it can’t. Turning it off deletes the cache.",
        )}
      />
      <AgentFeedbackSections machines={feedback} />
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
    <MSection header={gt("Beta: {feature}", { feature: props.title })} footer={props.description}>
      {machines.map((environment) => {
        const policy = environment.serverConfig?.managedPolicy;
        const managed = isManagedSettingPath(policy, setting);
        return (
          <MSwitchRow
            key={environment.environmentId}
            title={environment.label}
            subtitle={
              managed
                ? gt("Managed by {organization}.", { organization: policy?.organization })
                : null
            }
            value={environment.serverConfig?.settings[setting] === true}
            disabled={managed || !writable.has(environment.environmentId)}
            onValueChange={(value) =>
              void updateSettings({
                environmentId: environment.environmentId,
                input: {
                  patch:
                    setting === "linkedEnvironmentsEnabled"
                      ? { linkedEnvironmentsEnabled: value }
                      : { fastWorktreeCheckout: value },
                },
              })
            }
          />
        );
      })}
    </MSection>
  );
}

function AgentFeedbackSections(props: { readonly machines: Machines }) {
  const gt = useGT();
  const messages = useMessages();
  const { machines } = props;
  const writable = useEnvironmentsWithScope(machines, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "agentFeedback beta update",
    reportFailure: true,
  });
  const explanation = gt(
    "Reports go to the T3 team. A report you ask for is shown to you first in a card, with an outline of recent turns. Turn on Include the conversation there to add the messages of the turns the report is about.",
  );
  return machines.map((environment, index) => {
    const policy = environment.serverConfig?.managedPolicy;
    const managed = isManagedSettingPath(policy, "agentFeedback");
    const mode = environment.serverConfig?.settings.agentFeedback.mode;
    const last = index === machines.length - 1;
    const footer = [
      managed ? gt("Managed by {organization}.", { organization: policy?.organization }) : null,
      last ? explanation : null,
    ]
      .filter((part) => part !== null)
      .join(" ");
    return (
      <MSection
        key={environment.environmentId}
        header={
          machines.length === 1
            ? gt("Beta: Agent Feedback")
            : gt("Beta: Agent Feedback · {label}", { label: environment.label })
        }
        footer={footer || undefined}
      >
        {AGENT_FEEDBACK_CHOICES.map((choice) => (
          <MCheckRow
            key={choice.mode}
            title={messages(choice.label)}
            subtitle={messages(choice.description)}
            checked={mode === choice.mode}
            disabled={managed || !writable.has(environment.environmentId)}
            onPress={() =>
              void updateSettings({
                environmentId: environment.environmentId,
                input: { patch: { agentFeedback: { mode: choice.mode } } },
              })
            }
          />
        ))}
      </MSection>
    );
  });
}
