import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useGT } from "gt-react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { environmentThreadDetails } from "../../../../state/threads";
import { useQuietThreadStructure } from "../../../../state/use-thread-detail";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";
import { BotRoutineRetry, type RetryHost } from "./BotRoutineRetry";
import { routineRetry } from "./botRoutineRetry.logic";
import { setRoutineReviewed } from "./botRoutineReviews";
import {
  routineDate,
  routineProblemDate,
  routineOriginalAvailable,
  type RoutineProblem,
} from "./botWatchSummary";

type OriginalTarget = { environmentId: EnvironmentId; open: () => void };

function OriginalMessage(props: {
  target: OriginalTarget;
  task: ScheduledTask;
  turn: NonNullable<RoutineProblem["turn"]>;
}) {
  const gt = useGT();
  const { task, target, turn } = props;
  const ref = { environmentId: target.environmentId, threadId: turn.threadId };
  const structure = useQuietThreadStructure(ref);
  const history = useAtomValue(environmentThreadDetails.historyAtom(ref));
  const status = useAtomValue(environmentThreadDetails.statusAtom(ref));
  const error = useAtomValue(environmentThreadDetails.errorAtom(ref));
  if (!error && status !== "live" && status !== "deleted") {
    return <MRow title={gt`Finding original message…`} accessory="spinner" />;
  }
  const projection = structure?.projection;
  const available =
    status === "live" &&
    !error &&
    structure?.environmentId === target.environmentId &&
    projection?.thread.id === turn.threadId &&
    projection.thread.projectId === task.projectId &&
    routineOriginalAvailable(
      task,
      turn,
      projection.messages.find((message) => message.id === turn.messageId),
      !history.error && (history.hasMoreHistory || !!history.gaps?.length),
    );
  return available ? (
    <MRow title={gt`View original message`} onPress={target.open} />
  ) : (
    <MRow title={gt`Original message unavailable`} />
  );
}

export function BotRoutineReview(props: {
  task: ScheduledTask;
  botId: string;
  retryHost: RetryHost | null;
  schedule: string;
  next: string | null;
  activity: string;
  problems: readonly (RoutineProblem & { key: string | null; reviewed: boolean })[];
  openProblem: OriginalTarget | null;
  openConnections: (() => void) | null;
  openRoutine: () => void;
  canOperate: boolean;
}) {
  const gt = useGT();
  const { task, problems } = props;
  const trigger = task.matterTrigger;
  const watch = task.matterWatch;
  const incident = task.matterIncident;
  const page = trigger?.type === "watch" ? trigger : null;
  return (
    <MGroupedScreen>
      <MSection>
        <MRow
          title={task.title}
          subtitle={[props.next, props.schedule, props.activity].filter(Boolean).join("\n")}
          detailColor="secondaryInk"
        />
      </MSection>
      {problems.map((problem) => {
        const { key, reviewed, kind, title, detail, turn, history } = problem;
        const retry = turn && routineRetry(task, props.botId, turn);
        const check =
          kind === "page_check_failed" || kind === "gmail_check_failed" || kind === "check";
        const gmail = kind === "gmail_check_failed" && trigger?.type === "gmail";
        const advice = history
          ? null
          : kind === "missed" && incident
            ? gt`Noticed ${{ date: routineDate(incident.observedAt) }}. No message was sent for this slot.`
            : check
              ? gt`This check didn’t post a message. A later check can start a new reply.`
              : turn?.status === "dispatch_failed"
                ? gt`The task didn’t reach chat.`
                : turn?.status === "stale"
                  ? gt`Work may still be running. Check the chat and queue before trying again.`
                  : kind === "scheduler"
                    ? gt`This machine didn’t identify the affected run. Check the chat and queue before trying again.`
                    : !detail
                      ? gt`Check the chat for partial work before running this routine again.`
                      : null;
        return (
          <MSection key={kind}>
            <MRow
              title={title}
              subtitle={[
                routineProblemDate(problem),
                history,
                detail,
                advice,
                turn &&
                  turn.status !== "dispatch_failed" &&
                  !props.openProblem &&
                  gt`Original message unavailable`,
              ]
                .filter(Boolean)
                .join("\n")}
              detailColor="secondaryInk"
            />
            {kind === "page_check_failed" && page ? (
              <MRow
                title={page.url}
                subtitle={
                  page.extract.kind === "selector"
                    ? gt`CSS selector · ${{ selector: page.extract.selector }}`
                    : page.extract.kind === "json"
                      ? gt`JSON path · ${{ path: page.extract.path }}`
                      : gt`Visible page text`
                }
                detailColor="secondaryInk"
              />
            ) : null}
            {kind === "page_check_failed" && page && watch?.preview && watch.changedAt ? (
              <MRow
                title={gt`Last change · ${{ date: routineDate(watch.changedAt) }}`}
                subtitle={watch.preview}
                detailColor="secondaryInk"
              />
            ) : null}
            {gmail && props.openConnections ? (
              <MRow title={gt`Review connection`} onPress={props.openConnections} />
            ) : null}
            {turn && props.openProblem ? (
              <OriginalMessage turn={turn} target={props.openProblem} task={task} />
            ) : null}
            {retry && !retry.turn && turn && props.retryHost ? (
              <BotRoutineRetry
                key={JSON.stringify([props.retryHost.key, turn.messageId, turn.runId])}
                host={props.retryHost}
                botId={props.botId}
                task={task}
                turn={turn}
              />
            ) : null}
            {key ? (
              <MRow
                action
                title={reviewed ? gt`Undo review` : gt`Mark reviewed`}
                accessory={reviewed ? "check" : "none"}
                accessibilityHint={gt`Changes the review status of ${{ title }} on this device only.`}
                onPress={() => {
                  void setRoutineReviewed(key, !reviewed).catch(() =>
                    Dialog.alert(gt`Couldn’t save review`, gt`Try again on this device.`),
                  );
                }}
              />
            ) : null}
          </MSection>
        );
      })}
      <MSection
        captionInk={MatterColors.secondaryInk}
        footer={
          problems.some((problem) => problem.key)
            ? gt`Review marks stay on this device. They don’t run or change the routine.`
            : undefined
        }
      >
        <MRow
          title={props.canOperate ? gt`Edit schedule` : gt`View routine`}
          subtitle={
            props.canOperate && task.schedule.type === "once" && !task.nextRunAt
              ? gt`To schedule another run, choose a future date and save.`
              : null
          }
          onPress={props.openRoutine}
        />
      </MSection>
    </MGroupedScreen>
  );
}
