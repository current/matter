import { useAtomValue } from "@effect/atom-react";
import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { resolveSubagentMetadata } from "@t3tools/client-runtime/state/subagent-display";
import { workflowMemberCachedLabel } from "@t3tools/client-runtime/state/subagentRuntime";
import { formatSubagentEffort } from "@t3tools/client-runtime/state/thread-execution";
import {
  deriveThreadSubagentsOverview,
  subagentThreadTarget,
  type SubagentThreadTarget,
  type ThreadSubagentOverviewRow,
} from "@t3tools/client-runtime/state/thread-subagents";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { isOrchestrationV2WorkActive } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import type { SFSymbol } from "expo-symbols";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import * as Dialog from "../../../../components/ui/Dialog";
import type { TreeRowStop } from "../../../../components/ui/TreeRow.types";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useChildThreadInputs, useThreadShell } from "../../../../state/entities";
import { useLinkedThreadReach } from "../../../../state/linkedThread";
import { useEnvironmentScope } from "../../../../state/session";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
  threadFamilies,
} from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useSubagentProvider } from "../../../threads/SubagentRow";
import {
  useMountThreadFamily,
  useSubagentElapsed,
  useThreadTurnSubagents,
} from "../../../threads/ThreadAgentsSheet";
import {
  resolveSubagentRowPresentation,
  workflowMemberDetail,
  workflowMemberMetadata,
} from "../../../threads/threadAgentsPresentation";
import { useOpenLinkedThreadRead } from "../../../threads/useOpenLinkedThread";
import { useSubagentStop } from "../../../threads/useSubagentStop";
import { useMatterWork, useOpenMatterWork } from "../../ribbon/useMatterWork";
import { DisclosureChevron } from "../chat/DisclosureChevron";
import { RowLine, rowStateInk, type RowState } from "../chats/ChatRowLine";
import { useLiveStep } from "../drawer/useLiveStep";
import { useOpenLinkedChat } from "../navigation/useOpenChat";
import { MEmptyState } from "../ui/MEmptyState";
import { MChevron } from "../ui/MList";
import { MStateMark, type MatterState } from "../ui/MStateMark";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { selectionHaptic, tapHaptic } from "../ui/haptics";
import { matterSymbol, type MatterGlyphName } from "../ui/matterGlyphs";
import { matterStateWord } from "../ui/stateWords";
import {
  MATTER_HAIRLINE,
  MatterColors,
  MatterSpace,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTintFill,
  usePageMargins,
} from "../ui/tokens";
import { agentsEntries, type AgentsEntry } from "./agentsList";

type Target = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
type Subagent = NonNullable<ThreadSubagentOverviewRow["subagent"]>;

/**
 * A chat's agents, as its chat lists draw chats: who runs each on the row's face with its state on
 * the corner, its task with its time, and what it does now, came to or waits for. An agent opens
 * its chat. Over them, the other work the chat has going.
 */
