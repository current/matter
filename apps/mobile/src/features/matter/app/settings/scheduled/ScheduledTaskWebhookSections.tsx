import { MAX_WEBHOOK_FILTERS, type EnvironmentId, type ScheduledTask } from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  emptyWebhookFilterDraft,
  removeWebhookFilterDraft,
  WEBHOOK_FILTER_OPS,
  type WebhookFilterDraft,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../../components/ui/Dialog";
import { tryCopyTextWithHaptic } from "../../../../../lib/copyTextWithHaptic";
import { usePreparedConnection } from "../../../../../state/session";
import { serverEnvironment } from "../../../../../state/server";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { errorHaptic } from "../../ui/haptics";
import { MRow, MSection } from "../../ui/MList";
import { MSymbol } from "../../ui/MSymbol";
import { MMenuRow, MNoteRow } from "../kit/MSettingsRows";
import type { ScheduleDraft } from "../../../../settings/scheduledTaskDraft";
import { FieldRow, Footer } from "./ScheduledTaskFields";

type ScheduleUpdate = (update: (schedule: ScheduleDraft) => ScheduleDraft) => void;

/** The webhook schedule's address and delivery rules, each a section of the editor. */
export function WebhookSections(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly schedule: ScheduleDraft;
  readonly disabled: boolean;
  readonly rotateDisabled: boolean;
  readonly errors: {
    readonly maxAge: string | null;
    readonly filters: string | null;
    readonly dedupe: string | null;
  };
  readonly onChange: ScheduleUpdate;
}) {
  const gt = useGT();
  const m = useMessages();
  const { schedule, onChange } = props;
  const setFilters = (
    update: (filters: ReadonlyArray<WebhookFilterDraft>) => ReadonlyArray<WebhookFilterDraft>,
  ) => onChange((current) => ({ ...current, filters: update(current.filters) }));
  const updateFilter = (id: string, patch: Partial<WebhookFilterDraft>) =>
    setFilters((filters) =>
      filters.map((filter) => (filter.id === id ? { ...filter, ...patch } : filter)),
    );

  return (
    <>
      <WebhookAddressSection
        environmentId={props.environmentId}
        task={props.task}
        signatureConfigured={schedule.signature !== null}
        rotateDisabled={props.rotateDisabled}
      />
      <MSection
        header={gt("Delivery")}
        footer={
          <Footer error={props.errors.maxAge}>
            {gt("Leave blank to run every request, however late it arrives.")}
          </Footer>
        }
      >
        <FieldRow
          stacked
          title={gt("Skip Requests Older Than (Minutes)")}
          value={schedule.maxDeliveryAgeMinutes}
          placeholder={gt("Run every request")}
          keyboardType="number-pad"
          disabled={props.disabled}
          invalid={props.errors.maxAge !== null}
          onChangeText={(maxDeliveryAgeMinutes) =>
            onChange((current) => ({ ...current, maxDeliveryAgeMinutes }))
          }
        />
      </MSection>
      {schedule.filters.map((filter, index) => (
        <MSection key={filter.id} header={gt("Filter {number}", { number: index + 1 })}>
          <FieldRow
            title={gt("Path", { $context: "webhook payload field path" })}
            value={filter.path}
            placeholder="body.action"
            disabled={props.disabled}
            onChangeText={(path) => updateFilter(filter.id, { path })}
          />
          <MMenuRow
            title={gt("Test", { $context: "noun, the comparison a webhook filter applies" })}
            choices={WEBHOOK_FILTER_OPS.map((option) => ({
              value: option.op,
              label: m(option.label),
            }))}
            selected={filter.op}
            disabled={props.disabled}
            onSelect={(op) => updateFilter(filter.id, { op })}
          />
          {filter.op === "exists" ? null : (
            <FieldRow
              title={filter.op === "in" ? gt("Values") : gt("Value")}
              value={filter.value}
              // oxlint-disable-next-line t3code/no-untranslated-copy -- webhook action values
              placeholder={filter.op === "in" ? "opened, reopened" : "opened"}
              disabled={props.disabled}
              onChangeText={(value) => updateFilter(filter.id, { value })}
            />
          )}
          <MRow
            title={gt("Remove Filter")}
            destructive
            accessory="none"
            disabled={props.disabled}
            onPress={() => setFilters((filters) => removeWebhookFilterDraft(filters, filter.id))}
          />
        </MSection>
      ))}
      <MSection
        header={schedule.filters.length === 0 ? gt("Filters") : undefined}
        footer={
          <Footer error={props.errors.filters}>
            {schedule.filters.length > 0
              ? gt(
                  "Runs only when every filter matches. Other requests are logged as filtered. Separate “is one of” values with commas; a value can't contain a comma.",
                )
              : gt("Without filters, every request runs the task.")}
          </Footer>
        }
      >
        {schedule.filters.length < MAX_WEBHOOK_FILTERS ? (
          <MRow
            action
            leading={<MSymbol name="plus" size={20} color="secondaryLabel" />}
            title={gt("Add Filter")}
            accessory="none"
            disabled={props.disabled}
            onPress={() =>
              setFilters((filters) =>
                filters.length < MAX_WEBHOOK_FILTERS
                  ? [...filters, emptyWebhookFilterDraft()]
                  : filters,
              )
            }
          />
        ) : null}
      </MSection>
      <MSection
        header={gt("Duplicates")}
        footer={gt("Requests with the same key run only once within 7 days.")}
      >
        <FieldRow
          stacked
          title={gt("Duplicate Request Key")}
          value={schedule.replayKey}
          placeholder="{{headers.delivery-id}}"
          disabled={props.disabled}
          onChangeText={(replayKey) => onChange((current) => ({ ...current, replayKey }))}
        />
      </MSection>
      <MSection
        header={gt("Coalescing")}
        footer={
          <Footer error={props.errors.dedupe}>
            {gt(
              "Coalescing runs the latest payload when the window from the first delivery closes. Empty keys run normally.",
            )}
          </Footer>
        }
      >
        <FieldRow
          stacked
          title={gt("Coalesce Key Template")}
          value={schedule.coalesceKey}
          placeholder="{{body.id}}"
          disabled={props.disabled}
          onChangeText={(coalesceKey) => onChange((current) => ({ ...current, coalesceKey }))}
        />
        <FieldRow
          stacked
          title={gt("Coalesce Window (Seconds, 10–3600)")}
          value={schedule.coalesceWindowSeconds}
          placeholder="120"
          keyboardType="number-pad"
          disabled={props.disabled}
          onChangeText={(coalesceWindowSeconds) =>
            onChange((current) => ({ ...current, coalesceWindowSeconds }))
          }
        />
      </MSection>
    </>
  );
}

