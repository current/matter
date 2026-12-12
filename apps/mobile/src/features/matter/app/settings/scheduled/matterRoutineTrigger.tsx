import type { MatterRoutineEventType, ScheduledTask } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, PlatformColor, StyleSheet, View } from "react-native";

import type { MessageResolver } from "../../../../../i18n/messages";
import { useNowMinuteMs } from "../../../../../lib/clock";
import { relativeTime } from "../../../../../lib/time";
import { selectionHaptic } from "../../ui/haptics";
import { MRow, MSection, MSwitchRow, useMatterRowTextEdge } from "../../ui/MList";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterSpace, useMatterTint } from "../../ui/tokens";
import { MSegmentedRow, MTextFieldRow } from "../kit/MSettingsRows";
import { FieldRow, Footer } from "./ScheduledTaskFields";
import {
  MATTER_EVENT_TYPES,
  type MatterTriggerDraft,
  type MatterTriggerKind,
  type MatterWatchExtractKind,
  matterWatchErrorField,
  validWatchInterval,
} from "./matterRoutineTriggerDraft";

const EVENT_LABELS: Record<MatterRoutineEventType, string> = {
  "thread.completed": msg("A thread finishes"),
  "thread.failed": msg("A thread fails"),
  "thread.needs_input": msg("A thread needs input"),
  "bot.message": msg("A bot gets a message from another bot"),
  "pull_request.changed": msg("A pull request changes state"),
  "email.received": msg("An email arrives"),
};