export function AgentsSheet({ route }: StaticScreenProps<Target>) {
  const target = route.params;
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const tintFill = useMatterTintFill();
  const margins = usePageMargins();
  const openLinkedChat = useOpenLinkedChat();
  const openLinkedRead = useOpenLinkedThreadRead();
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());

  useMountThreadFamily(target, "sheet");
  const settled =
    threadFamilyRead(
      useAtomValue(threadFamilies.familyAtom(target.environmentId, target.threadId)),
    ) === "settled";
  const overview = deriveThreadSubagentsOverview({
    currentThreadId: target.threadId,
    projection: useAtomValue(environmentThreadDetails.subagentsSourceAtom(target)),
    shells: useAtomValue(environmentThreadShells.descendantSubagentsAtom(target)),
    childShellsComplete: settled,
    resolve: messages,
  });
  const reach = useLinkedThreadReach(
    target.environmentId,
    [...overview.rows, ...[...overview.workflowMemberDescendants.values()].flat()].flatMap((row) =>
      row.subagent === null ? [] : [row.subagent],
    ),
  );
  const waiting = useChildThreadInputs(target);
  const { work, stopsAll } = useOtherWork(target, overview.rows);
  const entries = agentsEntries({
    rows: overview.rows,
    memberDescendants: overview.workflowMemberDescendants,
    folds,
  });

  const stopAll = useStopAll(target);
  const canStopAll = stopsAll && stopAll.allowed;
  const { run: runStopAll, pending: stopping } = stopAll;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the title, Stop All and Done are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      title: gt`Agents`,
      unstable_headerLeftItems: (): NativeStackHeaderItem[] =>
        canStopAll
          ? [
              {
                type: "button",
                label: gt({ context: "verb, stops everything a chat has running" })`Stop All`,
                tintColor: MatterColors.red,
                disabled: stopping,
                onPress: runStopAll,
              },
            ]
          : [],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => navigation.goBack(),
        },
      ],
    });
  }, [navigation, gt, tintFill, canStopAll, stopping, runStopAll]);

  const open = (child: SubagentThreadTarget, title: string | null) => {
    selectionHaptic();
    if (child.linked !== undefined) {
      openLinkedRead(child, child.linked, title, { source: target, replace: true });
      return;
    }
    navigation.goBack();
    openLinkedChat({ environmentId: child.environmentId, threadId: child.threadId });
  };

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      nestedScrollEnabled
      data={entries}
      extraData={{ reach, waiting }}
      keyExtractor={(entry) => entry.key}
      estimatedItemSize={PITCH}
      recycleItems={false}
      contentInsetAdjustmentBehavior="automatic"
      style={styles.fill}
      contentContainerStyle={styles.content}
      ListHeaderComponent={work.length > 0 ? <OtherWork target={target} work={work} /> : null}
      ListEmptyComponent={
        work.length > 0 ? null : (
          <MEmptyState
            symbol={matterSymbol("subagent")}
            title={gt`No Agents Yet`}
            description={gt`Agents this chat starts show here while they work and after.`}
          />
        )
      }
      renderItem={({ item: entry, index }) => {
        const next = entries[index + 1];
        const separator = next !== undefined && next.kind !== "section" && next.kind !== "phase";
        const padding = { paddingLeft: margins.left, paddingRight: margins.right };
        switch (entry.kind) {
          case "section":
            return (
              <View style={[styles.section, padding, index > 0 ? styles.sectionGap : null]}>
                <MText variant="headline" accessibilityRole="header" style={styles.grow}>
                  {entry.key === "running"
                    ? gt({ context: "section of agents at work" })`Running`
                    : gt({ context: "section of agents that are done" })`Finished`}
                </MText>
                <MText variant="subheadline" color="secondaryInk" tabular>
                  {String(entry.count)}
                </MText>
              </View>
            );
          case "phase":
            return (
              <View style={[styles.phase, padding, { marginLeft: indent(entry.depth) }]}>
                <MText
                  variant="footnote"
                  weight="600"
                  color="secondaryInk"
                  accessibilityRole="header"
                >
                  {entry.title ??
                    gt({ context: "group of agents outside any workflow phase" })`Other`}
                  {entry.total === 0 ? null : (
                    <MText variant="footnote" color="secondaryInk" tabular>
                      {`  ${entry.done}/${entry.total}`}
                    </MText>
                  )}
                </MText>
              </View>
            );
          case "workflow":
            return (
              <WorkflowRow
                target={target}
                entry={entry}
                separator={separator}
                onToggle={() => {
                  selectionHaptic();
                  setFolds((current) => new Map(current).set(entry.key, !entry.open));
                }}
              />
            );
          case "member":
            return <MemberRow target={target} entry={entry} separator={separator} onOpen={open} />;
          case "agent":
            return (
              <AgentRow
                target={target}
                row={entry.row}
                depth={entry.depth}
                separator={separator}
                reach={reach}
                waiting={waiting}
                onOpen={open}
              />
            );
        }
      }}
    />
  );
}

/** Stops everything the chat has running beside its own turn, once the reader has confirmed it. */
function useStopAll(target: Target) {
  const gt = useGT();
  const allowed = useEnvironmentScope(target.environmentId, AuthOrchestrationOperateScope);
  const interrupt = useAtomCommand(threadEnvironment.interruptTurn);
  const [pending, setPending] = useState(false);
  const run = () => {
    tapHaptic();
    Dialog.confirm({
      title: gt`Stop All Agents?`,
      message: gt`Everything this chat has running in the background stops too.`,
      confirmText: gt({ context: "verb, stops everything a chat has running" })`Stop All`,
      destructive: true,
      onConfirm: () => {
        setPending(true);
        void interrupt({
          environmentId: target.environmentId,
          input: { threadId: target.threadId },
        })
          .then((result) => {
            if (result._tag === "Failure") Dialog.alert(gt`Couldn’t Stop the Agents`);
          })
          .finally(() => setPending(false));
      },
    });
  };
  return { allowed, pending, run };
}

