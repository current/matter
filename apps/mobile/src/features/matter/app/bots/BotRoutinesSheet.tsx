import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useProject } from "../../../../state/entities";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import { useEnvironmentQuery } from "../../../../state/query";
import { serverEnvironment } from "../../../../state/server";
import { useEnvironmentScope, useEnvironmentSessionId } from "../../../../state/session";
import { useEnvironmentShellReadiness, useShellRemovedThread } from "../../../../state/shell";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { useScheduledTaskThread } from "../../../settings/scheduled-task-editor";
import { startScheduledTaskEditor } from "../../../settings/scheduled-task-editor-state";
import { formatNextScheduledTaskRun } from "../../../settings/scheduledTaskPresentation";
import { requestThreadMessageJump } from "../../../threads/threadMessageJump";
import { botGmail } from "../api/matterBotConnections";
import { matterBotsActions, useMachineBot, useMatterBots } from "../api/matterBots";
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
import {
  routineAlreadyExists,
  routineChat,
  routineDraft,
  routineStarters,
} from "./botRoutineStarters";
import { botWatchSummary } from "./botWatchSummary";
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
  const openChat = useOpenChat();
  const tintFill = useMatterTintFill();
  const { params } = useMatterRoute<MatterRootParamList, "BotRoutines">();
  const entry = useMachineBot(params.environmentId, params.botId);
  const roster = useMatterBots();
  const [now] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Done is a native bar item
  useLayoutEffect(() => {
    navigation.setOptions({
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
  }, [navigation, gt, tintFill]);
  const environmentId = entry?.environmentId ?? null;
  const session = useEnvironmentSessionId(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canSeeAccounts = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const { synced } = useEnvironmentShellReadiness(environmentId);
  const connected = canRead && presentation?.connection.phase === "connected";
  const config = presentation?.serverConfig;
  const key = JSON.stringify([environmentId, params.botId, session, connected]);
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
  const canStart =
    connected &&
    synced &&
    canOperate &&
    entry?.bot.enabled &&
    entry.bot.mainThreadId !== null &&
    !roster.failedIds.includes(entry.environmentId) &&
    config?.environment.capabilities.scheduledTaskThreadModes === true;
  // Share the editor's subscription before a starter opens, including additions on another device.
  const live = useEnvironmentQuery(
    canStart && environmentId
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
  );
  const tasks = live.data?.tasks.filter((task) => task.botId === params.botId) ?? routines.value;
  const rows = tasks?.map((task) => ({ task, watch: botWatchSummary(task, m) }));
  const threadId = entry?.bot.mainThreadId ?? null;
  const removed = useShellRemovedThread(environmentId, threadId);
  const chat = useScheduledTaskThread(
    connected && (canStart || rows?.some(({ watch }) => watch?.problem)) ? environmentId : null,
    threadId,
  );
  const project = useProject(
    environmentId && chat ? scopeProjectRef(environmentId, chat.projectId) : null,
  );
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh the HTTP fallback when the editor closes without a live subscription
  useEffect(() => {
    if (!canStart) return navigation.addListener("focus", reload);
  }, [canStart, navigation, reload]);
  if (routines.error !== null || (!entry && roster.loaded) || (entry && !connected)) {
    return (
      <MGroupedScreen>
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
  const name = entry?.bot.name ?? "";
  const starters =
    entry && target && tasks
      ? routineStarters(
          entry.bot,
          managedCapabilityDenial(config?.managedPolicy, "webhookTasks", m) === undefined,
          showGmail ? (grants.value ?? []) : [],
          m,
        ).filter((starter) => !routineAlreadyExists(starter, entry.bot.id, tasks))
      : [];
  if (rows.length === 0 && !target) {
    return (
      <MGroupedScreen>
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
  return (
    <MGroupedScreen>
      {rows.length > 0 ? (
        <MSection
          footer={
            starters.length || !canOperate || !entry?.bot.enabled
              ? undefined
              : gt`To add a routine, ask ${{ name }} in its chat.`
          }
        >
          {rows.map(({ task, watch }) => {
            const schedule = describeSchedule(task, live.data?.timeZone, m, locale);
            const failed = watch?.failed ?? task.lastRunStatus === "failed";
            const problem = watch?.problem;
            const openProblem =
              environmentId &&
              entry &&
              problem?.messageId &&
              chat &&
              task.botId === entry.bot.id &&
              task.threadId === problem.threadId &&
              chat.id === problem.threadId &&
              chat.projectId === task.projectId &&
              (entry.bot.projectId === null || entry.bot.projectId === chat.projectId)
                ? () => {
                    requestThreadMessageJump(
                      scopedThreadKey(environmentId, problem.threadId),
                      problem.messageId,
                    );
                    startOpeningEnvironmentThread(environmentId, problem.threadId);
                    navigation.goBack();
                    openChat({ environmentId, threadId: problem.threadId });
                  }
                : null;
            const subtitle = !task.enabled
              ? gt`${{ schedule }} · Paused`
              : task.nextRunAt
                ? gt`${{ schedule }} · ${{ nextRun: formatNextScheduledTaskRun(task.nextRunAt, now, m) }}`
                : schedule;
            return (
              <MRow
                key={task.id}
                title={task.title}
                subtitle={[
                  subtitle,
                  watch?.summary,
                  problem && !openProblem && gt`Chat unavailable`,
                ]
                  .filter(Boolean)
                  .join("\n")}
                subtitleLines={watch ? 0 : 2}
                detailColor={watch ? "secondaryInk" : "secondaryLabel"}
                icon={{
                  name: failed ? "exclamationmark.triangle.fill" : "clock",
                  tile: failed ? MatterColors.red : MatterColors.indigo,
                }}
                accessory={
                  openProblem ? (
                    <View style={styles.chatAction}>
                      <MButton
                        variant="plain"
                        size="small"
                        title={gt`Open chat`}
                        accessibilityLabel={gt`Open chat for the last problem with ${{ title: task.title }}`}
                        onPress={openProblem}
                      />
                    </View>
                  ) : (
                    "chevron"
                  )
                }
                onPress={() =>
                  navigation.navigate("BotRoutine", {
                    screen: "ScheduledTask",
                    params: { environmentId: params.environmentId, taskId: task.id },
                  })
                }
              />
            );
          })}
        </MSection>
      ) : null}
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
              onPress={() => {
                startScheduledTaskEditor({
                  environmentId: entry.environmentId,
                  environmentLabel: entry.machineLabel,
                  ...routineDraft(entry.bot, target, starter),
                });
                navigation.navigate("BotRoutine", {
                  screen: "ScheduledTask",
                  params: { environmentId: entry.environmentId },
                });
              }}
            />
          ))}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  chatAction: { maxWidth: "40%" },
  loading: {
    flex: 1,
    paddingTop: 96,
    alignItems: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
});
