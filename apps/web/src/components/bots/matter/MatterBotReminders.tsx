import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type MatterBot,
  type MatterBotReminder,
  type MatterBotReminderRequest,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon, RotateCwIcon } from "lucide-react";
import { useContext, useId, useLayoutEffect, useRef, useState } from "react";

import { useClientSettings } from "../../../hooks/useSettings";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { getDocumentActivity, subscribeDocumentActivity } from "../../../lib/documentActivity";
import { randomUUID } from "../../../lib/utils";
import { useEnvironmentScope } from "../../../state/session";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
import { toDateTimeLocalValue } from "../../settings/scheduledTasksSettings.logic";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Textarea } from "../../ui/textarea";
import {
  MAX_PENDING_REMINDERS,
  reminderDueAt,
  requestBotReminders,
  type ReminderProblem,
} from "./matterBotReminders.logic.ts";
import { botDayHost, currentBotDayHost, type BotDayHost } from "./useBotDayHosts";

export function MatterBotReminders({
  environmentId,
  bot,
}: {
  environmentId: EnvironmentId;
  bot: MatterBot;
}) {
  const host = useAtomValue(botDayHost(environmentId));
  const writable = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  return host ? (
    <ReminderList
      key={JSON.stringify([
        environmentId,
        host.sessionId,
        host.prepared.httpBaseUrl,
        bot.id,
        writable,
        bot.enabled,
      ])}
      host={host}
      bot={bot}
      writable={writable}
    />
  ) : null;
}

type Draft = {
  action: "save" | "cancel";
  id: string;
  original: MatterBotReminder | null;
  text: string;
  local: string;
};