interface Work {
  readonly kind: "commands" | "servers" | "automations";
  readonly key: string;
  readonly glyph: MatterGlyphName;
  readonly title: string;
}

/** What else the chat has going, and agents no row here stands for. */
function useOtherWork(target: Target, rows: ReadonlyArray<ThreadSubagentOverviewRow>) {
  const gt = useGT();
  const tasks =
    useAtomValue(
      environmentThreadShells.threadShellAtom(target),
      (shell) => shell?.pendingBackgroundTasks,
    ) ?? [];
  const { summary } = useMatterWork({
    ...target,
    subagents: useThreadTurnSubagents(target)?.subagents ?? [],
    backgroundTasks: tasks,
  });
  const loose = summary.agents.filter(
    (agent) =>
      agent.key.startsWith("task:") &&
      (agent.childThreadId === null ||
        !rows.some((row) => row.childThreadId === agent.childThreadId)),
  ).length;
  const commands = summary.commands.length;
  const servers = summary.serverCount;
  const automations = summary.runningAutomationCount;
  const work: ReadonlyArray<Work & { readonly count: number }> = [
    {
      kind: "commands",
      key: "agents",
      glyph: "subagent",
      count: loose,
      title: gt`${plural({ count: loose }, { one: part`${{ count: loose }} agent running`, other: part`${{ count: loose }} agents running` })}`,
    },
    {
      kind: "commands",
      key: "commands",
      glyph: "terminal",
      count: commands,
      title: gt`${plural({ count: commands }, { one: part`${{ count: commands }} background command`, other: part`${{ count: commands }} background commands` })}`,
    },
    {
      kind: "servers",
      key: "servers",
      glyph: "server",
      count: servers,
      title: gt`${plural({ count: servers }, { one: part`${{ count: servers }} server`, other: part`${{ count: servers }} servers` })}`,
    },
    {
      kind: "automations",
      key: "automations",
      glyph: "automations",
      count: automations,
      title: gt`${plural({ count: automations }, { one: part`${{ count: automations }} automation running`, other: part`${{ count: automations }} automations running` })}`,
    },
  ];
  return { work: work.filter(({ count }) => count > 0), stopsAll: tasks.length > 0 };
}

function OtherWork(props: { readonly target: Target; readonly work: ReadonlyArray<Work> }) {
  const openWork = useOpenMatterWork(props.target);
  return props.work.map(({ key, kind, glyph, title }) => (
    <Row
      key={key}
      face={<GlyphFace symbol={matterSymbol(glyph)} />}
      mark={null}
      title={title}
      line={null}
      depth={0}
      separator
      label={title}
      end={<MChevron />}
      onPress={() => openWork(kind)}
    />
  ));
}

function toneState(
  status: ThreadSubagentOverviewRow["status"],
  parked: boolean,
): MatterState | null {
  if (status === "failed") return "failed";
  if (status === "waiting" || (parked && isOrchestrationV2WorkActive(status))) return "background";
  return isOrchestrationV2WorkActive(status) ? "running" : null;
}

