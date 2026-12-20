import { useIsFocused } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  isMatterBotDirectChat,
  matterBotMainThreadId,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { useAppActive } from "../../../../lib/appState";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useProject } from "../../../../state/entities";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import { useEnvironmentQuery } from "../../../../state/query";
import { serverEnvironment } from "../../../../state/server";
import {
  readEnvironmentScope,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../../state/session";
import { useEnvironmentShellReadiness, useShellRemovedThread } from "../../../../state/shell";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { useScheduledTaskThread } from "../../../settings/scheduled-task-editor";
import { startScheduledTaskEditor } from "../../../settings/scheduled-task-editor-state";
import { editDraft } from "../../../settings/scheduledTaskDraft";
import { requestThreadMessageJump } from "../../../threads/threadMessageJump";
import { botGmail } from "../api/matterBotConnections";
import {
  isBotReadCurrent,
  matterBotsActions,
  useMachineBot,
  useMatterBots,
} from "../api/matterBots";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { describeSchedule } from "../settings/scheduled/scheduledTaskFormat";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors, useMatterTintFill } from "../ui/tokens";
import { describeBotError } from "./botErrors";
import { BotReminders } from "./BotReminders";
import {
  routineAlreadyExists,
  routineChat,
  routineDraft,
  routineStarters,
} from "./botRoutineStarters";
import { BotRoutineReview } from "./BotRoutineReview";
import { useRoutineReviews } from "./botRoutineReviews";
import {
  botWatchSummary,
  routineProblemDate,
  routineNext,
  routineReviewKey,
} from "./botWatchSummary";
import { useBotRequest } from "./useBotRequest";

const starterIcons = {
  morning: { name: "sunrise.fill", tile: MatterColors.orange },
  blockers: { name: "flag.fill", tile: MatterColors.blue },
  crew: { name: "person.2.fill", tile: MatterColors.indigo },
  gmail: { name: "envelope.fill", tile: MatterColors.blue },
} as const;

