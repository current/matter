import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  uncommittedFilesIn,
  worktreeCanBeDeleted,
  worktreeFreesText,
  worktreeGroups,
  worktreeHolds,
  worktreeLossText,
  worktreeRemoveAnswer,
  worktreeRemovePath,
  worktreeRemoveProblem,
  worktreeReviewChat,
  worktreeSpaceBytes,
} from "@t3tools/client-runtime/matter/worktree-space";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  EnvironmentId,
  MATTER_WORKTREE_UNUSED_DAYS,
  type MatterUnusedWorktree,
  type MatterWorktreeSpaceResponse,
} from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { use, useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { matterBotsRequestWithStatus } from "../api/matterBots";
import { useMachinesJson } from "../api/matterHttp";
import { prepareHomeDraft } from "../composer/carriedDrafts";
import { openNewChat } from "../composer/newChatFocus";
import type { SettingsStackParamList } from "../navigation/matterRoutes";
import { MChecklistRow } from "../settings/kit/MSettingsRows";
import type { SettingsTarget } from "../../../settings/settings-environment-filter";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { ShellChromeContext } from "../navigation/shellChrome";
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

interface KeptBranch {
  readonly branch: string;
  readonly projectTitle: string;
}

/** One machine's unused worktrees with nothing picked; deletes the ones the person picks. */
export function UnusedWorktreesScreen(
  props: NativeStackScreenProps<SettingsStackParamList, "UnusedWorktrees">,
) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(props.route.params.environmentId);
  const [reloadKey, setReloadKey] = useState(0);
  const { loading, machines } = useMachinesJson<MatterWorktreeSpaceResponse>(PATH, reloadKey);
  const report = machines.find((machine) => machine.environmentId === environmentId)?.value;
  const worktrees = report?.worktrees ?? [];
  const chrome = use(ShellChromeContext);
  const m = useMessages();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [problems, setProblems] = useState<ReadonlyMap<string, string>>(new Map());
  const [keptBranches, setKeptBranches] = useState<ReadonlyArray<KeptBranch>>([]);
  const chosen = worktrees.filter((worktree) => picked.has(worktree.path));
  const { clean, holding } = worktreeGroups(worktrees);
  const cleanPaths = clean.filter(worktreeCanBeDeleted).map((worktree) => worktree.path);
  const cleanPicked = cleanPaths.length > 0 && cleanPaths.every((path) => picked.has(path));
  const review = worktreeReviewChat(holding);

  const pick = (paths: ReadonlyArray<string>, checked: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const path of paths) {
        if (checked) next.add(path);
        else next.delete(path);
      }
      return next;
    });

  const deleteChosen = async (keepFiles: boolean) => {
    setDeleting(true);
    const found = new Map<string, string>();
    const branches: Array<KeptBranch> = [];
    for (const worktree of chosen) {
      const { path, uncommittedFiles, unpushedCommits } = worktree;
      const response = await matterBotsRequestWithStatus(environmentId, {
        method: "POST",
        path: worktreeRemovePath(worktree, keepFiles),
        body: { path, uncommittedFiles, unpushedCommits },
        timeoutMs: DELETE_TIMEOUT_MS,
      }).catch(() => null);
      const answer = worktreeRemoveAnswer(response?.ok === true, response?.body);
      if (answer.problem !== null) found.set(path, answer.problem);
      if (answer.keptBranch !== null)
        branches.push({ branch: answer.keptBranch, projectTitle: worktree.projectTitle });
    }
    setProblems(found);
    setKeptBranches(branches);
    setPicked(new Set());
    setDeleting(false);
    setReloadKey((key) => key + 1);
  };

  const confirm = () => {
    const uncommitted = uncommittedFilesIn(chosen);
    const title = gt`${plural(
      { count: chosen.length },
      {
        one: part`Delete ${{ count: chosen.length }} Worktree?`,
        other: part`Delete ${{ count: chosen.length }} Worktrees?`,
      },
    )}`;
    if (uncommitted === 0 || report?.keepsFiles !== true) {
      void Dialog.confirm({
        title,
        message: worktreeLossText(uncommitted, m),
        cancelText: gt`Cancel`,
        confirmText: gt`Delete`,
        destructive: true,
        onConfirm: () => void deleteChosen(false),
      });
      return;
    }
    Dialog.alert(
      title,
      gt`${plural(
        { count: uncommitted },
        {
          one: part`${{ count: uncommitted }} uncommitted file can be kept on a new branch, which a new chat can start from. Files Git ignores, such as .env, are deleted for good. Branches and commits stay.`,
          other: part`${{ count: uncommitted }} uncommitted files can be kept on a new branch for each worktree, which a new chat can start from. Files Git ignores, such as .env, are deleted for good. Branches and commits stay.`,
        },
      )}`,
      [
        { text: gt`Keep Files and Delete`, onPress: () => void deleteChosen(true) },
        {
          text: gt`Delete Files Too`,
          style: "destructive",
          onPress: () => void deleteChosen(false),
        },
        { text: gt`Cancel`, style: "cancel" },
      ],
    );
  };

  const askAgent = () => {
    if (chrome === null || review === null) return;
    if (prepareHomeDraft({ environmentId, projectId: review.projectId }, review.prompt))
      openNewChat(chrome);
  };

  const kept =
    keptBranches.length === 0 ? null : (
      <MSection
        header={gt`Uncommitted Files Kept`}
        footer={gt`The files are on these new branches. A new chat can start from one.`}
      >
        {keptBranches.map(({ branch, projectTitle }) => (
          <MRow key={`${projectTitle} ${branch}`} title={branch} subtitle={projectTitle} />
        ))}
      </MSection>
    );
  const rows = (group: ReadonlyArray<MatterUnusedWorktree>) =>
    group.map((worktree) => (
      <WorktreeRow
        key={worktree.path}
        worktree={worktree}
        checked={picked.has(worktree.path)}
        disabled={deleting}
        problem={problems.get(worktree.path) ?? null}
        onToggle={(checked) => pick([worktree.path], checked)}
      />
    ));

  if (worktrees.length === 0) {
    return (
      <MGroupedScreen>
        {kept}
        {loading ? (
          <MSection>
            <MRow title={gt`Loading…`} accessory="spinner" />
          </MSection>
        ) : kept === null ? (
          <MEmptyState symbol="internaldrive" title={gt`No Unused Worktrees`} />
        ) : null}
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      {kept}
      {clean.length > 0 ? (
        <MSection
          header={gt`No Uncommitted Files · ${{ size: worktreeFreesText(clean, report, m) }}`}
          footer={gt`No chat has used these for ${{ days: MATTER_WORKTREE_UNUSED_DAYS }} days. Deleting one removes its folder. Its branch and commits stay.`}
        >
          {cleanPaths.length > 0 ? (
            <MRow
              action
              title={cleanPicked ? gt`Select None` : gt`Select All`}
              accessory="none"
              disabled={deleting}
              onPress={() => pick(cleanPaths, !cleanPicked)}
            />
          ) : null}
          {rows(clean)}
        </MSection>
      ) : null}
      {holding.length > 0 ? (
        <MSection
          header={gt`With Uncommitted Files · ${{ size: worktreeFreesText(holding, report, m) }}`}
          footer={
            review === null || chrome === null
              ? undefined
              : gt`Ask an Agent opens a new chat with a message ready to send. It asks what these files are and which are worth keeping, and to change nothing.`
          }
        >
          {rows(holding)}
          {review === null || chrome === null ? null : (
            <MRow
              action
              title={gt`Ask an Agent`}
              accessory="none"
              disabled={deleting}
              onPress={askAgent}
            />
          )}
        </MSection>
      ) : null}
      <MSection>
        {deleting ? (
          <MRow title={gt`Deleting…`} accessory="spinner" />
        ) : (
          <MRow
            destructive
            title={
              chosen.length === 0
                ? gt`Delete`
                : gt`Delete ${{ count: chosen.length }} (${{ size: worktreeFreesText(chosen, report, m) }})`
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
  readonly problem: string | null;
  readonly onToggle: (checked: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { branch, bytes, lastUsedAt, projectTitle, threadTitle } = props.worktree;
  const [now] = useState(Date.now);
  const where = branch ?? gt`No branch`;
  const { lost, names, stays } = worktreeHolds(props.worktree, m);
  const size = bytes === null ? gt`Size unknown` : formatBytes(bytes);
  return (
    <MChecklistRow
      title={threadTitle ?? where}
      subtitle={[
        [size, gt`Used ${{ when: formatRelativeTimeLabel(lastUsedAt, m, now) }}`].join(" · "),
        [projectTitle, threadTitle === null ? gt`Chat deleted` : where].join(" · "),
        ...(stays === null ? [] : [stays]),
        ...(props.problem === null ? [] : [worktreeRemoveProblem(props.problem, m)]),
      ].join("\n")}
      caution={lost !== null && names !== null ? `${lost} · ${names}` : lost}
      checked={props.checked}
      disabled={props.disabled || !worktreeCanBeDeleted(props.worktree)}
      onToggle={props.onToggle}
    />
  );
}