function ReminderList({
  host,
  bot,
  writable,
}: {
  host: BotDayHost;
  bot: MatterBot;
  writable: boolean;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const textId = useId();
  const whenId = useId();
  const [pending, setPending] = useState<readonly MatterBotReminder[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<ReminderProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const abort = useStableCallback(() => {
    active.current?.abort();
    active.current = null;
  });
  const request = async (body?: MatterBotReminderRequest) => {
    const { visible, focused } = getDocumentActivity();
    if (!visible || !focused || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    const result = await requestBotReminders(registry, host, bot, controller.signal, body).catch(
      () => "failed" as const,
    );
    if (controller.signal.aborted) return;
    active.current = null;
    setBusy(false);
    if (typeof result === "string") {
      setProblem(result);
      if (result === "missing" || result === "unavailable") {
        setPending(null);
        setDraft(null);
      }
      return;
    }
    setPending(result);
    setProblem(null);
    if (body) setDraft(null);
  };
  const refresh = useStableCallback(() => void request());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abort requests on leaving this host or window and reconcile with the host on return
  useLayoutEffect(() => {
    if (!currentBotDayHost(registry, host)) return;
    refresh();
    const unsubscribe = subscribeDocumentActivity(() => {
      const { visible, focused } = getDocumentActivity();
      if (visible && focused) refresh();
      else {
        abort();
        setDraft((current) => (current?.action === "cancel" ? null : current));
      }
    });
    return () => {
      unsubscribe();
      abort();
    };
  }, [host, registry, refresh, abort]);

  if (problem === "missing" || (!pending && !problem)) return null;
  const full = !!pending && pending.length >= MAX_PENDING_REMINDERS;
  const cancelling = draft?.action === "cancel";
  const current = draft && pending?.find((row) => row.id === draft.id);
  const hasDraft = draft !== null;
  const stale = hasDraft && current?.revision !== draft.original?.revision;
  const saved =
    draft &&
    stale &&
    !cancelling &&
    current &&
    current.text === draft.text.trim() &&
    current.dueAt === reminderDueAt(draft.local, draft.original?.dueAt);
  const needsRefresh = problem === "conflict" || problem === "limit" || problem === "failed";
  const errorMessage = () => {
    if (problem === "conflict")
      return gt`Reminders changed on this computer. Refresh to see the latest list.`;
    if (problem === "failed" || problem === "unavailable")
      return draft
        ? gt`Couldn’t confirm the change. Refresh to check what was saved.`
        : gt`Could not load reminders`;
    if (stale && !saved)
      return gt`This reminder changed or is no longer pending. Close to review the latest list.`;
    if (problem === "limit" || (draft && !draft.original && full && !saved))
      return gt`This bot already has 32 pending reminders.`;
    if (problem === "time") return gt`Choose a valid date and time in the future.`;
    return null;
  };
  const error = errorMessage();
  const canSubmit =
    draft &&
    writable &&
    !busy &&
    !stale &&
    problem !== "conflict" &&
    problem !== "limit" &&
    (cancelling ||
      (bot.enabled &&
        draft.text.trim().length > 0 &&
        draft.text.length <= 1000 &&
        !!draft.local &&
        (!!draft.original || !full)));
  const open = (action: Draft["action"], original: MatterBotReminder | null) => {
    if (hasDraft || busy || !writable) return;
    setDraft({
      action,
      original,
      id: original?.id ?? randomUUID(),
      text: original?.text ?? "",
      local: original ? toDateTimeLocalValue(new Date(original.dueAt)) : "",
    });
  };
  const close = () => {
    abort();
    setDraft(null);
    setProblem(null);
    if (busy || needsRefresh) refresh();
  };
  const submit = () => {
    if (!draft || !canSubmit) return;
    const common = { environmentId: host.environmentId, id: draft.id };
    if (draft.action === "cancel") {
      if (draft.original)
        void request({ ...common, action: "cancel", expectedRevision: draft.original.revision });
      return;
    }
    const text = draft.text.trim();
    const dueAt = reminderDueAt(draft.local, draft.original?.dueAt);
    if (!dueAt || Date.parse(dueAt) <= Date.now()) {
      setProblem("time");
      return;
    }
    void request({
      ...common,
      action: "save",
      expectedRevision: draft.original?.revision ?? 0,
      text,
      dueAt,
    });
  };
  const explanation = gt`Posts once in Main. No model runs or notifications.`;
  return (
    <>
      <SettingsSection
        title={gt`Reminders`}
        titleAction={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Refresh reminders`}
            disabled={busy}
            onClick={refresh}
          >
            <RotateCwIcon />
          </Button>
        }
        description={
          !bot.enabled
            ? gt`Reminders wait until you resume this bot.`
            : full
              ? gt`This bot already has 32 pending reminders.`
              : pending?.length
                ? explanation
                : undefined
        }
        headerAction={
          writable && bot.enabled && pending ? (
            <Button
              size="xs"
              variant="outline"
              data-mns-push=""
              disabled={busy || full || !!error}
              onClick={() => open("save", null)}
            >
              <PlusIcon />
              {gt`New reminder`}
            </Button>
          ) : null
        }
      >
        {error && !draft ? (
          <SettingsRow
            title={error}
            control={
              <Button
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={refresh}
              >{gt`Retry`}</Button>
            }
          />
        ) : !pending?.length ? (
          <SettingsRow title={gt`No pending reminders`} description={explanation} />
        ) : (
          pending.map((row) => {
            const time = formatDateTimeTimestamp(row.dueAt, timestampFormat);
            return (
              <SettingsRow
                key={row.id}
                title={
                  <span className="wrap-anywhere whitespace-pre-wrap select-text" dir="auto">
                    {row.text}
                  </span>
                }
                description={<time dateTime={row.dueAt}>{time}</time>}
                control={
                  writable ? (
                    <>
                      {bot.enabled ? (
                        <Button
                          size="xs"
                          variant="outline"
                          data-mns-push=""
                          disabled={busy}
                          onClick={() => open("save", row)}
                          aria-label={gt`Edit reminder for ${{ time }}`}
                        >{gt`Edit`}</Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="outline"
                        data-mns-push=""
                        disabled={busy}
                        onClick={() => open("cancel", row)}
                        aria-label={gt`Cancel reminder for ${{ time }}`}
                      >{gt`Cancel`}</Button>
                    </>
                  ) : null
                }
              />
            );
          })
        )}
      </SettingsSection>
      {draft ? (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) close();
          }}
        >
          <DialogPopup showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>
                {cancelling
                  ? gt`Cancel reminder?`
                  : draft.original
                    ? gt`Edit reminder`
                    : gt`New reminder`}
              </DialogTitle>
              <DialogDescription>
                {cancelling && draft.original
                  ? gt`This won’t post in Main on ${{ time: formatDateTimeTimestamp(draft.original.dueAt, timestampFormat) }}.`
                  : explanation}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              {cancelling ? (
                <p dir="auto" className="text-sm wrap-anywhere whitespace-pre-wrap select-text">
                  {draft.text}
                </p>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor={textId}>{gt`Reminder`}</Label>
                    <Textarea
                      id={textId}
                      rows={3}
                      maxLength={1000}
                      value={draft.text}
                      disabled={busy}
                      readOnly={stale}
                      onChange={(event) => setDraft({ ...draft, text: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={whenId}>{gt`Date and time (local)`}</Label>
                    <Input
                      id={whenId}
                      type="datetime-local"
                      nativeInput
                      value={draft.local}
                      disabled={busy}
                      readOnly={stale}
                      onChange={(event) => {
                        setDraft({ ...draft, local: event.target.value });
                        if (problem === "time") setProblem(null);
                      }}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {gt`If ${{ computer: host.label }} is offline, the reminder posts when it reconnects. Reminders stay on that computer and aren’t backed up.`}
                  </p>
                </>
              )}
              {saved ? (
                <p role="status" className="text-sm">{gt`This reminder is already saved.`}</p>
              ) : null}
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : null}
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                {stale ? gt`Close` : cancelling ? gt`Keep reminder` : gt`Cancel`}
              </Button>
              {needsRefresh ? (
                <Button variant="outline" disabled={busy} onClick={refresh}>{gt`Refresh`}</Button>
              ) : null}
              <Button
                variant={cancelling ? "destructive" : "default"}
                disabled={!canSubmit}
                onClick={submit}
              >
                {busy ? gt`Working…` : cancelling ? gt`Cancel reminder` : gt`Save`}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