function AgentRow(props: {
  readonly target: Target;
  readonly row: ThreadSubagentOverviewRow;
  readonly depth: number;
  readonly separator: boolean;
  readonly reach: ReturnType<typeof useLinkedThreadReach>;
  readonly waiting: ReadonlyArray<EnvironmentThreadShell>;
  readonly onOpen: (child: SubagentThreadTarget, title: string | null) => void;
}) {
  const { row, target, reach } = props;
  const gt = useGT();
  const m = useMessages();
  const subagent = row.subagent ?? shellSubagent(row);
  const elapsed = useSubagentElapsed(target.environmentId, row, true);
  const child: SubagentThreadTarget | null =
    row.subagent !== null
      ? subagentThreadTarget(
          row.subagent,
          target.environmentId,
          reach.ownConnection,
          reach.isLinked,
        )
      : row.childThreadId !== null
        ? { environmentId: target.environmentId, threadId: row.childThreadId }
        : null;
  const stop = useSubagentStop({
    environmentId: target.environmentId,
    subagent: row.rawSubagent ?? row.subagent,
    childThreadId: row.childThreadId,
    childShell: row.childShell,
    active: row.active,
    stopTarget: row.stopTarget,
  });
  const facts = useAgentFacts(target.environmentId, subagent, row);
  const step = useAgentStep(target.environmentId, row);
  if (subagent === null) return null;
  const { title, detail, statusLabel, runsOn } = resolveSubagentRowPresentation(
    subagent,
    child !== null,
    m,
  );
  const request = props.waiting.find(
    (shell) =>
      shell.environmentId === (child?.environmentId ?? target.environmentId) &&
      shell.id === (child?.threadId ?? row.childThreadId),
  );
  const state = request ? "needs" : toneState(row.status, row.subagent?.parked === true);
  const word = request
    ? matterStateWord("needs", m, request.hasPendingApprovals ? "approval" : "input")
    : state === "running" || row.status === "completed"
      ? null
      : statusLabel;
  const said = state === "running" ? (step ?? detail) : detail;
  const on =
    runsOn === null
      ? null
      : gt({ context: "the machine an agent runs on" })`on ${{ machine: runsOn }}`;
  return (
    <Row
      face={facts.face}
      mark={state}
      title={title}
      time={elapsed}
      line={{
        // What its state says already needs no second telling.
        text: [on, said ?? facts.model].filter(Boolean).join(" · "),
        state: word === null ? null : { word, state: state ?? "away" },
        end: word === null && said !== null ? facts.model : null,
      }}
      depth={props.depth}
      separator={props.separator}
      label={[title, word ?? statusLabel, elapsed, on, said, facts.model, facts.effort, facts.place]
        .filter(Boolean)
        .join(", ")}
      hint={
        child === null
          ? gt`Provider-managed agent. Its work appears in the transcript.`
          : child.linked === undefined
            ? gt`Opens this agent's thread`
            : gt`Opens a read-only view of this agent's thread on ${{ label: child.linked.label }}`
      }
      stop={stop}
      onPress={child === null ? undefined : () => props.onOpen(child, subagent.title)}
    />
  );
}

/** A child chat the provider's record says nothing about, read from the chat itself. */
function shellSubagent(row: ThreadSubagentOverviewRow) {
  const shell = row.childShell;
  if (shell === null) return null;
  return {
    threadId: row.parentThreadId,
    childThreadId: row.childThreadId,
    model: shell.modelSelection.model,
    modelSelection: shell.modelSelection,
    providerInstanceId: shell.providerInstanceId,
    title: shell.title || null,
    prompt: "",
    status: row.status,
    result: null,
  } satisfies Partial<Subagent>;
}

type ShownSubagent = NonNullable<ReturnType<typeof shellSubagent>> &
  Partial<Pick<Subagent, "remoteChild" | "driver" | "parked">>;

/** Who runs an agent: its provider's face, and the model where the provider has said which. */
function useAgentFacts(
  environmentId: EnvironmentId,
  subagent: ShownSubagent | Subagent | null,
  row: ThreadSubagentOverviewRow,
) {
  const m = useMessages();
  const { provider, driver } = useSubagentProvider(environmentId, subagent ?? NO_PROVIDER);
  const face = (
    <Face>
      <ProviderIcon provider={driver} iconUrl={provider?.iconUrl} size={MARK} />
    </Face>
  );
  if (subagent === null) return { face, model: null, effort: null, place: null };
  const { modelLabel, modelSlug, workspace } = resolveSubagentMetadata(
    {
      model: subagent.model,
      modelSelection: subagent.modelSelection,
      provider,
      childThread: row.childShell,
    },
    m,
  );
  const effort = formatSubagentEffort({
    modelSlug,
    modelSelection: subagent.modelSelection,
    provider,
  });
  return {
    face,
    model: modelSlug === null ? null : modelLabel,
    effort: effort ?? null,
    place: workspace.map(({ label, value }) => `${label}: ${value}`).join(", ") || null,
  };
}

const NO_PROVIDER = { providerInstanceId: "" as Subagent["providerInstanceId"] };

/** What a working agent does now, in its own chat's words, as the chat lists read it. */
function useAgentStep(environmentId: EnvironmentId, row: ThreadSubagentOverviewRow) {
  const { childThreadId } = row;
  return useLiveStep(
    {
      key: `${environmentId}:${childThreadId ?? row.key}`,
      ref: { environmentId, threadId: childThreadId ?? row.parentThreadId },
      title: row.subagent?.title ?? row.childShell?.title ?? "",
      runningSince: row.startedAt === null ? null : DateTime.formatIso(row.startedAt),
    },
    childThreadId !== null && isOrchestrationV2WorkActive(row.status),
  );
}

