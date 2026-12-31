import {
  worktreeProgressText,
  worktreesLeft,
  worktreeSpaceBytes,
} from "@t3tools/client-runtime/matter/worktree-space";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { MatterWorktreeSpaceDialog } from "../matter/worktreeSpace/MatterWorktreeSpaceNotice";
import {
  type MachineWorktreeSpace,
  useWorktreeRemovals,
  useWorktreeSpace,
} from "../matter/worktreeSpace/matterWorktreeSpaceStore";
import { Button } from "../ui/button";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** What unused worktrees hold on each selected machine, with the list to review. */
export function MatterWorktreeSpaceSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { connectedEnvironments } = useSettingsScope();
  const machines = useWorktreeSpace(connectedEnvironments.map((entry) => entry.environmentId));
  const [reviewing, setReviewing] = useState<EnvironmentId | null>(null);
  // An open list stays through a lost connection, to say what became of a deletion.
  if (machines.length === 0 && reviewing === null) return null;
  const several = connectedEnvironments.length > 1;
  const labelOf = (environmentId: EnvironmentId) =>
    connectedEnvironments.find((entry) => entry.environmentId === environmentId)?.label ?? "";
  return (
    <SettingsSection id="storage-unused-worktrees-section" title={gt`Unused worktrees`}>
      {machines.map((machine, index) => {
        const { environmentId } = machine;
        return (
          <WorktreeSpaceRow
            key={environmentId}
            row={index === 0 ? setting("storage-unused-worktrees") : {}}
            machine={machine}
            label={several ? labelOf(environmentId) : null}
            onReview={() => setReviewing(environmentId)}
          />
        );
      })}
      {reviewing !== null ? (
        <MatterWorktreeSpaceDialog
          environmentId={reviewing}
          machine={several ? labelOf(reviewing) : null}
          onClose={() => setReviewing(null)}
          onUnavailable={() => setReviewing(null)}
        />
      ) : null}
    </SettingsSection>
  );
}

function WorktreeSpaceRow({
  row,
  machine: { environmentId, measuredAt, worktrees: listed },
  label,
  onReview,
}: {
  readonly row: Partial<ReturnType<ReturnType<typeof useSearchableSetting>>>;
  readonly machine: MachineWorktreeSpace;
  /** Named only when several machines are connected. */
  readonly label: string | null;
  readonly onReview: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const removals = useWorktreeRemovals(environmentId);
  const worktrees = worktreesLeft(listed, removals);
  const size = formatBytes(worktreeSpaceBytes(worktrees));
  const progress = worktreeProgressText(removals, m);
  // What was kept, or is still being deleted, can be read with nothing left to pick.
  const quiet = removals.kept.length === 0 && progress === null && removals.unanswered.length === 0;
  return (
    <SettingsRow
      {...row}
      title={label ?? gt`Review unused worktrees`}
      description={
        progress ??
        (measuredAt === null
          ? gt`Not measured yet. Matter looks about once a day, in the background.`
          : worktrees.length === 0
            ? gt`No unused worktrees.`
            : gt`${plural(
                { count: worktrees.length },
                {
                  one: part`${{ count: worktrees.length }} worktree holds ${{ size }}. Nothing is deleted until you pick it.`,
                  other: part`${{ count: worktrees.length }} worktrees hold ${{ size }}. Nothing is deleted until you pick it.`,
                },
              )}`)
      }
      control={
        <Button
          variant="outline"
          size="sm"
          disabled={worktrees.length === 0 && quiet}
          aria-label={
            label === null
              ? gt`Review unused worktrees`
              : gt`Review unused worktrees on ${{ machine: label }}`
          }
          onClick={onReview}
        >
          {gt`Review`}
        </Button>
      }
    />
  );
}