const EVENT_HINTS: Record<MatterRoutineEventType, string> = {
  "thread.completed": msg("Any chat's turn completes."),
  "thread.failed": msg("A chat's turn errors out."),
  "thread.needs_input": msg("A chat waits on an approval or a question."),
  "bot.message": msg("Crew members talking to each other."),
  "pull_request.changed": msg("Checks, review, draft or merge state of a tracked pull request."),
  "email.received": msg("Mail reaches this bot's own inbox."),
};

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** A routine's one-line summary, or null for a plain schedule. */
export function describeMatterTrigger(
  task: ScheduledTask,
  resolve: MessageResolver,
): string | null {
  const trigger = task.matterTrigger;
  if (trigger?.type === "gmail" && task.schedule.type === "interval") {
    const minutes = Math.round(task.schedule.everyMs / 60_000);
    const summary = resolve(
      msg`Checks Gmail for new mail every ${{ minutes }} min · ${{ email: trigger.email }}`,
    );
    return trigger.query ? summary + " · " + trigger.query : summary;
  }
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

type Change = (update: (current: MatterTriggerDraft) => MatterTriggerDraft) => void;

function CheckIntervalRow(props: {
  readonly intervalMinutes: string;
  readonly onIntervalChange: (minutes: string) => void;
  readonly error: string | null;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  return (
    <FieldRow
      stacked
      title={gt`Check Every (Minutes, 15 or More)`}
      value={props.intervalMinutes}
      keyboardType="number-pad"
      disabled={props.disabled}
      invalid={!validWatchInterval(props.intervalMinutes)}
      error={props.error}
      showsError
      onChangeText={props.onIntervalChange}
    />
  );
}

export function MatterRoutineTriggerSections(props: {
  readonly task: ScheduledTask | null;
  readonly draft: MatterTriggerDraft;
  readonly onChange: Change;
  readonly supportsGmailQuery: boolean;
  readonly onKind: (kind: MatterTriggerKind) => void;
  readonly intervalMinutes: string;
  readonly onIntervalChange: (minutes: string) => void;
  readonly error: string | null;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { draft, onChange, disabled } = props;
  if (draft.kind === "gmail") {
    return (
      <MSection
        header={gt`Starts`}
        footer={
          props.supportsGmailQuery ? (
            <Footer>{gt`Use braces to match any keyword, like ${{ example: "{tuition exams}" }}. Leave blank for all new inbox mail.`}</Footer>
          ) : undefined
        }
      >
        <MRow title={gt`New Mail in Gmail`} subtitle={draft.gmail} detailColor="secondaryInk" />
        {props.supportsGmailQuery || draft.gmailQuery ? (
          <FieldRow
            stacked
            multiline
            title={gt`Gmail filter`}
            value={draft.gmailQuery ?? ""}
            placeholder={gt`All new inbox mail`}
            error={validWatchInterval(props.intervalMinutes) ? props.error : null}
            showsError
            disabled={disabled || !props.supportsGmailQuery}
            autoCapitalize="none"
            onChangeText={(gmailQuery) => onChange((current) => ({ ...current, gmailQuery }))}
          />
        ) : null}
        <CheckIntervalRow
          {...props}
          error={validWatchInterval(props.intervalMinutes) ? null : props.error}
        />
      </MSection>
    );
  }
  return (
    <>
      <MSection
        header={gt`Starts`}
        footer={
          draft.kind === "schedule" ? (
            <Footer error={props.error}>
              {gt`Runs at the times below, or when a webhook calls it.`}
            </Footer>
          ) : undefined
        }
      >
        <MSegmentedRow
          choices={[
            { value: "schedule" as const, label: gt({ context: "routine trigger" })`Schedule` },
            { value: "watch" as const, label: gt({ context: "routine trigger" })`Page Change` },
            { value: "event" as const, label: gt({ context: "routine trigger" })`Event` },
          ]}
          selected={draft.kind}
          disabled={disabled}
          onSelect={props.onKind}
        />
      </MSection>
      {draft.kind === "watch" ? (
        <WatchSections {...props} />
      ) : draft.kind === "event" ? (
        <EventSection draft={draft} onChange={onChange} disabled={disabled} error={props.error} />
      ) : null}
    </>
  );
}

function WatchSections(props: {
  readonly task: ScheduledTask | null;
  readonly draft: MatterTriggerDraft;
  readonly onChange: Change;
  readonly intervalMinutes: string;
  readonly onIntervalChange: (minutes: string) => void;
  readonly error: string | null;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { draft, onChange, disabled } = props;
  const watch = props.task?.matterTrigger?.type === "watch" ? props.task.matterWatch : undefined;
  const now = useNowMinuteMs(watch?.checkedAt != null);
  const status = watch?.checkedAt
    ? watch.changedAt
      ? gt`Checked ${{ checked: relativeTime(watch.checkedAt, now, m) }} ago · changed ${{ changed: relativeTime(watch.changedAt, now, m) }} ago.`
      : gt`Checked ${{ checked: relativeTime(watch.checkedAt, now, m) }} ago. No change yet.`
    : gt`The first check records what the page shows now. Later checks run the routine only when that changes, with both versions in the prompt.`;
  const how = gt`Matter fetches the address without a browser, asks only for changes and waits longer after errors. Put ${{ old: "{{watch.old}}" }}, ${{ next: "{{watch.new}}" }} or ${{ url: "{{watch.url}}" }} in the prompt to place the values yourself.`;
  // The explanation closes the editor: under Last Check when there is one, else under Page.
  const lastCheck = Boolean(watch?.error || watch?.preview);
  // The field the error is about, for the form to scroll to and VoiceOver to land on.
  const errorField =
    props.error === null ? null : matterWatchErrorField(draft, props.intervalMinutes);
  const errorAt = (field: typeof errorField) => (errorField === field ? props.error : null);
  return (
    <>
      <MSection
        header={gt`Page`}
        // Each field prints its own error: the footer is rows away at the largest text sizes.
        footer={<Footer>{lastCheck ? status : `${status}\n\n${how}`}</Footer>}
      >
        <FieldRow
          stacked
          multiline
          title={gt`Page or API Address`}
          value={draft.url}
          placeholder="https://example.com/status"
          keyboardType="url"
          disabled={disabled}
          error={errorAt("url")}
          showsError
          onChangeText={(url) => onChange((current) => ({ ...current, url }))}
        />
        <MSegmentedRow
          title={gt`Compare`}
          choices={[
            { value: "page" as const, label: gt`Page Text` },
            { value: "selector" as const, label: gt`Selector` },
            { value: "json" as const, label: gt`JSON Value` },
          ]}
          selected={draft.extractKind}
          disabled={disabled}
          onSelect={(extractKind: MatterWatchExtractKind) =>
            onChange((current) => ({ ...current, extractKind }))
          }
        />
        {draft.extractKind === "selector" ? (
          <FieldRow
            stacked
            title={gt`CSS Selector`}
            value={draft.selector}
            placeholder="#price .amount"
            disabled={disabled}
            error={errorAt("selector")}
            showsError
            onChangeText={(selector) => onChange((current) => ({ ...current, selector }))}
          />
        ) : draft.extractKind === "json" ? (
          <FieldRow
            stacked
            title={gt`JSON Path`}
            value={draft.jsonPath}
            placeholder="data.items[].status"
            disabled={disabled}
            error={errorAt("jsonPath")}
            showsError
            onChangeText={(jsonPath) => onChange((current) => ({ ...current, jsonPath }))}
          />
        ) : null}
        <CheckIntervalRow {...props} error={errorAt("interval")} />
      </MSection>
      {watch && lastCheck ? (
        <MSection header={gt`Last Check`} footer={<Footer>{how}</Footer>}>
          {watch.error ? (
            <View style={styles.note}>
              <MSymbol
                name="exclamationmark.triangle.fill"
                size={15}
                type="hierarchical"
                color="orange"
              />
              <MText variant="subheadline" style={styles.grow}>
                {watch.error}
              </MText>
            </View>
          ) : null}
          {watch.preview ? (
            <View style={styles.note}>
              <MText
                variant="footnote"
                color="secondaryLabel"
                numberOfLines={4}
                style={[styles.grow, styles.mono]}
              >
                {watch.preview}
              </MText>
            </View>
          ) : null}
        </MSection>
      ) : null}
    </>
  );
}

function EventSection(props: {
  readonly draft: MatterTriggerDraft;
  readonly onChange: Change;
  readonly error: string | null;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { draft, onChange, disabled } = props;
  return (
    <>
      <MSection
        header={gt`Events`}
        footer={
          <Footer error={props.error}>
            {gt`The event's details follow the prompt. A routine never fires on its own chat, and a run an event started never starts another.`}
          </Footer>
        }
      >
        {MATTER_EVENT_TYPES.map((type) => (
          <EventRow
            key={type}
            title={m(EVENT_LABELS[type])}
            subtitle={m(EVENT_HINTS[type])}
            checked={draft.events.includes(type)}
            disabled={disabled}
            onToggle={() =>
              onChange((current) => ({
                ...current,
                events: current.events.includes(type)
                  ? current.events.filter((event) => event !== type)
                  : [...current.events, type],
              }))
            }
          />
        ))}
      </MSection>
      {draft.events.includes("email.received") ? (
        <MSection
          header={gt`Email Filters`}
          footer={gt`Both ignore case. Leave empty to match any mail.`}
        >
          <MTextFieldRow
            title={gt`From Contains`}
            value={draft.emailFrom}
            placeholder={gt`Any sender`}
            disabled={disabled}
            autoCapitalize="none"
            onChangeText={(emailFrom) => onChange((current) => ({ ...current, emailFrom }))}
          />
          <MTextFieldRow
            title={gt`Subject Contains`}
            value={draft.emailSubject}
            placeholder={gt`Any subject`}
            disabled={disabled}
            onChangeText={(emailSubject) => onChange((current) => ({ ...current, emailSubject }))}
          />
        </MSection>
      ) : null}
      {draft.events.some((type) => type !== "email.received") ? (
        <MSection footer={gt`Ignore chats in other projects.`}>
          <MSwitchRow
            title={gt`Only This Project`}
            value={draft.projectOnly}
            disabled={disabled}
            onValueChange={(projectOnly) => onChange((current) => ({ ...current, projectOnly }))}
          />
        </MSection>
      ) : null}
    </>
  );
}

/** One of several picks: a checkmark that toggles, as Reminders' multi-select list rows do. */
function EventRow(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}) {
  const tint = useMatterTint();
  const onTextLayout = useMatterRowTextEdge();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={props.title}
      accessibilityHint={props.subtitle}
      accessibilityState={{ checked: props.checked, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => {
        selectionHaptic();
        props.onToggle();
      }}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <View style={styles.grow} onLayout={onTextLayout}>
        <MText color={props.disabled ? "tertiaryLabel" : "label"}>{props.title}</MText>
        <MText variant="footnote" color="secondaryLabel">
          {props.subtitle}
        </MText>
      </View>
      <View style={styles.check}>
        {props.checked ? (
          <MSymbol name="checkmark" size={17} weight="semibold" tintColor={tint} />
        ) : null}
      </View>
    </Pressable>
  );
}

/** The guarded webhook's extra checks, under a webhook schedule's own sections. */
export function MatterWebhookOptionsSection(props: {
  readonly draft: MatterTriggerDraft;
  readonly onChange: Change;
  readonly hasStoredBearer: boolean;
  readonly error: string | null;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { draft, onChange, disabled } = props;
  return (
    <MSection
      header={gt`Webhook Checks`}
      footer={
        <Footer>
          {draft.bearer
            ? props.hasStoredBearer && draft.bearerSecret.length === 0
              ? gt`A token is saved. Requests need the header Authorization: Bearer <token> as well as the URL. Type a new token to replace it.`
              : gt`Requests need the header Authorization: Bearer <token> as well as the URL.`
            : null}
        </Footer>
      }
    >
      <MSwitchRow
        title={gt`Require a Bearer Token`}
        value={draft.bearer}
        disabled={disabled}
        onValueChange={(bearer) => onChange((current) => ({ ...current, bearer }))}
      />
      {draft.bearer ? (
        <FieldRow
          title={gt`Token`}
          secure
          value={draft.bearerSecret}
          placeholder={props.hasStoredBearer ? gt`Saved` : gt`Shared token`}
          disabled={disabled}
          // The one thing these checks can refuse a save over is a missing token. Its reason
          // sits under the field: the footer is two tall rows away at the largest text sizes.
          error={props.error}
          showsError
          onChangeText={(bearerSecret) => onChange((current) => ({ ...current, bearerSecret }))}
        />
      ) : null}
      <MSwitchRow
        title={gt`Refuse Replays`}
        subtitle={gt`An exact copy of a request accepted in the last day is refused.`}
        value={draft.replayProtection}
        disabled={disabled}
        onValueChange={(replayProtection) =>
          onChange((current) => ({ ...current, replayProtection }))
        }
      />
      <MSwitchRow
        title={gt`Pass the Payload`}
        subtitle={gt`Adds the request body to a prompt with no placeholders.`}
        value={draft.passPayload}
        disabled={disabled}
        onValueChange={(passPayload) => onChange((current) => ({ ...current, passPayload }))}
      />
    </MSection>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  pressed: { backgroundColor: PlatformColor("systemGray4") },
  note: {
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  grow: { flex: 1, minWidth: 0, gap: 1 },
  check: { width: 20, alignItems: "center" },
  mono: { fontFamily: "Menlo" },
});
