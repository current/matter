import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  uncommittedFilesIn,
  worktreeCanBeDeleted,
  worktreeFreesText,
  worktreeGroups,
  worktreeHolds,
  worktreeLossText,
  worktreeOutcomeLines,
  worktreeProgressText,
  worktreeRemovalPending,
  worktreeRemovalState,
  worktreeRemoveAnswer,
  worktreeRemovePath,
  worktreeRemoveProblem,
  worktreeReviewChat,
  worktreeSpaceBytes,
  worktreesLeft,
} from "@t3tools/client-runtime/matter/worktree-space";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_WORKTREE_UNUSED_DAYS,
  type MatterUnusedWorktree,
  type MatterWorktreeSpaceResponse,
} from "@t3tools/contracts/matterWorktreeSpace";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { use, useEffect, useEffectEvent, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  StyleSheet,
  type ScrollView,
} from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useBarInset } from "../../../../components/ui/useBarInset";
import { matterBotsRequestWithStatus } from "../api/matterBots";
import { useMachinesJson } from "../api/matterHttp";
import { prepareHomeDraft } from "../composer/carriedDrafts";
import { openNewChat } from "../composer/newChatFocus";
import { useHomePermissionLimit } from "../composer/useHomePermissionLimit";
import type { SettingsStackParamList } from "../navigation/matterRoutes";
import { MChecklistRow } from "../settings/kit/MSettingsRows";
import type { SettingsTarget } from "../../../settings/settings-environment-filter";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { ShellChromeContext } from "../navigation/shellChrome";
import { GlassControl } from "../ui/GlassMaterial";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useMatterGlyphScale } from "../ui/tokens";
import { useMachineAway } from "./useMachineAway";
import {
  useWorktreeRemovalChanges,
  useWorktreeRemovals,
  worktreeRemovals,
} from "./worktreeRemovals";

const PATH = "/api/mattr/worktree-space";
/** Deleting a large checkout takes far longer than an ordinary answer. */
const DELETE_TIMEOUT_MS = 10 * 60_000;
/** How soon the list is asked again while a deletion's end is still to be learnt from it. */
const RECHECK_MS = 3_000;

/** What unused worktrees hold on each machine that has measured them, with the list to review. */
export function UnusedWorktreesSection(props: { readonly targets: readonly SettingsTarget[] }) {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const { machines } = useMachinesJson<MatterWorktreeSpaceResponse>(
    PATH,
    useWorktreeRemovalChanges(),
  );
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
        <MachineRow
          key={environmentId}
          environmentId={environmentId}
          label={label}
          report={value}
          onPress={() => navigation.navigate("UnusedWorktrees", { environmentId })}
        />
      ))}
    </MSection>
  );
}

function MachineRow(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly report: MatterWorktreeSpaceResponse;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { report } = props;
  const removals = useWorktreeRemovals(props.environmentId);
  const worktrees = worktreesLeft(report.worktrees, removals);
  const progress = worktreeProgressText(removals, m);
  // Kept branches and unanswered deletions stay to be read once the list is empty.
  const opens =
    worktrees.length > 0 ||
    progress !== null ||
    removals.kept.length > 0 ||
    removals.unanswered.length > 0;
  return (
    <MRow
      title={props.label}
      value={
        progress ??
        (report.measuredAt === null
          ? gt`Not Measured Yet`
          : worktrees.length === 0
            ? gt`None`
            : formatBytes(worktreeSpaceBytes(worktrees)))
      }
      {...(opens ? { onPress: props.onPress } : {})}
    />
  );
}

