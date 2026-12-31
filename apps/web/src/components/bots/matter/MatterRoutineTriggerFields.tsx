import type { MatterRoutineWatchState } from "@t3tools/contracts/matterRoutineTriggers";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { T, useGT, useMessages } from "gt-react";
import type { ComponentType, ReactNode } from "react";

import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { Checkbox } from "../../ui/checkbox";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Switch } from "../../ui/switch";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";
import {
  MATTER_EVENT_LABELS,
  type MatterTriggerDraft,
  type MatterTriggerKind,
  type MatterWatchExtractKind,
} from "./matterRoutineTriggerDraft";

type Change = (update: (current: MatterTriggerDraft) => MatterTriggerDraft) => void;

function TriggerField({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="flex items-baseline justify-between" htmlFor={htmlFor}>
        <span>{label}</span>
        {hint ? (
          <span className="font-normal text-2xs text-muted-foreground/80">{hint}</span>
        ) : null}
      </Label>
      {children}
    </div>
  );
}

function SwitchRow({
  id,
  label,
  description,
  checked,
  onCheckedChange,
}: {
  id: string;
  label: ReactNode;
  description: ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

/** Picks how a bot routine starts; Schedule shows the regular schedule picker below it. */
export function MatterRoutineTriggerKindPicker({
  value,
  onChange,
}: {
  value: MatterTriggerKind;
  onChange: (kind: MatterTriggerKind) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Label>
        <T>Starts</T>
      </Label>
      <ToggleGroup
        aria-label={gt`How the routine starts`}
        value={[value]}
        onValueChange={(values) => {
          const kind = values[0] as MatterTriggerKind | undefined;
          if (kind === "schedule" || kind === "watch" || kind === "event") onChange(kind);
        }}
      >
        <Toggle value="schedule">
          <T>On a schedule</T>
        </Toggle>
        <Toggle value="watch">
          <T>When a page changes</T>
        </Toggle>
        <Toggle value="event">
          <T>On an event</T>
        </Toggle>
      </ToggleGroup>
    </div>
  );
}

function WatchStatus({
  watch,
  Relative,
}: {
  watch: MatterRoutineWatchState | undefined;
  Relative: ComponentType<{ value: string }>;
}) {
  if (!watch?.checkedAt) {
    return (
      <p className="text-xs text-muted-foreground">
        <T>
          The first check records what the page shows now. Later checks run the routine only when
          that changes, with both versions in the prompt.
        </T>
      </p>
    );
  }
  return (
    <div className="space-y-1 rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
      <p>
        <T>
          Checked <Relative value={watch.checkedAt} />
        </T>
        {watch.changedAt ? (
          <>
            {" · "}
            <T>
              changed <Relative value={watch.changedAt} />
            </T>
          </>
        ) : null}
      </p>
      {watch.error ? (
        <p role="alert" className="text-destructive-foreground">
          {watch.error}
        </p>
      ) : null}
      {watch.preview ? (
        <p className="line-clamp-3 whitespace-pre-wrap font-mono text-2xs">{watch.preview}</p>
      ) : null}
    </div>
  );
}

export function MatterWatchFields({
  draft,
  onChange,
  intervalMinutes,
  onIntervalChange,
  supportsGmailQuery,
  watch,
  Relative,
}: {
  draft: MatterTriggerDraft;
  onChange: Change;
  intervalMinutes: string;
  onIntervalChange: (value: string) => void;
  supportsGmailQuery: boolean;
  watch: MatterRoutineWatchState | undefined;
  Relative: ComponentType<{ value: string }>;
}) {
  const gt = useGT();
  return (
    <div className="space-y-4">
      {draft.kind === "gmail" ? (
        <>
          {supportsGmailQuery || draft.gmailQuery ? (
            <TriggerField label={gt`Gmail filter`} htmlFor="matter-gmail-query">
              <Input
                id="matter-gmail-query"
                aria-describedby="matter-gmail-hint"
                value={draft.gmailQuery ?? ""}
                placeholder={gt`All new inbox mail`}
                maxLength={256}
                disabled={!supportsGmailQuery}
                onChange={(event) => {
                  const gmailQuery = event.target.value;
                  onChange((current) => ({ ...current, gmailQuery }));
                }}
              />
              <p
                id="matter-gmail-hint"
                className="text-xs text-muted-foreground"
              >{gt`Use braces to match any keyword, like ${{ example: "{tuition exams}" }}. Leave blank for all new inbox mail.`}</p>
            </TriggerField>
          ) : null}
        </>
      ) : (
        <>
          <TriggerField label={gt`Page or API address`} htmlFor="matter-watch-url">
            <Input
              id="matter-watch-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              placeholder="https://example.com/status"
              value={draft.url}
              onChange={(event) => onChange((current) => ({ ...current, url: event.target.value }))}
            />
          </TriggerField>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>
              <T>Compare</T>
            </Label>
            <ToggleGroup
              aria-label={gt`What to compare`}
              variant="outline"
              size="sm"
              value={[draft.extractKind]}
              onValueChange={(values) => {
                const kind = values[0] as MatterWatchExtractKind | undefined;
                if (kind) onChange((current) => ({ ...current, extractKind: kind }));
              }}
            >
              <Toggle value="page">
                <T>Page text</T>
              </Toggle>
              <Toggle value="selector">
                <T>CSS selector</T>
              </Toggle>
              <Toggle value="json">
                <T>JSON value</T>
              </Toggle>
            </ToggleGroup>
          </div>
          {draft.extractKind === "selector" ? (
            <TriggerField
              label={gt`Selector`}
              hint={gt`tags, #ids, .classes, [attributes]`}
              htmlFor="matter-watch-selector"
            >
              <Input
                id="matter-watch-selector"
                autoComplete="off"
                spellCheck={false}
                placeholder="#price .amount"
                value={draft.selector}
                onChange={(event) =>
                  onChange((current) => ({ ...current, selector: event.target.value }))
                }
              />
            </TriggerField>
          ) : draft.extractKind === "json" ? (
            <TriggerField
              label={gt`Path`}
              hint={gt`[] maps over a list`}
              htmlFor="matter-watch-path"
            >
              <Input
                id="matter-watch-path"
                autoComplete="off"
                spellCheck={false}
                placeholder="data.items[].status"
                value={draft.jsonPath}
                onChange={(event) =>
                  onChange((current) => ({ ...current, jsonPath: event.target.value }))
                }
              />
            </TriggerField>
          ) : null}
        </>
      )}
      <div className="flex items-center gap-2">
        <Label htmlFor="matter-watch-interval">
          <T>Check every</T>
        </Label>
        <Input
          type="number"
          id="matter-watch-interval"
          nativeInput
          min={15}
          step={5}
          className="w-24"
          value={intervalMinutes}
          onChange={(event) => onIntervalChange(event.target.value)}
        />
        <span className="text-xs text-muted-foreground">
          <T>minutes (minimum 15)</T>
        </span>
      </div>
      {draft.kind !== "gmail" || watch?.checkedAt ? (
        <WatchStatus watch={watch} Relative={Relative} />
      ) : null}
      {draft.kind === "gmail" ? (
        supportsGmailQuery ? null : (
          <p className="text-xs text-muted-foreground">{gt`Only new mail starts a run. Removing this bot’s Gmail access stops inbox checks.`}</p>
        )
      ) : (
        <p className="text-xs text-muted-foreground">
          {gt`Matter fetches the address without a browser, asks the server for changes only, and waits longer after errors. Use ${{ old: "{{watch.old}}" }}, ${{ next: "{{watch.new}}" }} and ${{ url: "{{watch.url}}" }} to place the values yourself.`}
        </p>
      )}
    </div>
  );
}

export function MatterEventFields({
  draft,
  onChange,
}: {
  draft: MatterTriggerDraft;
  onChange: Change;
}) {
  const gt = useGT();
  const messages = useMessages();
  const emailOn = useIsAddonEnabled("matter-email");
  const email = draft.events.has("email.received");
  // Mail goes to the bot's own inbox, so the project filter means nothing to it.
  const mailOnly = email && draft.events.size === 1;
  // Without Bot Email the bot has no inbox, so mail is offered only to a routine that already has it.
  const choices = MATTER_EVENT_LABELS.filter(
    ({ type }) => type !== "email.received" || emailOn || email,
  );
  return (
    <div className="space-y-3">
      {mailOnly ? null : (
        <SwitchRow
          id="matter-event-project"
          label={<T>Only this bot's project</T>}
          description={<T>Ignore chats in other projects.</T>}
          checked={draft.projectOnly}
          onCheckedChange={(projectOnly) => onChange((current) => ({ ...current, projectOnly }))}
        />
      )}
      <div className="space-y-2" role="group">
        {choices.map(({ type, label, hint }) => (
          <label key={type} className="flex cursor-pointer items-start gap-3">
            <Checkbox
              className="mt-0.5"
              checked={draft.events.has(type)}
              onCheckedChange={(checked) =>
                onChange((current) => {
                  const events = new Set(current.events);
                  if (checked) events.add(type);
                  else events.delete(type);
                  return { ...current, events };
                })
              }
            />
            <span className="min-w-0 space-y-0.5">
              <span className="block text-sm">{messages(label)}</span>
              <span className="block text-xs text-muted-foreground">{messages(hint)}</span>
            </span>
          </label>
        ))}
      </div>
      {email ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <TriggerField label={gt`From contains`} hint={gt`Optional`} htmlFor="matter-email-from">
            <Input
              id="matter-email-from"
              autoComplete="off"
              spellCheck={false}
              placeholder="billing@example.com"
              value={draft.emailFrom}
              onChange={(event) =>
                onChange((current) => ({ ...current, emailFrom: event.target.value }))
              }
            />
          </TriggerField>
          <TriggerField
            label={gt`Subject contains`}
            hint={gt`Optional`}
            htmlFor="matter-email-subject"
          >
            <Input
              id="matter-email-subject"
              autoComplete="off"
              placeholder={gt`Invoice`}
              value={draft.emailSubject}
              onChange={(event) =>
                onChange((current) => ({ ...current, emailSubject: event.target.value }))
              }
            />
          </TriggerField>
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        <T>
          The event's details follow the prompt. A chat's events never fire a routine in that chat,
          and a run an event started never starts another event routine.
        </T>
      </p>
    </div>
  );
}

export function MatterWebhookOptions({
  draft,
  onChange,
  hasStoredBearer,
}: {
  draft: MatterTriggerDraft;
  onChange: Change;
  hasStoredBearer: boolean;
}) {
  const gt = useGT();
  return (
    <div className="space-y-4">
      <SwitchRow
        id="matter-webhook-bearer"
        label={<T>Require a bearer token</T>}
        description={<T>Reject requests without Authorization: Bearer and this token.</T>}
        checked={draft.bearer}
        onCheckedChange={(bearer) => onChange((current) => ({ ...current, bearer }))}
      />
      {draft.bearer ? (
        <TriggerField label={gt`Token`} htmlFor="matter-webhook-token">
          <Input
            id="matter-webhook-token"
            type="password"
            autoComplete="off"
            value={draft.bearerSecret}
            placeholder={hasStoredBearer ? gt`Unchanged` : gt`Shared token`}
            onChange={(event) =>
              onChange((current) => ({ ...current, bearerSecret: event.target.value }))
            }
          />
        </TriggerField>
      ) : null}
      <SwitchRow
        id="matter-webhook-replay"
        label={<T>Refuse replays</T>}
        description={
          <T>
            Treat a request with the same body and signature or token as one already accepted in the
            last day as a duplicate.
          </T>
        }
        checked={draft.replayProtection}
        onCheckedChange={(replayProtection) =>
          onChange((current) => ({ ...current, replayProtection }))
        }
      />
      <SwitchRow
        id="matter-webhook-payload"
        label={<T>Pass the payload</T>}
        description={<T>Append the request body to a prompt that has no placeholders.</T>}
        checked={draft.passPayload}
        onCheckedChange={(passPayload) => onChange((current) => ({ ...current, passPayload }))}
      />
    </div>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The row label for a routine started by a watch or an event, or null for a plain schedule. */
export function useMatterRoutineLabel(task: ScheduledTask): string | null {
  const gt = useGT();
  const messages = useMessages();
  const trigger = task.matterTrigger;
  if (trigger?.type === "gmail" && task.schedule.type === "interval") {
    const summary = gt`Watches ${{ host: trigger.email }} every ${{ minutes: Math.round(task.schedule.everyMs / 60_000) }} min`;
    return trigger.query ? summary + " · " + trigger.query : summary;
  }
  if (trigger?.type === "watch") {
    const minutes =
      task.schedule.type === "interval" ? Math.round(task.schedule.everyMs / 60_000) : null;
    return minutes === null
      ? gt`Watches ${{ host: hostOf(trigger.url) }}`
      : gt`Watches ${{ host: hostOf(trigger.url) }} every ${{ minutes }} min`;
  }
  if (trigger?.type === "event") {
    const only = MATTER_EVENT_LABELS.find(({ type }) => type === trigger.events[0]);
    return trigger.events.length === 1 && only
      ? gt`When: ${{ event: messages(only.label) }}`
      : gt`On ${{ count: trigger.events.length }} kinds of events`;
  }
  return null;
}
