import { worktreeSpaceBytes } from "@t3tools/client-runtime/matter/worktree-space";
import type { EnvironmentId } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";
import { useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { MatterWorktreeSpaceDialog } from "../matter/worktreeSpace/MatterWorktreeSpaceNotice";
import {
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
      {machines.map(({ environmentId, measuredAt, worktrees }, index) => {
        const size = formatBytes(worktreeSpaceBytes(worktrees));
        return (
          <SettingsRow
            key={environmentId}
            {...(index === 0 ? setting("storage-unused-worktrees") : {})}
            title={several ? labelOf(environmentId) : gt`Review unused worktrees`}
            description={
              measuredAt === null
                ? gt`Not measured yet. Matter looks about once a day, in the background.`
                : worktrees.length === 0
                  ? gt`No unused worktrees.`
                  : gt`${plural(
                      { count: worktrees.length },
                      {
                        one: part`${{ count: worktrees.length }} worktree holds ${{ size }}. Nothing is deleted until you pick it.`,
                        other: part`${{ count: worktrees.length }} worktrees hold ${{ size }}. Nothing is deleted until you pick it.`,
                      },
                    )}`
            }
            control={
              <ReviewButton
                environmentId={environmentId}
                empty={worktrees.length === 0}
                label={
                  several
                    ? gt`Review unused worktrees on ${{ machine: labelOf(environmentId) }}`
                    : gt`Review unused worktrees`
                }
                onReview={() => setReviewing(environmentId)}
              />
            }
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

function ReviewButton(props: {
  readonly environmentId: EnvironmentId;
  readonly empty: boolean;
  readonly label: string;
  readonly onReview: () => void;
}) {
  const gt = useGT();
  const { kept, queue, unanswered } = useWorktreeRemovals(props.environmentId);
  // What was kept, or is still being deleted, can be read with nothing left to pick.
  const quiet = kept.length === 0 && queue.length === 0 && unanswered.length === 0;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={props.empty && quiet}
      aria-label={props.label}
      onClick={props.onReview}
    >
      {gt`Review`}
    </Button>
  );
}
