import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  uncommittedFilesIn,
  worktreeCanBeDeleted,
  worktreeFreesText,
  worktreeGroups,
  worktreeHolds,
  worktreeLossText,
  worktreeRemoveProblem,
  worktreeReviewChat,
} from "@t3tools/client-runtime/matter/worktree-space";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  type EnvironmentId,
  MATTER_WORKTREE_UNUSED_DAYS,
  type MatterUnusedWorktree,
} from "@t3tools/contracts";
import { part, plural, useGT, useMessages } from "gt-react";
import { Fragment, useId, useState, type ReactNode } from "react";

import { useNewThreadHandler } from "../../../hooks/useHandleNewThread";
import { formatBytes } from "../../../lib/formatBytes";
import { useOpenAfterMount } from "../../../lib/matterOnDemand";
import { Alert, AlertDescription, AlertTitle } from "../../ui/alert";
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

interface Outcome {
  readonly deleted: number;
  readonly freed: string;
  readonly kept: ReadonlyArray<{ readonly branch: string; readonly projectTitle: string }>;
  readonly problems: ReadonlyMap<string, string>;
}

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
  const m = useMessages();
  const [closing, setClosing] = useState(false);
  const open = useOpenAfterMount(!closing);
  const [report] = useWorktreeSpace([environmentId]);
  const worktrees = report?.worktrees ?? [];
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [keepFiles, setKeepFiles] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const openNewThread = useNewThreadHandler();
  const chosen = worktrees.filter((worktree) => picked.has(worktree.path));
  const uncommitted = uncommittedFilesIn(chosen);
  const canKeep = report?.keepsFiles === true && uncommitted > 0;
  const { safe, check } = worktreeGroups(worktrees);
  const safePaths = safe.map((worktree) => worktree.path);
  const safePicked = safePaths.every((path) => picked.has(path));
  const review = worktreeReviewChat(check);

  const pick = (paths: ReadonlyArray<string>, checked: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const path of paths) {
        if (checked) next.add(path);
        else next.delete(path);
      }
      return next;
    });

  const deleteChosen = async () => {
    setConfirming(false);
    if (report === undefined) return;
    const problems = new Map<string, string>();
    const kept: Array<Outcome["kept"][number]> = [];
    const deleted: Array<MatterUnusedWorktree> = [];
    for (const worktree of chosen) {
      setDeleting(worktree.path);
      const answer = await removeWorktree(report.config, worktree, canKeep && keepFiles);
      if (answer.problem === null) deleted.push(worktree);
      else problems.set(worktree.path, answer.problem);
      if (answer.keptBranch !== null)
        kept.push({ branch: answer.keptBranch, projectTitle: worktree.projectTitle });
    }
    await readWorktreeSpace(environmentId, report.config);
    setOutcome({
      deleted: deleted.length,
      freed: worktreeFreesText(deleted, report, m),
      kept,
      problems,
    });
    setPicked(new Set());
    setDeleting(null);
  };

  const askAgent = async () => {
    if (review === null) return;
    // In the project's own checkout: a chat that only looks needs no worktree of its own.
    await openNewThread(scopeProjectRef(environmentId, review.projectId), {
      prompt: review.prompt,
      envMode: "local",
    });
    setClosing(true);
  };

  const rows = (group: ReadonlyArray<MatterUnusedWorktree>) =>
    group.map((worktree) => (
      <WorktreeRow
        key={worktree.path}
        worktree={worktree}
        checked={picked.has(worktree.path)}
        disabled={deleting !== null}
        deleting={deleting === worktree.path}
        problem={outcome?.problems.get(worktree.path) ?? null}
        onCheckedChange={(checked) => pick([worktree.path], checked)}
      />
    ));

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
              ? gt`No chat has used these for ${{ days: MATTER_WORKTREE_UNUSED_DAYS }} days. Deleting one removes its folder. Its branch and commits stay.`
              : gt`No chat on ${{ machine }} has used these for ${{ days: MATTER_WORKTREE_UNUSED_DAYS }} days. Deleting one removes its folder. Its branch and commits stay.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            {outcome !== null && (outcome.deleted > 0 || outcome.kept.length > 0) ? (
              <OutcomeNote outcome={outcome} />
            ) : null}
            {worktrees.length === 0 ? (
              <p className="text-sm text-muted-foreground">{gt`No unused worktrees.`}</p>
            ) : null}
            {safe.length > 0 ? (
              <WorktreeGroup
                title={gt`Safe to delete`}
                size={worktreeFreesText(safe, report, m)}
                action={
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={deleting !== null}
                    onClick={() => pick(safePaths, !safePicked)}
                  >
                    {safePicked ? gt`Select none` : gt`Select all`}
                  </Button>
                }
              >
                {rows(safe)}
              </WorktreeGroup>
            ) : null}
            {check.length > 0 ? (
              <WorktreeGroup
                title={gt({
                  context: "heading, worktrees to look at before deleting them",
                })`Check first`}
                size={worktreeFreesText(check, report, m)}
                action={
                  review !== null ? (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={deleting !== null}
                      onClick={() => void askAgent()}
                    >
                      {gt`Ask an agent`}
                    </Button>
                  ) : null
                }
              >
                {rows(check)}
              </WorktreeGroup>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" disabled={deleting !== null} onClick={() => setClosing(true)}>
            {gt`Close`}
          </Button>
          {worktrees.length > 0 ? (
            <Button
              variant="destructive"
              disabled={chosen.length === 0 || deleting !== null}
              onClick={() => {
                setKeepFiles(true);
                setConfirming(true);
              }}
            >
              {deleting !== null
                ? gt`Deleting…`
                : chosen.length === 0
                  ? gt`Delete`
                  : gt`Delete ${{ count: chosen.length }} (${{ size: worktreeFreesText(chosen, report, m) }})`}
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
                {worktreeLossText(canKeep && keepFiles ? 0 : uncommitted, m)}
              </AlertDialogDescription>
              {canKeep ? (
                <label className="mt-2 flex cursor-pointer items-start gap-3">
                  <Checkbox
                    className="mt-0.5"
                    checked={keepFiles}
                    onCheckedChange={(checked) => setKeepFiles(checked === true)}
                  />
                  <span className="min-w-0 text-left">
                    <span className="block text-sm font-medium text-foreground">
                      {gt`${plural(
                        { count: uncommitted },
                        {
                          one: part`Keep ${{ count: uncommitted }} uncommitted file`,
                          other: part`Keep ${{ count: uncommitted }} uncommitted files`,
                        },
                      )}`}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {gt`Saved on a new branch for each worktree. A new chat can start from it.`}
                    </span>
                  </span>
                </label>
              ) : null}
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>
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

/** Says what went, and where the files that were kept are now. */
function OutcomeNote({ outcome }: { readonly outcome: Outcome }) {
  const gt = useGT();
  const { deleted, freed, kept } = outcome;
  return (
    <Alert role="status" variant="success">
      <AlertTitle>
        {deleted === 0
          ? gt`Uncommitted files kept`
          : gt`${plural(
              { count: deleted },
              {
                one: part`Deleted ${{ count: deleted }} worktree (${{ size: freed }})`,
                other: part`Deleted ${{ count: deleted }} worktrees (${{ size: freed }})`,
              },
            )}`}
      </AlertTitle>
      {kept.length > 0 ? (
        <AlertDescription>
          <div>
            {deleted > 0 ? <p>{gt`Their uncommitted files are on these branches:`}</p> : null}
            <ul className="select-text">
              {kept.map(({ branch, projectTitle }) => (
                <li key={`${projectTitle} ${branch}`} className="wrap-anywhere">
                  <code className="text-foreground">{branch}</code>
                  {" · "}
                  {projectTitle}
                </li>
              ))}
            </ul>
          </div>
        </AlertDescription>
      ) : null}
    </Alert>
  );
}

function WorktreeGroup({
  title,
  size,
  action,
  children,
}: {
  readonly title: string;
  readonly size: string;
  readonly action: ReactNode;
  readonly children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId}>
      <div className="mb-1.5 flex min-h-7 items-center justify-between gap-3">
        <h3 id={titleId} className="text-sm font-medium text-foreground">
          {title}
          <span className="ml-2 font-normal text-muted-foreground tabular-nums">{size}</span>
        </h3>
        {action}
      </div>
      <div
        data-mns-list=""
        className="divide-y divide-border/60 rounded-lg border border-input bg-muted/25"
      >
        {children}
      </div>
    </section>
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
  readonly problem: string | null;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const where = worktree.branch ?? gt`No branch`;
  const { lost, names, stays } = worktreeHolds(worktree, m);
  const deletable = worktreeCanBeDeleted(worktree);
  const rest = [names, stays].filter((text) => text !== null);
  return (
    <label
      data-mns-list-row=""
      className="flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40"
    >
      <Checkbox
        className="mt-0.5"
        checked={checked}
        disabled={disabled || !deletable}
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
        {lost !== null || stays !== null ? (
          <span className="block leading-snug text-muted-foreground">
            {lost !== null ? <span className="text-warning-foreground">{lost}</span> : null}
            {rest.map((text, index) => (
              <Fragment key={text}>
                {lost !== null || index > 0 ? " · " : null}
                <span className="inline-block">{text}</span>
              </Fragment>
            ))}
          </span>
        ) : null}
        {problem !== null && deletable ? (
          <span role="alert" className="block leading-snug text-destructive-foreground">
            {worktreeRemoveProblem(problem, m)}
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
