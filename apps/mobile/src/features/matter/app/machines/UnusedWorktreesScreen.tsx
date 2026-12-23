import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  uncommittedFilesIn,
  worktreeRemoveProblem,
  worktreeSpaceBytes,
} from "@t3tools/client-runtime/matter/worktree-space";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  EnvironmentId,
  MATTER_WORKTREE_UNUSED_DAYS,
  type MatterUnusedWorktree,
  type MatterWorktreeRemoveErrorCode,
  type MatterWorktreeSpaceResponse,
} from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { matterBotsRequestWithStatus } from "../api/matterBots";
import { useMachinesJson } from "../api/matterHttp";
import type { SettingsStackParamList } from "../navigation/matterRoutes";
import { MChecklistRow } from "../settings/kit/MSettingsRows";
import type { SettingsTarget } from "../../../settings/settings-environment-filter";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";

const PATH = "/api/mattr/worktree-space";
/** Deleting a large checkout takes far longer than an ordinary answer. */
const DELETE_TIMEOUT_MS = 10 * 60_000;

/** What unused worktrees hold on each machine that has measured them, with the list to review. */
export function UnusedWorktreesSection(props: { readonly targets: readonly SettingsTarget[] }) {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const { machines } = useMachinesJson<MatterWorktreeSpaceResponse>(PATH, 0);
  const shown = machines.filter(
    ({ environmentId, value }) =>
      Array.isArray(value.worktrees) &&
      props.targets.some((target) => target.environmentId === environmentId),
  );
  if (shown.length === 0) return null;
  return (
    <MSection
      header={gt`Unused Worktrees`}
      footer={gt`Matter measures these about once a day. Nothing is deleted until you pick it.`}
    >
      {shown.map(({ environmentId, label, value }) => (
        <MRow
          key={environmentId}
          title={label}
          value={
            value.measuredAt === null
              ? gt`Not Measured Yet`
              : value.worktrees.length === 0
                ? gt`None`
                : formatBytes(worktreeSpaceBytes(value.worktrees))
          }
          {...(value.worktrees.length === 0
            ? {}
            : { onPress: () => navigation.navigate("UnusedWorktrees", { environmentId }) })}
        />
      ))}
    </MSection>
  );
}

/** One machine's unused worktrees with nothing picked; deletes the ones the person picks. */
export function UnusedWorktreesScreen(
  props: NativeStackScreenProps<SettingsStackParamList, "UnusedWorktrees">,
) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(props.route.params.environmentId);
  const [reloadKey, setReloadKey] = useState(0);
  const { loading, machines } = useMachinesJson<MatterWorktreeSpaceResponse>(PATH, reloadKey);
  const worktrees =
    machines.find((machine) => machine.environmentId === environmentId)?.value.worktrees ?? [];
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [kept, setKept] = useState<ReadonlyMap<string, MatterWorktreeRemoveErrorCode>>(new Map());
  const chosen = worktrees.filter((worktree) => picked.has(worktree.path));

  const deleteChosen = async () => {
    setDeleting(true);
    const problems = new Map<string, MatterWorktreeRemoveErrorCode>();
    for (const { path, uncommittedFiles, unpushedCommits } of chosen) {
      const answer = await matterBotsRequestWithStatus(environmentId, {
        method: "POST",
        path: `${PATH}/remove`,
        body: { path, uncommittedFiles, unpushedCommits },
        timeoutMs: DELETE_TIMEOUT_MS,
      }).catch(() => null);
      if (answer?.ok === true) continue;
      const code = (answer?.body as { readonly error?: string } | null | undefined)?.error;
      problems.set(path, worktreeRemoveProblem(code));
    }
    setKept(problems);
    setPicked(new Set());
    setDeleting(false);
    setReloadKey((key) => key + 1);
  };

  const confirm = () => {
    const lost = uncommittedFilesIn(chosen);
    Dialog.confirm({
      title: gt`${plural(
        { count: chosen.length },
        {
          one: part`Delete ${{ count: chosen.length }} Worktree?`,
          other: part`Delete ${{ count: chosen.length }} Worktrees?`,
        },
      )}`,
      message:
        lost > 0
          ? gt`${plural(
              { count: lost },
              {
                one: part`${{ count: lost }} uncommitted file is deleted for good, and so are files Git ignores, such as .env. Branches and commits stay.`,
                other: part`${{ count: lost }} uncommitted files are deleted for good, and so are files Git ignores, such as .env. Branches and commits stay.`,
              },
            )}`
          : gt`Files Git ignores, such as .env, are deleted for good. Branches and commits stay.`,
      cancelText: gt`Cancel`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => void deleteChosen(),
    });
  };

  if (worktrees.length === 0) {
    return (
      <MGroupedScreen>
        {loading ? (
          <MSection>
            <MRow title={gt`Loading…`} accessory="spinner" />
          </MSection>
        ) : (
          <MEmptyState symbol="internaldrive" title={gt`No Unused Worktrees`} />
        )}
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <MSection
        footer={gt`No chat has used these for ${{ days: MATTER_WORKTREE_UNUSED_DAYS }} days. Pick the ones to delete.`}
      >
        {worktrees.map((worktree) => (
          <WorktreeRow
            key={worktree.path}
            worktree={worktree}
            checked={picked.has(worktree.path)}
            disabled={deleting}
            problem={kept.get(worktree.path) ?? null}
            onToggle={(checked) =>
              setPicked((current) => {
                const next = new Set(current);
                if (checked) next.add(worktree.path);
                else next.delete(worktree.path);
                return next;
              })
            }
          />
        ))}
      </MSection>
      <MSection>
        {deleting ? (
          <MRow title={gt`Deleting…`} accessory="spinner" />
        ) : (
          <MRow
            destructive
            title={
              chosen.length === 0
                ? gt`Delete`
                : gt`Delete ${{ count: chosen.length }} (${{ size: formatBytes(worktreeSpaceBytes(chosen)) }})`
            }
            accessory="none"
            disabled={chosen.length === 0}
            onPress={confirm}
          />
        )}
      </MSection>
    </MGroupedScreen>
  );
}

function WorktreeRow(props: {
  readonly worktree: MatterUnusedWorktree;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly problem: MatterWorktreeRemoveErrorCode | null;
  readonly onToggle: (checked: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const {
    branch,
    bytes,
    lastUsedAt,
    projectTitle,
    threadTitle,
    uncommittedFiles,
    unpushedCommits,
  } = props.worktree;
  const [now] = useState(Date.now);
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
  const size = bytes === null ? gt`Size unknown` : formatBytes(bytes);
  return (
    <MChecklistRow
      title={threadTitle ?? where}
      subtitle={[
        [size, gt`Used ${{ when: formatRelativeTimeLabel(lastUsedAt, m, now) }}`].join(" · "),
        [projectTitle, threadTitle === null ? gt`Chat deleted` : where].join(" · "),
        holds.length > 0 ? holds.join(" · ") : gt`No uncommitted or unpushed work`,
        ...(props.problem === null ? [] : [problems[props.problem]]),
      ].join("\n")}
      checked={props.checked}
      disabled={props.disabled}
      onToggle={props.onToggle}
    />
  );
}
