import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  type KeptWorktreeBranch,
  uncommittedFilesIn,
  worktreeCanBeDeleted,
  worktreeFreesText,
  worktreeGroups,
  worktreeHolds,
  worktreeLossText,
  worktreeOutcomeLines,
  worktreeProgressText,
  worktreeRemovalState,
  worktreeRemoveProblem,
  worktreeReviewChat,
  worktreesLeft,
} from "@t3tools/client-runtime/matter/worktree-space";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_WORKTREE_UNUSED_DAYS,
  type MatterUnusedWorktree,
} from "@t3tools/contracts/matterWorktreeSpace";
import { part, plural, useGT, useMessages } from "gt-react";
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";

import { useNewThreadHandler } from "../../../hooks/useHandleNewThread";
import { formatBytes } from "../../../lib/formatBytes";
import { useOpenAfterMount } from "../../../lib/matterOnDemand";
import { cn } from "../../../lib/utils";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../ui/alert";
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
import {
  deleteWorktrees,
  useWorktreeRemovals,
  useWorktreeSpace,
  worktreeRemovals,
} from "./matterWorktreeSpaceStore";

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
  const removals = useWorktreeRemovals(environmentId);
  const worktrees = worktreesLeft(report?.worktrees ?? [], removals);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [keepFiles, setKeepFiles] = useState(true);
  const openNewThread = useNewThreadHandler();
  const progress = worktreeProgressText(removals, m);
  const deleting = progress !== null;
  const stateOf = ({ path }: MatterUnusedWorktree) => worktreeRemovalState(removals, report, path);
  const chosen = worktrees.filter(
    (worktree) => picked.has(worktree.path) && !stateOf(worktree).held,
  );
  const uncommitted = uncommittedFilesIn(chosen);
  const canKeep = report?.keepsFiles === true && uncommitted > 0;
  const { safe, check } = worktreeGroups(worktrees);
  const checkFrees = check.filter(worktreeCanBeDeleted);
  const safePaths = safe
    .filter((worktree) => !stateOf(worktree).held)
    .map((worktree) => worktree.path);
  const safePicked = safePaths.length > 0 && safePaths.every((path) => picked.has(path));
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

  const deleteChosen = () => {
    setConfirming(false);
    if (report === undefined) return;
    setPicked(new Set());
    void deleteWorktrees(environmentId, report.config, chosen, canKeep && keepFiles);
  };
  const outcome = worktreeOutcomeLines(removals, report, m);
  const result = useRef<HTMLDivElement>(null);
  const wasDeleting = useRef(deleting);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows the result as a deletion ends; focus reads it out, and the Delete button that had it is off
  useEffect(() => {
    if (wasDeleting.current && !deleting) {
      result.current?.closest('[data-slot="scroll-area-viewport"]')?.scrollTo({ top: 0 });
      result.current?.focus({ preventScroll: true });
    }
    wasDeleting.current = deleting;
  }, [deleting]);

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
        checked={(picked.has(worktree.path) && !deleting) || stateOf(worktree).queued}
        disabled={deleting || stateOf(worktree).held}
        deleting={stateOf(worktree).deleting}
        problem={stateOf(worktree).problem}
        onCheckedChange={(checked) => pick([worktree.path], checked)}
      />
    ));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setClosing(true);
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
            {outcome.length > 0 || removals.kept.length > 0 ? (
              <OutcomeNote
                ref={result}
                lines={outcome}
                kept={removals.kept}
                onDismiss={() => worktreeRemovals.dismiss(environmentId)}
              />
            ) : null}
            {worktrees.length === 0 && !deleting ? (
              <p className="text-sm text-muted-foreground">
                {report === undefined ? gt`Not connected` : gt`No unused worktrees.`}
              </p>
            ) : null}
            {safe.length > 0 ? (
              <WorktreeGroup
                title={gt`Safe to delete`}
                size={worktreeFreesText(safe, report, m)}
                action={
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={deleting || safePaths.length === 0}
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
                size={checkFrees.length === 0 ? null : worktreeFreesText(checkFrees, report, m)}
                action={
                  review !== null ? (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={deleting}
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
          <Button variant="outline" onClick={() => setClosing(true)}>
            {gt`Close`}
          </Button>
          {worktrees.length > 0 || deleting ? (
            <Button
              variant="destructive"
              disabled={chosen.length === 0 || deleting}
              onClick={() => {
                setKeepFiles(true);
                setConfirming(true);
              }}
            >
              {progress ??
                (chosen.length === 0
                  ? gt`Delete`
                  : gt`Delete ${{ count: chosen.length }} (${{ size: worktreeFreesText(chosen, report, m) }})`)}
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
              <Button variant="destructive" onClick={deleteChosen}>
                {gt`Delete`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </DialogPopup>
    </Dialog>
  );
}

/** Says what went, and where every file kept since the window opened is now. */
function OutcomeNote({
  ref,
  lines,
  kept,
  onDismiss,
}: {
  readonly ref: Ref<HTMLDivElement>;
  readonly lines: ReturnType<typeof worktreeOutcomeLines>;
  readonly kept: ReadonlyArray<KeptWorktreeBranch>;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const [first, ...rest] = lines;
  const trouble = lines.some((line) => line.trouble);
  return (
    <Alert
      ref={ref}
      role="status"
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      variant={trouble ? "warning" : "success"}
    >
      <AlertTitle id={`${id}-title`}>{first?.text ?? gt`Uncommitted files kept`}</AlertTitle>
      {rest.length > 0 || kept.length > 0 ? (
        <AlertDescription id={`${id}-text`}>
          <div>
            {rest.map(({ text }) => (
              <p key={text}>{text}</p>
            ))}
            {kept.length > 0 ? (
              <>
                {first !== undefined ? <p>{gt`Uncommitted files are on these branches:`}</p> : null}
                <ul className="select-text">
                  {kept.map(({ branch, projectTitle }) => (
                    <li key={`${projectTitle} ${branch}`} className="wrap-anywhere">
                      <code className="text-foreground">{branch}</code>
                      {" · "}
                      {projectTitle}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        </AlertDescription>
      ) : null}
      <AlertAction>
        <Button variant="outline" size="xs" onClick={onDismiss}>
          {gt`Dismiss`}
        </Button>
      </AlertAction>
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
  readonly size: string | null;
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
        <span className={cn("block truncate font-medium", deletable && "text-foreground")}>
          {worktree.threadTitle ?? where}
        </span>
        <span className="block truncate leading-snug text-muted-foreground">
          {worktree.projectTitle}
          {" · "}
          {worktree.threadTitle === null ? gt`Chat deleted` : where}
          {" · "}
          {gt`Used ${{ when: formatRelativeTimeLabel(worktree.lastUsedAt, m) }}`}
        </span>
        {lost !== null ? (
          <span className="block leading-snug text-muted-foreground">
            <span className="text-warning-foreground">{lost}</span>
            {names !== null ? ` · ${names}` : null}
          </span>
        ) : null}
        {stays !== null ? (
          <span className="block leading-snug text-muted-foreground">{stays}</span>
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