function WorkflowRow(props: {
  readonly target: Target;
  readonly entry: Extract<AgentsEntry, { kind: "workflow" }>;
  readonly separator: boolean;
  readonly onToggle: () => void;
}) {
  const { entry, target } = props;
  const { row, group, open } = entry;
  const gt = useGT();
  const m = useMessages();
  const elapsed = useSubagentElapsed(target.environmentId, row, true);
  const subagent = row.rawSubagent ?? row.subagent;
  const stop = useSubagentStop({ environmentId: target.environmentId, subagent });
  if (subagent === null) return null;
  const title = group.workflow.workflowName ?? group.workflow.title;
  const { statusLabel } = resolveSubagentRowPresentation(subagent, false, m);
  const state = toneState(row.status, false);
  const word = state === "running" || row.status === "completed" ? null : statusLabel;
  const text = gt({
    context: "a workflow's agents",
  })`${{ done: entry.done }} of ${{ total: entry.total }} done`;
  return (
    <Row
      face={<GlyphFace symbol={matterSymbol("workflow")} />}
      mark={state}
      title={title}
      time={elapsed}
      line={{ text, state: word === null ? null : { word, state: state ?? "away" }, end: null }}
      depth={entry.depth}
      separator={props.separator && !open}
      label={[gt`${{ label: title }} workflow, ${{ status: statusLabel }}`, text, elapsed]
        .filter(Boolean)
        .join(", ")}
      expanded={open}
      stop={stop}
      end={<DisclosureChevron open={open} />}
      onPress={props.onToggle}
    />
  );
}

function MemberRow(props: {
  readonly target: Target;
  readonly entry: Extract<AgentsEntry, { kind: "member" }>;
  readonly separator: boolean;
  readonly onOpen: (child: SubagentThreadTarget, title: string | null) => void;
}) {
  const { target } = props;
  const { member, row, depth } = props.entry;
  const gt = useGT();
  const m = useMessages();
  const { provider, driver } = useSubagentProvider(target.environmentId, row.subagent!);
  const threadId = member.childThreadId as ThreadId | null;
  const shell = useThreadShell(
    threadId === null ? null : { environmentId: target.environmentId, threadId },
  );
  const at = (iso: string | null) => (iso === null ? null : DateTime.makeUnsafe(iso));
  const elapsed = useSubagentElapsed(
    target.environmentId,
    {
      status: member.status,
      startedAt: at(member.startedAt),
      completedAt: at(member.completedAt),
    },
    true,
  );
  const { title, statusLabel } = resolveSubagentRowPresentation(
    {
      title: member.title,
      prompt: "",
      status: member.status,
      result: null,
      childThreadId: threadId,
    },
    false,
    m,
  );
  const { detail, error } = workflowMemberDetail(member);
  const { model, effort, speed } = workflowMemberMetadata(member, provider, m);
  const state = toneState(member.status, false);
  const word = member.cached
    ? workflowMemberCachedLabel(m)
    : state === "running" || member.status === "completed"
      ? null
      : statusLabel;
  const said = error ?? detail;
  return (
    <Row
      face={
        <Face>
          <ProviderIcon provider={driver} iconUrl={provider?.iconUrl} size={MARK} />
        </Face>
      }
      mark={state}
      title={title}
      time={member.cached ? null : elapsed}
      line={{
        text: said ?? model ?? "",
        state: word === null ? null : { word, state: state ?? "away" },
        end: word === null && said !== null ? model : null,
      }}
      depth={depth}
      separator={props.separator}
      label={[title, word ?? statusLabel, elapsed, said, model, effort, speed]
        .filter(Boolean)
        .join(", ")}
      hint={shell === null ? gt`Its thread is not available yet` : gt`Opens this agent's thread`}
      onPress={
        threadId === null || shell === null
          ? undefined
          : () => props.onOpen({ environmentId: target.environmentId, threadId }, member.title)
      }
    />
  );
}