/** One machine's unused worktrees with nothing picked; deletes the ones the person picks. */
export function UnusedWorktreesScreen(
  props: NativeStackScreenProps<SettingsStackParamList, "UnusedWorktrees">,
) {
  const gt = useGT();
  const environmentId = EnvironmentId.make(props.route.params.environmentId);
  const removals = useWorktreeRemovals(environmentId);
  const [rechecks, setRechecks] = useState(0);
  const { loading, machines } = useMachinesJson<MatterWorktreeSpaceResponse>(
    PATH,
    useWorktreeRemovalChanges() + rechecks,
  );
  const machine = machines.find((entry) => entry.environmentId === environmentId);
  const report = machine?.value;
  const away = useMachineAway(environmentId);
  const worktrees = worktreesLeft(report?.worktrees ?? [], removals);
  const chrome = use(ShellChromeContext);
  const m = useMessages();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const progress = worktreeProgressText(removals, m);
  const deleting = progress !== null;
  const stateOf = ({ path }: MatterUnusedWorktree) => worktreeRemovalState(removals, report, path);
  const canPick = (worktree: MatterUnusedWorktree) =>
    worktreeCanBeDeleted(worktree) && !stateOf(worktree).held;
  const chosen = worktrees.filter((worktree) => picked.has(worktree.path) && canPick(worktree));
  const { safe, check } = worktreeGroups(worktrees);
  const checkFrees = check.filter(worktreeCanBeDeleted);
  const safePaths = safe.filter(canPick).map((worktree) => worktree.path);
  const safePicked = safePaths.length > 0 && safePaths.every((path) => picked.has(path));
  const review = worktreeReviewChat(check);
  const permission = useHomePermissionLimit(
    review === null ? null : { environmentId, projectId: review.projectId },
  );
  const outcome = worktreeOutcomeLines(removals, report, m);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the machine's list to the deletions kept outside this page
  useEffect(() => {
    if (machine) worktreeRemovals.settle(environmentId, machine.value, machine.startedAt);
  }, [environmentId, machine]);
  const pending = worktreeRemovalPending(removals, report);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine again while a deletion there has no known end
  useEffect(() => {
    if (!pending || loading) return;
    const timer = setTimeout(() => setRechecks((count) => count + 1), RECHECK_MS);
    return () => clearTimeout(timer);
  }, [pending, loading]);

  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const barInset = useBarInset();
  const said = [...outcome.map(({ text }) => text), ...removals.kept.map(({ branch }) => branch)];
  const toResult = useEffectEvent(() => scroll.current?.scrollTo({ y: -barInset, animated: true }));
  const announce = useEffectEvent(() => AccessibilityInfo.announceForAccessibility(said.join(" ")));
  const ended = useRef<"deleting" | "reading" | null>(deleting ? "deleting" : null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to the result as a deletion ends, and has VoiceOver say it
  useEffect(() => {
    if (deleting) {
      ended.current = "deleting";
      return;
    }
    if (ended.current === "deleting") announce();
    if (ended.current !== null) toResult();
    // Once more when the list has been read again: new rows cut a scroll that is under way short.
    ended.current = ended.current !== null && loading ? "reading" : null;
  }, [deleting, loading]);

  const pick = (paths: ReadonlyArray<string>, checked: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      for (const path of paths) {
        if (checked) next.add(path);
        else next.delete(path);
      }
      return next;
    });

  const deleteChosen = (keepFiles: boolean) => {
    setPicked(new Set());
    void worktreeRemovals.start(environmentId, chosen, async (worktree) => {
      const { path, uncommittedFiles, unpushedCommits } = worktree;
      const response = await matterBotsRequestWithStatus(environmentId, {
        method: "POST",
        path: worktreeRemovePath(worktree, keepFiles),
        body: { path, uncommittedFiles, unpushedCommits },
        timeoutMs: DELETE_TIMEOUT_MS,
      });
      return worktreeRemoveAnswer(response.ok, response.body);
    });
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
        onConfirm: () => deleteChosen(false),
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
        { text: gt`Keep Files and Delete`, onPress: () => deleteChosen(true) },
        {
          text: gt`Delete Files Too`,
          style: "destructive",
          onPress: () => deleteChosen(false),
        },
        { text: gt`Cancel`, style: "cancel" },
      ],
    );
  };

  const askAgent = () => {
    if (chrome === null || review === null) return;
    if (prepareHomeDraft({ environmentId, projectId: review.projectId }, review.prompt, permission))
      openNewChat(chrome);
  };

  const { kept } = removals;
  const scale = useMatterGlyphScale();
  const dismiss = (
    <MRow
      action
      title={gt`Dismiss`}
      accessory="none"
      onPress={() => worktreeRemovals.dismiss(environmentId)}
    />
  );
  // Only "no answer came" stays until the machine has said what happened.
  const dismissable =
    kept.length > 0 || outcome.length > (removals.unanswered.some(({ here }) => !here) ? 1 : 0);
  const result = (
    <>
      {outcome.length > 0 ? (
        <MSection>
          {outcome.map(({ text, trouble }) => (
            <MRow
              key={text}
              title={text}
              leading={
                <MSymbol
                  name={trouble ? "exclamationmark.circle.fill" : "checkmark.circle.fill"}
                  size={20 * scale}
                  tintColor={trouble ? MatterColors.orange : MatterColors.green}
                />
              }
            />
          ))}
          {kept.length === 0 && dismissable ? dismiss : null}
        </MSection>
      ) : null}
      {kept.length > 0 ? (
        <MSection
          header={gt`Uncommitted Files Kept`}
          footer={gt`The files are on these new branches. A new chat can start from one.`}
        >
          {kept.map(({ branch, projectTitle }) => (
            <MRow key={`${projectTitle} ${branch}`} title={branch} subtitle={projectTitle} />
          ))}
          {deleting ? null : dismiss}
        </MSection>
      ) : null}
    </>
  );
  const rows = (group: ReadonlyArray<MatterUnusedWorktree>) =>
    group.map((worktree) => (
      <WorktreeRow
        key={worktree.path}
        worktree={worktree}
        checked={(picked.has(worktree.path) && !deleting) || stateOf(worktree).queued}
        disabled={deleting || stateOf(worktree).held}
        deleting={stateOf(worktree).deleting}
        problem={stateOf(worktree).problem}
        onToggle={(checked) => pick([worktree.path], checked)}
      />
    ));

  const bar =
    deleting || worktrees.some(canPick) ? (
      <DeleteButton
        title={
          progress ??
          (chosen.length === 0
            ? gt`Delete`
            : gt`Delete ${{ count: chosen.length }} (${{ size: worktreeFreesText(chosen, report, m) }})`)
        }
        busy={deleting}
        disabled={chosen.length === 0}
        onPress={confirm}
      />
    ) : null;

  if (worktrees.length === 0) {
    const quiet = outcome.length === 0 && kept.length === 0 && !deleting;
    return (
      <MGroupedScreen scrollRef={scroll} toolbar={bar}>
        {result}
        {loading && report === undefined ? (
          <MSection>
            <MRow title={gt`Loading…`} accessory="spinner" />
          </MSection>
        ) : quiet && report === undefined ? (
          <MEmptyState
            symbol="wifi.exclamationmark"
            title={away?.title ?? gt`Machine Not Connected`}
          />
        ) : quiet ? (
          <MEmptyState symbol="internaldrive" title={gt`No Unused Worktrees`} />
        ) : null}
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen scrollRef={scroll} toolbar={bar}>
      {result}
      {safe.length > 0 ? (
        <MSection
          header={gt`Safe to Delete · ${{ size: worktreeFreesText(safe, report, m) }}`}
          footer={gt`No chat has used these for ${{ days: MATTER_WORKTREE_UNUSED_DAYS }} days. Deleting one removes its folder. Its branch and commits stay.`}
        >
          <MRow
            action
            title={safePicked ? gt`Select None` : gt`Select All`}
            accessory="none"
            disabled={deleting || safePaths.length === 0}
            onPress={() => pick(safePaths, !safePicked)}
          />
          {rows(safe)}
        </MSection>
      ) : null}
      {check.length > 0 ? (
        <MSection
          header={
            checkFrees.length === 0
              ? gt({
                  context: "heading, worktrees to look at before deleting them",
                })`Check First`
              : gt`Check First · ${{ size: worktreeFreesText(checkFrees, report, m) }}`
          }
          footer={
            review === null || chrome === null
              ? undefined
              : gt`Ask an Agent opens a new chat with a message ready to send. It asks what these worktrees hold and what is worth keeping, and to change nothing.`
          }
        >
          {rows(check)}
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
    </MGroupedScreen>
  );
}

/** The toolbar's one button, in the place Mail and Files put it while rows are being picked. */
function DeleteButton(props: {
  readonly title: string;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const off = props.busy || props.disabled;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      accessibilityState={{ disabled: off, busy: props.busy }}
      disabled={off}
      onPress={props.onPress}
    >
      <GlassControl radius={24} style={styles.button}>
        {props.busy ? <ActivityIndicator /> : null}
        <MText
          weight="600"
          align="center"
          tabular
          maxFontSizeMultiplier={1.6}
          color={props.busy ? "label" : props.disabled ? "tertiaryLabel" : "errorInk"}
          style={styles.buttonText}
        >
          {props.title}
        </MText>
      </GlassControl>
    </Pressable>
  );
}

function WorktreeRow(props: {
  readonly worktree: MatterUnusedWorktree;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly deleting: boolean;
  readonly problem: string | null;
  readonly onToggle: (checked: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { branch, bytes, lastUsedAt, projectTitle, threadTitle } = props.worktree;
  const [now] = useState(Date.now);
  const where = branch ?? gt`No branch`;
  const { lost, names, stays } = worktreeHolds(props.worktree, m);
  const deletable = worktreeCanBeDeleted(props.worktree);
  const size = bytes === null ? gt`Size unknown` : formatBytes(bytes);
  const title = threadTitle ?? where;
  const lines = [
    [
      props.deleting ? gt`Deleting…` : size,
      gt`Used ${{ when: formatRelativeTimeLabel(lastUsedAt, m, now) }}`,
    ].join(" · "),
    [projectTitle, threadTitle === null ? gt`Chat deleted` : where].join(" · "),
    ...(stays === null ? [] : [stays]),
    ...(props.problem === null || !deletable ? [] : [worktreeRemoveProblem(props.problem, m)]),
  ];
  const caution = lost !== null && names !== null ? `${lost} · ${names}` : lost;
  return (
    <MChecklistRow
      title={title}
      subtitle={lines.join("\n")}
      caution={caution}
      accessibilityLabel={[title, ...lines, ...(caution === null ? [] : [caution])]
        .map((line) => line.replace(/[.。]$/, ""))
        .join(", ")}
      checked={props.checked}
      busy={props.deleting}
      disabled={props.disabled || !deletable}
      onToggle={props.onToggle}
    />
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    paddingHorizontal: 22,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  buttonText: { flexShrink: 1 },
});
