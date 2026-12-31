import type { AgentSetupNeed } from "@t3tools/client-runtime/matter/agent-setup";
import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { BotIcon } from "lucide-react";
import { useState } from "react";

import { rememberSetupReturn } from "../../onboarding/setupReturn.matter";
import { welcomeGuidesInstance } from "../../onboarding/welcomePage.logic";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import {
  dismissProviderStatusBannerForSession,
  getProviderStatusDismissalKey,
} from "./ProviderStatusBanner";

const MAX_AGENT_BUTTONS = 2;

/**
 * Sending with no usable agent keeps the draft and says what to set up. `show` is what a refused
 * send calls; the notice belongs to that draft and leaves once its agent can take a message.
 */
export function useMatterAgentSetup({
  environmentId,
  draftKey,
  need,
  allowedAgents,
  canManageProviders,
  onOpenProviderSetup,
}: {
  readonly environmentId: EnvironmentId;
  readonly draftKey: string;
  readonly need: AgentSetupNeed<ServerProvider> | null;
  readonly allowedAgents: ReadonlyArray<ServerProvider>;
  readonly canManageProviders: boolean;
  readonly onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const [shownFor, setShownFor] = useState<string | null>(null);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const openWelcome = (setup?: ProviderInstanceId) => {
    rememberSetupReturn(router.state.location.href);
    void navigate({ to: "/welcome", search: { setup }, hash: `agents:${environmentId}` });
  };
  const openAgents = () => openWelcome();
  const openSetup = (instanceId: ProviderInstanceId) => {
    if (welcomeGuidesInstance(allowedAgents, instanceId)) openWelcome(instanceId);
    else onOpenProviderSetup(instanceId);
  };
  const show = () => {
    if (need === null) return;
    setShownFor(draftKey);
    // The notice says the same as the banner over the chat, with the draft beside it.
    for (const agent of need.agents) {
      dismissProviderStatusBannerForSession(getProviderStatusDismissalKey(environmentId, agent));
    }
    // An agent installed or signed in from a terminal shows up only on the next check.
    void refreshProviders({ environmentId, input: {} });
  };

  if (need === null || shownFor !== draftKey) return { show, openAgents, banner: null };
  const first = need.agents[0];
  const banner: ComposerBannerStackItem = {
    id: "matter-agent-setup",
    variant: "info",
    icon: <BotIcon />,
    title: (
      <span role="alert" data-matter-agent-setup="">
        {need.kind === "none" || first === undefined
          ? gt`Set up an agent to send this.`
          : need.kind === "signIn"
            ? gt`Sign in to ${{ agent: agentName(first) }} to send this.`
            : gt`Set up ${{ agent: agentName(first) }} to send this.`}
      </span>
    ),
    ...(canManageProviders
      ? {
          actions:
            first === undefined ? (
              <Button size="xs" onClick={openAgents}>
                <T>Choose an agent</T>
              </Button>
            ) : (
              <>
                {need.kind === "none" ? (
                  <Button size="xs" variant="ghost" onClick={openAgents}>
                    <T context="button beside named agents, opens the list of all agents">Other</T>
                  </Button>
                ) : null}
                {need.agents.slice(0, MAX_AGENT_BUTTONS).map((agent) => (
                  <Button
                    key={agent.instanceId}
                    size="xs"
                    onClick={() => openSetup(agent.instanceId)}
                  >
                    {need.kind === "signIn"
                      ? gt`Sign in`
                      : gt`Set up ${{ provider: agentName(agent) }}`}
                  </Button>
                ))}
              </>
            ),
        }
      : { description: gt`Ask whoever runs this machine to set one up.` }),
    dismissLabel: gt`Dismiss agent setup`,
    onDismiss: () => setShownFor(null),
  };
  return { show, openAgents, banner };
}