export function BotRoutinesSheet() {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const navigation = useMatterNavigation();
  const focused = useIsFocused();
  const active = useAppActive();
  const openChat = useOpenChat();
  const tintFill = useMatterTintFill();
  const { params } = useMatterRoute<MatterRootParamList, "BotRoutines">();
  const entry = useMachineBot(params.environmentId, params.botId);
  const roster = useMatterBots();
  const reviews = useRoutineReviews();
  const [review, showReview] = useState<string | null>(null);
  const activeReview = useRef<string | null>(null);
  const setReview = useStableCallback((next: string | null) => {
    activeReview.current = next;
    showReview(next);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native sheet bar follows the open review
  useLayoutEffect(() => {
    navigation.setOptions({
      title: review ? gt`Review` : gt`Routines`,
      unstable_headerLeftItems: (): NativeStackHeaderItem[] =>
        review
          ? [
              {
                type: "button",
                label: gt`Routines`,
                icon: { type: "sfSymbol", name: "chevron.backward" },
                onPress: () => setReview(null),
              },
            ]
          : [],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => {
            activeReview.current = null;
            navigation.goBack();
          },
        },
      ],
    });
  }, [navigation, gt, tintFill, review, setReview]);
  const environmentId = entry?.environmentId ?? null;
  const session = useEnvironmentSessionId(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canSeeAccounts = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const { synced } = useEnvironmentShellReadiness(environmentId);
  const connected = canRead && presentation?.connection.phase === "connected";
  const config = presentation?.serverConfig;
  const prepared = usePreparedConnection(environmentId);
  const origin =
    prepared._tag === "Some" && prepared.value.environmentId === environmentId
      ? prepared.value.httpBaseUrl
      : null;
  const routineHost = session && origin ? { sessionId: session, origin } : null;
  const key = JSON.stringify([environmentId, params.botId, session, origin, connected]);
  const currentHost = useStableCallback(
    (expected: string) =>
      !!(
        key === expected &&
        entry &&
        connected &&
        routineHost &&
        navigation.isFocused() &&
        isBotReadCurrent({ environmentId: entry.environmentId, botId: entry.bot.id }, routineHost)
      ),
  );
  const routines = useBotRequest(
    async () => {
      if (environmentId === null) return null;
      const tasks = await matterBotsActions.routines(environmentId, params.botId);
      if (!Array.isArray(tasks)) throw new Error("Unsupported bot routines");
      return tasks;
    },
    connected && entry !== null,
    key,
  );
  const reload = useStableCallback(routines.reload);
  const canSubscribe =
    connected && synced && config?.environment.capabilities.scheduledTaskThreadModes === true;
  const canStart =
    canSubscribe &&
    canOperate &&
    entry?.bot.enabled &&
    entry.bot.mainThreadId !== null &&
    !roster.failedIds.includes(entry.environmentId);
  // Share the editor's subscription before a starter opens, including additions on another device.
  const live = useEnvironmentQuery(
    canSubscribe && environmentId
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
  );
  const tasks =
    live.data?.tasks.filter((task) => task.botId === params.botId) ??
    routines.value?.filter((task) => task.botId === undefined || task.botId === params.botId);
  const rows = tasks?.map((task) => {
    const watch = botWatchSummary(task, m);
    const problems = watch.problems.map((problem) => {
      const key = routineReviewKey(params.environmentId, params.botId, task, problem);
      return { ...problem, key, reviewed: key !== null && reviews.has(key) };
    });
    return {
      task,
      watch,
      problems,
      needsReview: problems.some((problem) => !problem.reviewed && !problem.recoveredAt),
      reviewId: problems.length
        ? JSON.stringify([
            params.environmentId,
            params.botId,
            task.id,
            task.createdAt,
            ...problems.map((problem) => problem.key ?? task.updatedAt).sort(),
          ])
        : null,
      schedule: describeSchedule(task, live.data?.timeZone, m, locale),
      next: routineNext(task, !!entry?.bot.enabled, m),
      openRoutine: () => {
        if (!currentHost(key) || !routineHost) return;
        if (entry && live.isSuccess && task.botId === entry.bot.id) {
          startScheduledTaskEditor({
            environmentId: entry.environmentId,
            environmentLabel: entry.machineLabel,
            routineHost,
            draft: editDraft(task),
          });
        }
        navigation.navigate("BotRoutine", {
          screen: "ScheduledTask",
          params: { environmentId: params.environmentId, taskId: task.id },
        });
      },
    };
  });
  const threadId = entry?.bot.mainThreadId ?? null;
  const removed = useShellRemovedThread(environmentId, threadId);
  const reminderHost =
    entry &&
    connected &&
    focused &&
    active &&
    synced &&
    !removed &&
    routineHost &&
    !roster.failedIds.includes(entry.environmentId) &&
    entry.bot.archivedAt === null &&
    threadId === matterBotMainThreadId(params.botId);
  const chat = useScheduledTaskThread(
    connected && (canStart || reminderHost || rows?.some(({ watch }) => watch.problem))
      ? environmentId
      : null,
    threadId,
  );
  const project = useProject(
    environmentId && chat ? scopeProjectRef(environmentId, chat.projectId) : null,
  );
  const source = chat && ("source" in chat ? chat.source : chat);
  const directMain =
    reminderHost &&
    entry &&
    source &&
    source.id === threadId &&
    isMatterBotDirectChat(source, source.id) &&
    source.handoff?.state !== "departing" &&
    (entry.bot.projectId === null || entry.bot.projectId === source.projectId);
  const reminders = directMain ? (
    <BotReminders
      key={JSON.stringify([
        key,
        canOperate,
        entry.bot.enabled,
        entry.bot.projectId,
        source.projectId,
      ])}
      entry={entry}
      currentHost={() => currentHost(key)}
      canOperate={canOperate}
      canSave={!!(canOperate && entry.bot.enabled && project && project.archivedAt == null)}
    />
  ) : null;
  const target =
    canStart &&
    !removed &&
    project &&
    project.archivedAt == null &&
    routines.value &&
    // The subscription stays open after its first snapshot, so even a success can still be waiting.
    live.isSuccess
      ? routineChat(entry.bot, chat)
      : null;
  const showGmail =
    !!target && canSeeAccounts && config?.environment.capabilities.matterGmailWatchQuery === true;
  const grants = useBotRequest(
    () =>
      environmentId === null
        ? Promise.resolve(null)
        : botGmail.read({ environmentId, botId: params.botId }),
    showGmail && environmentId !== null,
    JSON.stringify([key, showGmail]),
  );
  const starters =
    entry && target && tasks && routineHost
      ? routineStarters(
          entry.bot,
          managedCapabilityDenial(config?.managedPolicy, "webhookTasks", m) === undefined,
          showGmail ? (grants.value ?? []) : [],
          m,
        ).filter((starter) => !routineAlreadyExists(starter, entry.bot.id, tasks))
      : [];
  const openStarter = useStableCallback((expected: string, selected: (typeof starters)[number]) => {
    if (
      !entry ||
      !target ||
      !routineHost ||
      !currentHost(expected) ||
      !readEnvironmentScope(entry.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    const starter = starters.find(
      (item) => item.kind === selected.kind && item.title === selected.title,
    );
    if (
      !starter ||
      (starter.kind === "gmail" &&
        !readEnvironmentScope(entry.environmentId, AuthSettingsWriteScope))
    )
      return;
    startScheduledTaskEditor({
      environmentId: entry.environmentId,
      environmentLabel: entry.machineLabel,
      routineHost,
      ...routineDraft(entry.bot, target, starter),
    });
    navigation.navigate("BotRoutine", {
      screen: "ScheduledTask",
      params: { environmentId: entry.environmentId },
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh the HTTP fallback when the editor closes without a live subscription
  useEffect(() => {
    if (!live.isSuccess) return navigation.addListener("focus", reload);
  }, [live.isSuccess, navigation, reload]);
  if (routines.error !== null || (!entry && roster.loaded) || (entry && !connected)) {
    return (
      <MGroupedScreen keyboard>
        {reminders}
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Routines`}
          description={
            routines.error ? describeBotError(routines.error, gt) : gt`This bot is unavailable.`
          }
        >
          {routines.error && connected ? (
            <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={reload} />
          ) : null}
        </MEmptyState>
      </MGroupedScreen>
    );
  }
  if (
    !rows ||
    (!rows.length && canStart && (!routines.value || (!live.isSuccess && live.isPending)))
  ) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  }
  if (review) {
    const current = rows.find((row) => row.reviewId === review);
    if (!current) {
      return (
        <MGroupedScreen>
          <MEmptyState
            symbol="calendar.badge.clock"
            title={gt`Routine changed`}
            description={gt`Return to Routines to review the latest update.`}
          />
        </MGroupedScreen>
      );
    }
    const { task, watch, schedule, next, problems, openRoutine } = current;
    const problem = watch.problem;
    const openProblem =
      environmentId &&
      entry &&
      synced &&
      !removed &&
      !roster.failedIds.includes(environmentId) &&
      problem?.messageId &&
      chat &&
      chat.archivedAt === null &&
      chat.deletedAt === null &&
      project &&
      project.archivedAt == null &&
      task.botId === entry.bot.id &&
      task.threadId === problem.threadId &&
      chat.id === problem.threadId &&
      chat.projectId === task.projectId &&
      (entry.bot.projectId === null || entry.bot.projectId === chat.projectId)
        ? {
            environmentId,
            open: () => {
              requestThreadMessageJump(
                scopedThreadKey(environmentId, problem.threadId),
                problem.messageId,
              );
              startOpeningEnvironmentThread(environmentId, problem.threadId);
              navigation.goBack();
              openChat({ environmentId, threadId: problem.threadId });
            },
          }
        : null;
    return (
      <BotRoutineReview
        task={task}
        schedule={schedule}
        next={next}
        activity={watch.activity}
        problems={problems}
        openProblem={openProblem}
        botId={params.botId}
        retryHost={
          presentation?.entry.enabled &&
          directMain &&
          openProblem &&
          entry.bot.enabled &&
          canOperate &&
          live.isSuccess &&
          task.enabled &&
          !task.blockedByPolicy
            ? {
                environmentId: entry.environmentId,
                key: JSON.stringify([
                  key,
                  review,
                  task.updatedAt,
                  entry.bot.projectId,
                  entry.bot.createdAt,
                ]),
                current: () => activeReview.current === review && currentHost(key),
                refresh: live.refresh,
              }
            : null
        }
        openConnections={
          canSeeAccounts && task.botId === params.botId
            ? () => navigation.navigate("BotConnections", params)
            : null
        }
        openRoutine={openRoutine}
        canOperate={canOperate}
      />
    );
  }
  const name = entry?.bot.name ?? "";
  if (rows.length === 0 && !target) {
    return (
      <MGroupedScreen keyboard>
        {reminders}
        <MEmptyState
          symbol="calendar.badge.clock"
          title={gt`No Routines`}
          description={
            !canOperate
              ? gt`This device can view scheduled tasks on this machine but can't change them.`
              : !entry?.bot.enabled
                ? gt`A paused bot keeps its chat and memory but runs no routines and takes no messages.`
                : gt`To add a routine, ask ${{ name }} in its chat.`
          }
        />
      </MGroupedScreen>
    );
  }
  const pending = rows.filter((row) => row.needsReview);
  const other = rows.filter((row) => !row.needsReview);
  const rowView = ({
    task,
    watch,
    schedule,
    next,
    reviewId,
    problems,
    needsReview,
    openRoutine,
  }: (typeof rows)[number]) => {
    const status = problems.length
      ? problems
          .map((problem) =>
            [
              [problem.title, routineProblemDate(problem), problem.reviewed && gt`Reviewed`]
                .filter(Boolean)
                .join(" · "),
              problem.history,
            ]
              .filter(Boolean)
              .join("\n"),
          )
          .join("\n")
      : watch.summary;
    const contextLabel =
      task.matterTrigger?.type !== "watch" && task.matterTrigger?.type !== "gmail"
        ? task.inChat
          ? gt`Runs in chat`
          : gt`Isolated`
        : null;
    return (
      <MRow
        key={task.id}
        title={task.title}
        subtitle={[status, next, [schedule, contextLabel].filter(Boolean).join(" · ")]
          .filter(Boolean)
          .join("\n")}
        detailColor="secondaryInk"
        icon={
          needsReview || watch.failed
            ? { name: "exclamationmark.triangle.fill", tile: MatterColors.red }
            : { name: "clock", tile: MatterColors.indigo }
        }
        {...(reviewId ? { accessibilityHint: gt`Review this routine.` } : {})}
        onPress={reviewId ? () => setReview(reviewId) : openRoutine}
      />
    );
  };
  const footer =
    starters.length || !canOperate || !entry?.bot.enabled
      ? undefined
      : gt`To add a routine, ask ${{ name }} in its chat.`;
  return (
    <MGroupedScreen keyboard>
      {pending.length ? (
        <MSection
          header={gt`Needs review`}
          captionInk={MatterColors.secondaryInk}
          footer={other.length ? undefined : footer}
        >
          {pending.map(rowView)}
        </MSection>
      ) : null}
      {other.length ? (
        <MSection
          {...(pending.length ? { header: gt`Routines` } : {})}
          captionInk={MatterColors.secondaryInk}
          footer={footer}
        >
          {other.map(rowView)}
        </MSection>
      ) : null}
      {reminders}
      {entry && target && starters.length > 0 ? (
        <MSection
          header={gt`Suggested routines`}
          captionInk={MatterColors.secondaryInk}
          footer={gt`Each suggestion opens a paused draft for ${{ name }}. Turn it on and save to start.`}
        >
          {starters.map((starter) => (
            <MRow
              key={starter.title}
              icon={starterIcons[starter.kind]}
              title={starter.title}
              subtitle={starter.description}
              detailColor="secondaryInk"
              accessory="chevron"
              accessibilityHint={gt`Opens a routine for review.`}
              onPress={() => openStarter(key, starter)}
            />
          ))}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    paddingTop: 96,
    alignItems: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
});
