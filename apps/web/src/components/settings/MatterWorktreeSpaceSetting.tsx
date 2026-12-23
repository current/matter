import { worktreeSpaceBytes } from "@t3tools/client-runtime/matter/worktree-space";
import type { EnvironmentId } from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react";
import { useState } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { MatterWorktreeSpaceDialog } from "../matter/worktreeSpace/MatterWorktreeSpaceNotice";
import { useWorktreeSpace } from "../matter/worktreeSpace/matterWorktreeSpaceStore";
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
  if (machines.length === 0) return null;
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
              <Button
                variant="outline"
                size="sm"
                disabled={worktrees.length === 0}
                aria-label={
                  several
                    ? gt`Review unused worktrees on ${{ machine: labelOf(environmentId) }}`
                    : gt`Review unused worktrees`
                }
                onClick={() => setReviewing(environmentId)}
              >
                {gt`Review`}
              </Button>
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
