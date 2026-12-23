import {
  isManagedDriverAllowed,
  type EnvironmentId,
  type ManagedPolicySummary,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import type { useNavigate } from "@tanstack/react-router";
import type { useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";

import { welcomeGuidesInstance } from "../../onboarding/welcomePage.logic";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { formatProviderDriverKindLabel } from "../../providerModels";
import { Button } from "../ui/button";
import type { ComposerBannerStackItem } from "./ComposerBannerStack";
import { hasProviderSetup } from "./ProviderStatusBanner";

export const NO_AGENT_SETUP_BANNER_ID = "matter-no-agent-setup";

const SETUP_DRIVER_ORDER = ["claudeAgent", "codex", "antigravity"] as const;

export function buildNoAgentSetupBannerItem(input: {
  readonly environmentId: EnvironmentId;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly managedPolicy: ManagedPolicySummary | undefined;
  readonly canManageProviders: boolean;
  readonly preferredInstanceId: ProviderInstanceId | undefined;
  readonly onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  readonly navigate: ReturnType<typeof useNavigate>;
  readonly gt: ReturnType<typeof useGT>;
}): ComposerBannerStackItem {
  const {
    environmentId,
    entries,
    managedPolicy,
    canManageProviders,
    preferredInstanceId,
    onOpenProviderSetup,
    navigate,
    gt,
  } = input;
  const allowedSnapshots = entries
    .map((entry) => entry.snapshot)
    .filter((provider) => isManagedDriverAllowed(managedPolicy, provider.driver));
  const guidedEntry =
    SETUP_DRIVER_ORDER.map((driver) =>
      entries.find(
        (entry) =>
          entry.driverKind === driver &&
          isManagedDriverAllowed(managedPolicy, entry.snapshot.driver) &&
          hasProviderSetup(entry.snapshot) &&
          welcomeGuidesInstance(allowedSnapshots, entry.instanceId),
      ),
    ).find((entry): entry is ProviderInstanceEntry => entry !== undefined) ??
    entries.find(
      (entry) =>
        entry.instanceId === preferredInstanceId &&
        isManagedDriverAllowed(managedPolicy, entry.snapshot.driver),
    ) ??
    entries.find(
      (entry) =>
        isManagedDriverAllowed(managedPolicy, entry.snapshot.driver) &&
        hasProviderSetup(entry.snapshot),
    );
  const guidesPrimary =
    guidedEntry !== undefined &&
    canManageProviders &&
    welcomeGuidesInstance(allowedSnapshots, guidedEntry.instanceId);
  const primaryName = guidedEntry
    ? guidedEntry.snapshot.displayName?.trim() ||
      formatProviderDriverKindLabel(guidedEntry.driverKind)
    : null;
  const openWelcomeAgents = () => {
    void navigate({ to: "/welcome", hash: `agents:${environmentId}` });
  };
  const openPrimarySetup = () => {
    if (guidedEntry === undefined) {
      openWelcomeAgents();
      return;
    }
    if (guidesPrimary) {
      void navigate({
        to: "/welcome",
        search: { setup: guidedEntry.instanceId },
        hash: `agents:${environmentId}`,
      });
      return;
    }
    onOpenProviderSetup(guidedEntry.instanceId);
  };

  return {
    id: NO_AGENT_SETUP_BANNER_ID,
    variant: "warning",
    icon: <CircleAlertIcon />,
    title: gt`Set up an agent to send this.`,
    ...(guidesPrimary && primaryName !== null
      ? {
          actions: (
            <>
              <Button size="xs" variant="ghost" onClick={openWelcomeAgents}>
                {gt`Other`}
              </Button>
              <Button size="xs" onClick={openPrimarySetup}>
                {gt`Set up ${{ provider: primaryName }}`}
              </Button>
            </>
          ),
        }
      : guidedEntry !== undefined
        ? {
            actions: (
              <Button size="xs" onClick={openPrimarySetup}>
                {gt`Open provider settings`}
              </Button>
            ),
          }
        : canManageProviders
          ? {
              actions: (
                <Button size="xs" onClick={openWelcomeAgents}>
                  {gt`Set up an agent`}
                </Button>
              ),
            }
          : {}),
  };
}
