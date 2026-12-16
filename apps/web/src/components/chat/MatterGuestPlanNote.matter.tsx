import { matterGuestPlanWarning } from "@t3tools/client-runtime/matter/guest-plan-warning";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { useEnvironmentProviders } from "~/state/environments";
import { useQuietThreadProjection } from "~/state/entities";

const PLAN_NAMES = { claude: "Claude", chatgpt: "ChatGPT", google: "Google AI" } as const;

/**
 * Matter: Full access stays open on every account, but a guest on a personal plan would use a
 * subscription its terms don't let the owner share, so the choice says so.
 */
export function MatterGuestPlanNote({
  threadRef,
  environmentId,
}: {
  readonly threadRef: ScopedThreadRef;
  /** The machine the link is made on, where the guest's turns run. */
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const instanceId = useQuietThreadProjection(threadRef)?.projection.thread.providerInstanceId;
  const provider = useEnvironmentProviders()
    .get(environmentId)
    ?.find((candidate) => candidate.instanceId === instanceId);
  const warning = matterGuestPlanWarning(provider);
  if (warning === null) return null;
  return (
    <span className="text-warning-foreground text-xs" data-matter-guest-plan-warning="">
      {warning.kind === "personal"
        ? gt`Guests' messages will run on your personal ${{ plan: PLAN_NAMES[warning.plan] }} plan, whose terms don't allow sharing it with other people.`
        : gt`Guests' messages run on this thread's account. If it is a personal plan, its terms likely don't allow sharing it with other people.`}
    </span>
  );
}