/** The chat lists' row, a step smaller: a face with its state on the corner, a title, one line. */
function Row(props: {
  readonly face: ReactNode;
  readonly mark: MatterState | null;
  readonly title: string;
  readonly time?: string | null;
  readonly line: {
    readonly text: string;
    readonly state: RowState | null;
    /** The line's quiet end, where no state word stands. */
    readonly end: string | null;
  } | null;
  readonly depth: number;
  readonly separator: boolean;
  readonly label: string;
  readonly hint?: string;
  readonly expanded?: boolean;
  readonly stop?: TreeRowStop | null;
  readonly end?: ReactNode;
  readonly onPress: (() => void) | undefined;
}) {
  const stacked = useAccessibilityTextSize();
  const margins = usePageMargins();
  const { line, time, stop, onPress } = props;
  const left = margins.left + indent(props.depth);
  const clock = time ? (
    <MText variant="rowTime" tabular style={styles.fixed}>
      {time}
    </MText>
  ) : null;
  return (
    <View style={line === null ? styles.short : styles.row}>
      <Pressable
        accessible
        accessibilityRole={onPress ? "button" : "text"}
        accessibilityLabel={props.label}
        accessibilityHint={props.hint}
        accessibilityState={props.expanded === undefined ? undefined : { expanded: props.expanded }}
        disabled={onPress === undefined}
        onPress={onPress}
        style={({ pressed }) => [
          styles.press,
          { paddingLeft: left, paddingRight: stop ? 0 : margins.right },
          pressed ? { backgroundColor: MatterColors.pressed } : null,
        ]}
      >
        <View style={stacked ? styles.top : null}>
          {props.face}
          <View style={styles.badge}>
            <MStateMark state={props.mark} ground={MatterColors.background} />
          </View>
        </View>
        <View style={styles.body}>
          <View style={styles.titleLine}>
            <MText variant="rowTitle" numberOfLines={stacked ? 3 : 1} style={styles.grow}>
              {props.title}
            </MText>
            {stacked ? null : clock}
          </View>
          {line === null || (line.text === "" && line.state === null) ? null : (
            <RowLine
              variant="rowDetail"
              stacked={stacked}
              // With nothing else to say, the state stands where the words would.
              {...(line.text === "" && line.state !== null
                ? {
                    text: line.state.word,
                    color: MatterColors[rowStateInk(line.state)],
                    state: null,
                  }
                : line)}
            />
          )}
          {stacked ? clock : null}
        </View>
        {props.end}
      </Pressable>
      {stop ? <StopButton {...stop} margin={margins.right} /> : null}
      {props.separator ? (
        <View pointerEvents="none" style={[styles.separator, { left: left + FACE + GAP }]} />
      ) : null}
    </View>
  );
}

function StopButton(props: TreeRowStop & { readonly margin: number }) {
  const scale = useMatterGlyphScale();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={() => {
        tapHaptic();
        props.onPress();
      }}
      style={({ pressed }) => [
        styles.stop,
        { paddingRight: props.margin, opacity: pressed || props.disabled ? 0.5 : 1 },
      ]}
    >
      <MSymbol name="stop.circle" size={22 * Math.min(1.5, scale)} color="secondaryInk" />
    </Pressable>
  );
}

function Face(props: { readonly children: ReactNode }) {
  return <View style={styles.face}>{props.children}</View>;
}

function GlyphFace(props: { readonly symbol: SFSymbol }) {
  return (
    <Face>
      <MSymbol name={props.symbol} size={MARK - 2} color="secondaryInk" weight="medium" />
    </Face>
  );
}

const FACE = 36;
const MARK = 18;
const GAP = 12;
const PITCH = 68;
const STEP = 24;

/** Deeper than this the words would have no room left. */
const indent = (depth: number) => Math.min(depth, 3) * STEP;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  fixed: { flexShrink: 0 },
  content: { paddingTop: 4, paddingBottom: 24 },
  section: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 10, paddingBottom: 6 },
  sectionGap: { paddingTop: 26 },
  phase: { paddingTop: 14, paddingBottom: 4 },
  row: { flexDirection: "row", alignItems: "stretch", minHeight: PITCH },
  short: { flexDirection: "row", alignItems: "stretch", minHeight: 56 },
  press: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: GAP,
    paddingVertical: 10,
  },
  top: { alignSelf: "flex-start" },
  face: {
    width: FACE,
    height: FACE,
    borderRadius: FACE / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.fill,
  },
  badge: { position: "absolute", right: -2, bottom: -2 },
  body: { flex: 1, minWidth: 0, justifyContent: "center", gap: 2 },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  separator: { position: "absolute", right: 0, bottom: 0, ...MATTER_HAIRLINE },
  stop: {
    minWidth: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 12,
  },
});
