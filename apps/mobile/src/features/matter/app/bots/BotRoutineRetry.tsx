import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterRoutineWatchState } from "@t3tools/contracts/matterRoutineTriggers";
import { isMatterBotDirectChat } from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Equal from "effect/Equal";
import { useGT, useMessages } from "gt-react-native";
import { watchRetryLabels } from "@t3tools/client-runtime/matter/bot-watch";
import { useLayoutEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { isAppActive } from "../../../../lib/appState";
import { useDeadlinePassed } from "../../../../lib/clock";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentPresentations } from "../../../../state/presentation";
import { environmentProjects } from "../../../../state/projects";
import { serverEnvironment } from "../../../../state/server";
import { environmentSession, readEnvironmentScope } from "../../../../state/session";
import { environmentShell } from "../../../../state/shell";
import { environmentThreadShells, threadFamilies } from "../../../../state/threads";
import { MButton } from "../ui/MButton";
import { MRow } from "../ui/MList";
import { MText } from "../ui/MText";
import { createRoutineRetry, routineRetry, type RetryView } from "./botRoutineRetry.logic";
import { routineDate } from "./botWatchSummary";

type Turn = NonNullable<MatterRoutineWatchState["lastProblem"]>;

export type RetryHost = {
  environmentId: EnvironmentId;
  key: string;
  current: () => boolean;
  refresh: () => void;
};

function RetryOutcome({ turn }: { turn: Turn }) {
  const m = useMessages();
  return (
    <MRow
      title={m(watchRetryLabels[turn.status])}
      subtitle={routineDate(turn.startedAt)}
      detailColor="secondaryInk"
    />
  );
}

type RetryProps = {
  host: RetryHost;
  botId: string;
  task: ScheduledTask;
  turn: Turn;
};

function currentRetry({ host, task, turn, botId }: RetryProps) {
  const { environmentId } = host;
  if (
    !isAppActive() ||
    !host.current() ||
    !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
  )
    return false;
  const machine = appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId));
  const shell = appAtomRegistry.get(environmentShell.stateValueAtom(environmentId));
  const project = appAtomRegistry.get(
    environmentProjects.projectAtom(scopeProjectRef(environmentId, task.projectId)),
  );
  const { threadId } = turn;
  const row = appAtomRegistry.get(
    environmentThreadShells.threadShellAtom({ environmentId, threadId }),
  );
  const family = row
    ? null
    : appAtomRegistry.get(threadFamilies.familyAtom(environmentId, threadId));
  const main =
    row?.source ??
    (family?._tag === "Success" && family.value.threads.find((item) => item.id === threadId));
  const live = appAtomRegistry.get(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const latest = live._tag === "Success" && live.value.tasks.find((item) => item.id === task.id);
  const offer = latest && routineRetry(latest, botId, turn);
  return !!(
    machine?.entry.enabled &&
    machine.connection.phase === "connected" &&
    shell.status === "live" &&
    !shell.removedAt.has(threadId) &&
    main &&
    main.projectId === task.projectId &&
    isMatterBotDirectChat(main, threadId) &&
    main.handoff?.state !== "departing" &&
    project &&
    project.archivedAt == null &&
    latest &&
    latest.enabled &&
    !latest.blockedByPolicy &&
    latest.createdAt === task.createdAt &&
    latest.updatedAt === task.updatedAt &&
    latest.projectId === task.projectId &&
    Equal.equals(latest.matterTrigger, task.matterTrigger) &&
    offer &&
    !offer.turn
  );
}

export function BotRoutineRetry(props: RetryProps) {
  const session = useAtomValue(environmentSession.sessionStateValueAtom(props.host.environmentId));
  const expired = useDeadlinePassed(session?.expiresAt?.epochMilliseconds ?? null);
  return session && !expired ? <RetryAction {...props} /> : null;
}

function RetryAction(props: RetryProps) {
  const gt = useGT();
  const { host, botId, task, turn } = props;
  const [view, setView] = useState<RetryView>({ status: "idle" });
  const [flow] = useState(() =>
    createRoutineRetry(
      {
        environmentId: host.environmentId,
        botId,
        taskId: task.id,
        messageId: turn.messageId,
        runId: turn.runId,
      },
      view,
      setView,
      () => currentRetry(props),
      host.refresh,
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abort the host request and retire native callbacks when this review leaves the screen
  useLayoutEffect(() => flow.mount(), [flow]);

  if (view.status === "recorded") return <RetryOutcome turn={view.turn} />;
  if (view.status === "loading" || view.status === "sending") {
    return (
      <MRow
        title={view.status === "loading" ? gt`Loading original message…` : gt`Requesting retry…`}
        accessory="spinner"
      />
    );
  }
  if (view.status === "ready") {
    return (
      <View style={styles.review}>
        <MText variant="headline" accessibilityRole="header">
          {task.title}
        </MText>
        <MText variant="footnote" color="secondaryInk">
          {gt`Original message · ${{ date: routineDate(turn.startedAt) }}`}
        </MText>
        <MText selectable>{view.text}</MText>
        <MText variant="subheadline" color="secondaryInk">
          {gt`The bot will receive this same message in Main without another check. It may repeat actions it already took.`}
        </MText>
        <View style={styles.actions}>
          <MButton
            title={gt`Cancel`}
            size="small"
            variant="plain"
            onPress={() => flow.cancel(view)}
          />
          <MButton
            title={gt`Ask Again Once`}
            size="small"
            onPress={() => void flow.request(view)}
          />
        </View>
      </View>
    );
  }
  const error =
    view.status === "uncertain"
      ? gt`Couldn’t confirm the retry. Review again to check whether it was recorded.`
      : view.status === "unavailable"
        ? gt`Retry unavailable. Review again to check the latest status.`
        : view.status === "error"
          ? gt`Couldn’t load the retry. Try again.`
          : null;
  return (
    <MRow
      action
      title={gt`Review retry…`}
      subtitle={error}
      detailColor="secondaryInk"
      accessory="none"
      onPress={() => void flow.request(view)}
    />
  );
}

const styles = StyleSheet.create({
  review: { paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "flex-end" },
});
