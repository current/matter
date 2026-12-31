import type { VcsStatusResult } from "@t3tools/contracts/git";
import { changeRequestTerminologyFor } from "@t3tools/client-runtime/state/vcs";
import { mSource, msg, select } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import {
  buildMenuItems,
  getMenuActionDisabledReason,
  type GitActionMenuItem,
  type GitQuickAction,
  resolveQuickAction,
} from "../GitActionsControl.logic";
import { changeRequestTermKind } from "../pullRequest/changeRequestTerm";

/** What More asks of the Git control once the Commit button has folded away. Its dialogs stay there. */
export interface MatterCommitMenuHandle {
  readonly run: (item: GitActionMenuItem) => void;
  readonly runPrimary: () => void;
  readonly publish: () => void;
}

/** Commit, Commit and push, Create pull request: upstream's items, which also take uncommitted work. */
export function buildMatterCommitMenuItems(
  gitStatus: VcsStatusResult | null,
  isBusy: boolean,
  hasPrimaryRemote: boolean,
  resolve: MessageResolver = mSource,
): GitActionMenuItem[] {
  const items = buildMenuItems(gitStatus, isBusy, hasPrimaryRemote, resolve);
  if (!gitStatus) return items;
  const hasChanges = gitStatus.hasWorkingTreeChanges;
  const canPushCommit =
    !isBusy && hasChanges && gitStatus.refName !== null && gitStatus.behindCount === 0;
  return items.map((item) => {
    if (item.id === "push") {
      // Commits that are already made only need the push.
      if (!hasChanges && !item.disabled) return item;
      return {
        ...item,
        label: resolve(msg("Commit and push")),
        disabled: !canPushCommit,
        action: "commit_push",
      };
    }
    if (item.id === "pr") {
      return {
        ...item,
        label: resolve(
          msg`Create ${select(
            { term: changeRequestTermKind(changeRequestTerminologyFor(gitStatus)) },
            {
              mr: "merge request",
              cr: "change request",
              other: "pull request",
            },
          )}`,
        ),
        ...(hasChanges ? { disabled: !canPushCommit, action: "commit_push_pr" as const } : {}),
      };
    }
    return item;
  });
}

export function getMatterCommitDisabledReason(
  input: Parameters<typeof getMenuActionDisabledReason>[0],
  resolve: MessageResolver = mSource,
): string | null {
  const { gitStatus } = input;
  // The commit this item would make first is what the pull request carries.
  return getMenuActionDisabledReason(
    input.item.id === "pr" && gitStatus?.hasWorkingTreeChanges
      ? { ...input, gitStatus: { ...gitStatus, aheadOfDefaultCount: 1 } }
      : input,
    resolve,
  );
}

/** The button itself: Commit, or the one step left (Push, Pull) once everything is committed. */
export function resolveMatterCommitAction(
  gitStatus: VcsStatusResult | null,
  isBusy: boolean,
  isDefaultRef: boolean,
  hasPrimaryRemote: boolean,
  resolve: MessageResolver = mSource,
): GitQuickAction {
  const commit = resolve(msg({ context: "verb, git action" })`Commit`);
  if (gitStatus?.hasWorkingTreeChanges && !isBusy) {
    return { label: commit, disabled: false, kind: "run_action", action: "commit" };
  }
  const quickAction = resolveQuickAction(
    gitStatus,
    isBusy,
    isDefaultRef,
    hasPrimaryRemote,
    resolve,
  );
  if (quickAction.kind === "run_pull") return quickAction;
  const items = buildMenuItems(gitStatus, isBusy, hasPrimaryRemote, resolve);
  const push = items.find((item) => item.id === "push" && !item.disabled);
  if (push) return { label: push.label, disabled: false, kind: "run_action", action: "push" };
  // Detached and diverged branches keep upstream's reason, which says what to do.
  const isClean =
    gitStatus !== null &&
    !isBusy &&
    gitStatus.refName !== null &&
    !(gitStatus.aheadCount > 0 && gitStatus.behindCount > 0);
  const hint = isClean ? resolve(msg("Nothing to commit.")) : quickAction.hint;
  return {
    label: commit,
    disabled: true,
    kind: "show_hint",
    ...(hint === undefined ? {} : { hint }),
  };
}
