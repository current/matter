import type { MatterRoutineEventType, ScheduledTask } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";

import type { MessageResolver } from "../../../../../i18n/messages";
import { MRow, MSection } from "../../ui/MList";

const EVENT_LABELS: Record<MatterRoutineEventType, string> = {
  "thread.completed": msg("A thread finishes"),
  "thread.failed": msg("A thread fails"),
  "thread.needs_input": msg("A thread needs input"),
  "bot.message": msg("A bot gets a message from another bot"),
  "pull_request.changed": msg("A pull request changes state"),
  "email.received": msg("An email arrives"),
};

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** A watch or event routine's one-line summary, or null for a plain schedule. */
export function describeMatterTrigger(
  task: ScheduledTask,
  resolve: MessageResolver,
): string | null {
  const trigger = task.matterTrigger;
  if (trigger?.type === "watch") {
    const host = hostOf(trigger.url);
    return task.schedule.type === "interval"
      ? resolve(
          msg`Watches ${{ host }} every ${{ minutes: Math.round(task.schedule.everyMs / 60_000) }} min`,
        )
      : resolve(msg`Watches ${{ host }}`);
  }
  if (trigger?.type === "event") {
    const [only] = trigger.events;
    return trigger.events.length === 1 && only
      ? resolve(EVENT_LABELS[only])
      : resolve(msg`On ${{ count: trigger.events.length }} kinds of events`);
  }
  return null;
}

/** What starts a watch, event or guarded-webhook routine. Read-only: the desktop app edits it. */
export function MatterRoutineTriggerSection(props: { readonly task: ScheduledTask | null }) {
  const gt = useGT();
  const m = useMessages();
  const trigger = props.task?.matterTrigger;
  if (!trigger) return null;
  const footer = gt`Change how this routine starts in Matter on the desktop.`;
  if (trigger.type === "watch") {
    const watch = props.task?.matterWatch;
    const compare =
      trigger.extract.kind === "selector"
        ? trigger.extract.selector
        : trigger.extract.kind === "json"
          ? trigger.extract.path
          : gt`Page text`;
    return (
      <MSection header={gt`Starts When a Page Changes`} footer={footer}>
        <MRow title={gt`Address`} subtitle={trigger.url} subtitleLines={2} />
        <MRow title={gt`Compares`} value={compare} />
        {watch?.error ? <MRow title={gt`Last Check`} subtitle={watch.error} /> : null}
        {watch?.preview ? (
          <MRow title={gt`Last Seen`} subtitle={watch.preview} subtitleLines={3} />
        ) : null}
      </MSection>
    );
  }
  if (trigger.type === "event") {
    return (
      <MSection header={gt`Starts On an Event`} footer={footer}>
        {trigger.events.map((event) => (
          <MRow key={event} title={m(EVENT_LABELS[event])} />
        ))}
        {trigger.events.some((event) => event !== "email.received") ? (
          <MRow
            title={gt`Projects`}
            value={trigger.projectId === null ? gt`Any` : gt`This bot's project`}
          />
        ) : null}
        {trigger.fromContains ? (
          <MRow title={gt`From Contains`} value={trigger.fromContains} />
        ) : null}
        {trigger.subjectContains ? (
          <MRow title={gt`Subject Contains`} value={trigger.subjectContains} />
        ) : null}
      </MSection>
    );
  }
  return (
    <MSection header={gt`Webhook Checks`} footer={footer}>
      <MRow title={gt`Bearer Token`} value={trigger.bearer ? gt`Required` : gt`Off`} />
      <MRow title={gt`Refuse Replays`} value={trigger.replayProtection ? gt`On` : gt`Off`} />
      <MRow title={gt`Pass the Payload`} value={trigger.passPayload ? gt`On` : gt`Off`} />
    </MSection>
  );
}
