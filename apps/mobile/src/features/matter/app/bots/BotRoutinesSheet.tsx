import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import { useEnvironmentScope } from "../../../../state/session";
import { startOpeningEnvironmentThread } from "../../../../state/threads";
import { useScheduledTaskThread } from "../../../settings/scheduled-task-editor";
import { formatNextScheduledTaskRun } from "../../../settings/scheduledTaskPresentation";
import { requestThreadMessageJump } from "../../../threads/threadMessageJump";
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
import { botWatchSummary } from "./botWatchSummary";
import { useBotRequest } from "./useBotRequest";

/**
 * A bot's routines, as Reminders lists scheduled ones: what each does and when it next runs. A row
 * opens the routine in the task editor; new ones are asked for in the bot's chat.
 */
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
  const routines = useBotRequest(
    () => matterBotsActions.routines(entry!.environmentId, params.botId),
    entry !== null,
    `${params.environmentId}:${params.botId}`,
  );
  const reload = useStableCallback(routines.reload);
  const environmentId = entry?.environmentId ?? null;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const { presentation } = useEnvironmentPresentation(environmentId);
  const rows = routines.value?.map((task) => ({ task, watch: botWatchSummary(task, m) }));
  const chat = useScheduledTaskThread(
    canRead &&
      presentation?.connection.phase === "connected" &&
      rows?.some(({ watch }) => watch?.problem)
      ? environmentId
      : null,
    entry?.bot.mainThreadId ?? null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the editor's sheet closes back onto this list, which reads its routines over HTTP
  useEffect(() => navigation.addListener("focus", reload), [navigation, reload]);
  if (routines.error !== null || (!entry && roster.loaded && !rows)) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Routines`}
          description={
            routines.error ? describeBotError(routines.error, gt) : gt`This bot is unavailable.`
          }
        />
      </MGroupedScreen>
    );
  }
  if (!rows) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  }
  const name = entry?.bot.name ?? "";
  if (rows.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="calendar.badge.clock"
          title={gt`No Routines`}
          description={gt`Ask ${{ name }} in its chat to do something on a schedule, such as “Every morning, sum up yesterday’s pull requests”.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <MSection footer={gt`To add a routine, ask ${{ name }} in its chat.`}>
        {rows.map(({ task, watch }) => {
          const schedule = describeSchedule(task, undefined, m, locale);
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
              subtitle={[subtitle, watch?.summary, problem && !openProblem && gt`Chat unavailable`]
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
