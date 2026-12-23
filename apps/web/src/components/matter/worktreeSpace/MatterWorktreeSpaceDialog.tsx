import {
  uncommittedFilesIn,
  worktreeSpaceBytes,
} from "@t3tools/client-runtime/matter/worktree-space";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  type EnvironmentId,
  MATTER_WORKTREE_UNUSED_DAYS,
  type MatterUnusedWorktree,
  type MatterWorktreeRemoveErrorCode,
} from "@t3tools/contracts";
import { part, plural, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { formatBytes } from "../../../lib/formatBytes";
import { useOpenAfterMount } from "../../../lib/matterOnDemand";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { readWorktreeSpace, removeWorktree, useWorktreeSpace } from "./matterWorktreeSpaceStore";

/** Lists one machine's unused worktrees with nothing picked, and deletes the ones the person picks. */
export function MatterWorktreeSpaceDialog({
  environmentId,
  machine,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  /** Named only when several machines are connected. */
  readonly machine: string | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [closing, setClosing] = useState(false);
  const open = useOpenAfterMount(!closing);
  const [report] = useWorktreeSpace([environmentId]);
  const worktrees = report?.worktrees ?? [];
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [kept, setKept] = useState<ReadonlyMap<string, MatterWorktreeRemoveErrorCode>>(new Map());
  const chosen = worktrees.filter((worktree) => picked.has(worktree.path));
  const lost = uncommittedFilesIn(chosen);

  const deleteChosen = async () => {
    setConfirming(false);
    if (report === undefined) return;
    const problems = new Map<string, MatterWorktreeRemoveErrorCode>();
    for (const worktree of chosen) {
      setDeleting(worktree.path);
      const problem = await removeWorktree(report.config, worktree);
      if (problem !== null) problems.set(worktree.path, problem);
    }
    await readWorktreeSpace(environmentId, report.config);
    setKept(problems);
    setPicked(new Set());
    setDeleting(null);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && deleting === null) setClosing(true);
      }}
      onOpenChangeComplete={(next) => {
        if (!next && closing) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Unused worktrees`}</DialogTitle>
          <DialogDescription>
            {machine === null
              ? gt`No chat has used these for ${{ days: MATTER_WORKTREE_UNUSED_DAYS }} days. Pick the ones to delete.`
              : gt`No chat on ${{ machine }} has used these for ${{ days: MATTER_WORKTREE_UNUSED_DAYS }} days. Pick the ones to delete.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {worktrees.length === 0 ? (
            <p className="text-sm text-muted-foreground">{gt`No unused worktrees.`}</p>
          ) : (
            <div
              data-mns-list=""
              className="divide-y divide-border/60 rounded-lg border border-input bg-muted/25"
            >
              {worktrees.map((worktree) => (
                <WorktreeRow
                  key={worktree.path}
                  worktree={worktree}
                  checked={picked.has(worktree.path)}
                  disabled={deleting !== null}
                  deleting={deleting === worktree.path}
                  problem={kept.get(worktree.path) ?? null}
                  onCheckedChange={(checked) =>
                    setPicked((current) => {
                      const next = new Set(current);
                      if (checked) next.add(worktree.path);
                      else next.delete(worktree.path);
                      return next;
                    })
                  }
                />
              ))}
            </div>
          )}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            data-mns-cancel=""
            variant="outline"
            disabled={deleting !== null}
            onClick={() => setClosing(true)}
          >
            {gt`Close`}
          </Button>
          {worktrees.length > 0 ? (
            <Button
              variant="destructive"
              disabled={chosen.length === 0 || deleting !== null}
              onClick={() => setConfirming(true)}
            >
              {deleting !== null
                ? gt`Deleting…`
                : chosen.length === 0
                  ? gt`Delete`
                  : gt`Delete ${{ count: chosen.length }} (${{ size: formatBytes(worktreeSpaceBytes(chosen)) }})`}
            </Button>
          ) : null}
        </DialogFooter>
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {gt`${plural(
                  { count: chosen.length },
                  {
                    one: part`Delete ${{ count: chosen.length }} worktree?`,
                    other: part`Delete ${{ count: chosen.length }} worktrees?`,
                  },
                )}`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {lost > 0
                  ? gt`${plural(
                      { count: lost },
                      {
                        one: part`${{ count: lost }} uncommitted file is deleted for good, and so are files Git ignores, such as .env. Branches and commits stay.`,
                        other: part`${{ count: lost }} uncommitted files are deleted for good, and so are files Git ignores, such as .env. Branches and commits stay.`,
                      },
                    )}`
                  : gt`Files Git ignores, such as .env, are deleted for good. Branches and commits stay.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose data-mns-cancel="" render={<Button variant="outline" />}>
                {gt`Cancel`}
              </AlertDialogClose>
              <Button variant="destructive" onClick={() => void deleteChosen()}>
                {gt`Delete`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </DialogPopup>
    </Dialog>
  );
}

function WorktreeRow({
  worktree,
  checked,
  disabled,
  deleting,
  problem,
  onCheckedChange,
}: {
  readonly worktree: MatterUnusedWorktree;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly deleting: boolean;
  readonly problem: MatterWorktreeRemoveErrorCode | null;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { branch, uncommittedFiles, unpushedCommits } = worktree;
  const where = branch ?? gt`No branch`;
  const holds = [
    uncommittedFiles > 0
      ? gt`${plural(
          { count: uncommittedFiles },
          {
            one: part`${{ count: uncommittedFiles }} uncommitted file`,
            other: part`${{ count: uncommittedFiles }} uncommitted files`,
          },
        )}`
      : null,
    unpushedCommits > 0
      ? gt`${plural(
          { count: unpushedCommits },
          {
            one: part`${{ count: unpushedCommits }} unpushed commit`,
            other: part`${{ count: unpushedCommits }} unpushed commits`,
          },
        )}`
      : null,
  ].filter((entry) => entry !== null);
  const problems: Record<MatterWorktreeRemoveErrorCode, string> = {
    not_found: gt`Not deleted: it is no longer where it was.`,
    in_use: gt`Not deleted: a chat or terminal uses it again.`,
    changed: gt`Not deleted: it holds newer work than was shown here.`,
    holds_more: gt`Not deleted: it holds a repository or commits that would be lost.`,
    failed: gt`Couldn't delete it. Try again.`,
  };
  return (
    <label
      data-mns-list-row=""
      className="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40"
    >
      <Checkbox
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onCheckedChange(next === true)}
      />
      <span className="min-w-0 flex-1 text-xs">
        <span className="block truncate font-medium text-foreground">
          {worktree.threadTitle ?? where}
        </span>
        <span className="block truncate leading-snug text-muted-foreground">
          {worktree.projectTitle}
          {" · "}
          {worktree.threadTitle === null ? gt`Chat deleted` : where}
          {" · "}
          {gt`Used ${{ when: formatRelativeTimeLabel(worktree.lastUsedAt, m) }}`}
        </span>
        <span
          className={
            holds.length > 0
              ? "block leading-snug text-warning-foreground"
              : "block leading-snug text-muted-foreground"
          }
        >
          {holds.length > 0 ? holds.join(" · ") : gt`No uncommitted or unpushed work`}
        </span>
        {problem !== null ? (
          <span role="alert" className="block leading-snug text-destructive-foreground">
            {problems[problem]}
          </span>
        ) : null}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
        {deleting
          ? gt`Deleting…`
          : worktree.bytes === null
            ? gt`Size unknown`
            : formatBytes(worktree.bytes)}
      </span>
    </label>
  );
}
