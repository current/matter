import {
  worktreeSpaceBytes,
  worktreeSpaceIsNotable,
} from "@t3tools/client-runtime/matter/worktree-space";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { HardDriveIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { formatBytes } from "../../../lib/formatBytes";
import { onDemand } from "../../../lib/matterOnDemand";
import { useEnvironments } from "../../../state/environments";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { type MachineWorktreeSpace, useWorktreeSpace } from "./matterWorktreeSpaceStore";

export const MatterWorktreeSpaceDialog = onDemand(() =>
  import("./MatterWorktreeSpaceDialog").then((module) => module.MatterWorktreeSpaceDialog),
);

/** Bytes dismissed per machine, so the notice returns only once much more has gathered. */
const Dismissed = Schema.Record(Schema.String, Schema.Number);

/** One quiet sidebar row while a machine's unused worktrees take real space. */
export function MatterWorktreeSpaceNotice() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const connected = environments.filter(({ connection }) => connection.phase === "connected");
  const machines = useWorktreeSpace(connected.map(({ environmentId }) => environmentId));
  const [dismissed, setDismissed] = useLocalStorage(
    "mattr:worktree-space-notice:v1",
    {},
    Dismissed,
  );
  const [reviewing, setReviewing] = useState<MachineWorktreeSpace["environmentId"] | null>(null);
  const [heaviest] = machines
    .map((machine) => ({ ...machine, bytes: worktreeSpaceBytes(machine.worktrees) }))
    .filter(({ environmentId, bytes }) => worktreeSpaceIsNotable(bytes, dismissed[environmentId]))
    .toSorted((left, right) => right.bytes - left.bytes);
  const labelOf = (environmentId: string) =>
    environments.find((entry) => entry.environmentId === environmentId)?.label ?? "";
  const review =
    reviewing === null ? null : (
      <MatterWorktreeSpaceDialog
        environmentId={reviewing}
        machine={connected.length > 1 ? labelOf(reviewing) : null}
        onClose={() => setReviewing(null)}
        onUnavailable={() => setReviewing(null)}
      />
    );
  if (heaviest === undefined) return review;
  const { bytes, environmentId } = heaviest;
  const size = formatBytes(bytes);
  const title =
    connected.length > 1
      ? gt`${{ size }} in unused worktrees on ${{ machine: labelOf(environmentId) }}`
      : gt`${{ size }} in unused worktrees`;
  return (
    <>
      <div
        data-matter-provider-update="loading"
        className="relative mx-(--sidebar-row-content-inset) flex min-h-7 shrink-0 items-center rounded-lg bg-sidebar-control-surface text-2xs leading-4 font-medium text-sidebar-foreground"
      >
        <button
          type="button"
          data-provider-update-main
          className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
          onClick={() => setReviewing(environmentId)}
        >
          <HardDriveIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 wrap-break-word">
            {title}
            <span className="block text-muted-foreground">{gt`Review`}</span>
          </span>
        </button>
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              aria-label={gt`Dismiss`}
              className="mr-1 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              onClick={() => setDismissed((current) => ({ ...current, [environmentId]: bytes }))}
            >
              <XIcon className="size-3.5 shrink-0" />
            </button>
          }
          label={gt`Hide until much more gathers`}
        />
      </div>
      {review}
    </>
  );
}