function WebhookAddressSection(props: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly signatureConfigured: boolean;
  readonly rotateDisabled: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [rotating, setRotating] = useState(false);
  const rotate = useAtomCommand(serverEnvironment.rotateScheduledTaskWebhookToken, {
    label: "scheduled task rotate webhook token",
    reportFailure: false,
  });
  const preparedConnection = usePreparedConnection(props.environmentId);
  const httpBaseUrl =
    preparedConnection._tag === "Some" ? preparedConnection.value.httpBaseUrl : null;
  const task = props.task;
  const webhook = task?.schedule.type === "webhook" ? task.webhook : undefined;
  const resolved = webhook ? webhookAddress(webhook, httpBaseUrl, m) : null;
  return (
    <MSection
      header={gt("Webhook")}
      footer={gt(
        "The prompt can use {body}, {headers}, {query}, {wholeBody} and {request}. The filled-in prompt is all the agent sees.",
        {
          body: "{{body.a.b}}",
          headers: "{{headers.name}}",
          query: "{{query.name}}",
          wholeBody: "{{body}}",
          request: "{{request}}",
        },
      )}
    >
      {task === null || resolved === null ? (
        <MNoteRow>{gt("Save the task to get its webhook URL.")}</MNoteRow>
      ) : null}
      {task !== null && resolved !== null ? (
        <MRow
          title={resolved.copyable ? gt("Webhook URL") : gt("Webhook Path")}
          subtitle={resolved.address}
          accessory={
            resolved.copyable ? (
              <MSymbol name="doc.on.doc" size={17} color="secondaryLabel" />
            ) : (
              "none"
            )
          }
          accessibilityHint={resolved.copyable ? gt("Copies the URL to the clipboard") : undefined}
          onPress={
            resolved.copyable ? () => void tryCopyTextWithHaptic(resolved.address) : undefined
          }
        />
      ) : null}
      {resolved?.note ? <MNoteRow>{resolved.note}</MNoteRow> : null}
      {props.signatureConfigured ? (
        <MNoteRow symbol="checkmark.shield">
          {gt("Signature check configured on desktop/web.")}
        </MNoteRow>
      ) : null}
      {task !== null && resolved !== null ? (
        <MRow
          title={rotating ? gt("Rotating…") : gt("Rotate URL")}
          destructive
          accessory={rotating ? "spinner" : "none"}
          disabled={props.rotateDisabled || rotating}
          onPress={() =>
            Dialog.confirm({
              title: gt("Rotate URL?"),
              message: gt("The current URL stops working immediately."),
              confirmText: gt("Rotate", { $context: "verb, replace the webhook URL" }),
              destructive: true,
              onConfirm: () => {
                setRotating(true);
                void rotate({ environmentId: props.environmentId, input: { id: task.id } }).then(
                  (result) => {
                    setRotating(false);
                    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
                      errorHaptic();
                      Dialog.alert(
                        gt("Could not rotate URL"),
                        String(squashAtomCommandFailure(result)),
                      );
                    }
                  },
                );
              },
            })
          }
        />
      ) : null}
    </MSection>
  );
}
