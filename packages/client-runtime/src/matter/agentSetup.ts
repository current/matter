import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import { resolveReportedProviderEnabled } from "@t3tools/contracts/settings";
import { type M, mSource, msg } from "gt-i18n";

import { resolveProviderInstanceDisplayName } from "../state/providerInstanceDisplay.ts";

export type SetupAgent = Pick<
  ServerProvider,
  "instanceId" | "driver" | "enabled" | "installed" | "status" | "auth" | "availability"
>;

/** Why a message cannot go to an agent yet, and which agents a client should offer to set up. */
export type AgentSetupNeed<Agent extends SetupAgent> =
  | { readonly kind: "none"; readonly agents: ReadonlyArray<Agent> }
  | { readonly kind: "signIn" | "install"; readonly agents: readonly [Agent] };

const FIRST_AGENT_DRIVERS: ReadonlyArray<string> = ["claudeAgent", "codex", "antigravity"];

const rank = (agent: SetupAgent) => {
  const index = FIRST_AGENT_DRIVERS.indexOf(agent.driver);
  return index < 0 ? FIRST_AGENT_DRIVERS.length : index;
};

const isSignedOut = (agent: SetupAgent) =>
  agent.installed && agent.status !== "ready" && agent.auth.status === "unauthenticated";

/**
 * Null when the message can be sent. `selected` is the agent the message would go to, null when
 * there is none. An agent still being checked is given the benefit of the doubt.
 */
export function agentSetupNeed<Agent extends SetupAgent>(input: {
  readonly selected: Agent | null;
  /** The computer's agents that are on for this chat and allowed there. */
  readonly agents: ReadonlyArray<Agent>;
}): AgentSetupNeed<Agent> | null {
  const { selected, agents } = input;
  if (selected !== null) {
    if (isSignedOut(selected)) return { kind: "signIn", agents: [selected] };
    return !selected.installed && selected.status === "error"
      ? { kind: "install", agents: [selected] }
      : null;
  }
  return {
    kind: "none",
    agents: agents
      .filter(
        (agent) => agent.enabled && agent.availability !== "unavailable" && isSignedOut(agent),
      )
      .sort((a, b) => rank(a) - rank(b)),
  };
}

/** `agentSetupNeed` for a phone's pick. Null while the computer's agents are not known yet. */
export function agentSetupNeedForSelection(
  config: Pick<ServerConfig, "providers" | "settings" | "managedPolicy"> | null | undefined,
  selection: Pick<ModelSelection, "instanceId"> | null,
  projectId: ProjectId | null,
): AgentSetupNeed<ServerProvider> | null {
  if (!config) return null;
  const agents = config.providers.flatMap((provider) =>
    isManagedDriverAllowed(config.managedPolicy, provider.driver)
      ? [
          {
            ...provider,
            enabled: resolveReportedProviderEnabled(config.settings, projectId, provider),
          },
        ]
      : [],
  );
  const selected = selection
    ? agents.find((agent) => agent.instanceId === selection.instanceId)
    : null;
  // A pick the project or a policy turned off has its own message.
  if (selected === undefined || selected?.enabled === false) return null;
  return agentSetupNeed({ selected, agents });
}

/** What a phone says when it holds a message back. It can sign an agent in, not install one. */
export function agentSetupNotice(
  need: AgentSetupNeed<ServerProvider>,
  computerName: string | undefined,
  resolve: M = mSource,
): { readonly title: string; readonly message: string; readonly canSignIn: boolean } {
  const [first] = need.agents;
  const agent = first && resolveProviderInstanceDisplayName(first);
  const computer =
    computerName ?? resolve(msg({ context: "stands in for a machine's name" })`your machine`);
  const title =
    need.kind === "none" || agent === undefined
      ? resolve(msg("Set up an agent to send this."))
      : need.kind === "signIn"
        ? resolve(msg`Sign in to ${{ agent }} to send this.`)
        : resolve(msg`Set up ${{ agent }} to send this.`);
  const canSignIn = need.kind !== "install" && agent !== undefined;
  return {
    title,
    message: canSignIn
      ? resolve(msg`${{ agent }} is on ${{ computer }} but not signed in. Your message stays here.`)
      : resolve(msg`Open Matter on ${{ computer }} to install an agent. Your message stays here.`),
    canSignIn,
  };
}
