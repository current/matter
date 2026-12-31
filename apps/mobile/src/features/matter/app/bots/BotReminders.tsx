import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type {
  MatterBotReminder,
  MatterBotReminderRequest,
} from "@t3tools/contracts/matterNativeBots";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { isAppActive } from "../../../../lib/appState";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { uuidv4 } from "../../../../lib/uuid";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentPresentations } from "../../../../state/presentation";
import { readEnvironmentScope } from "../../../../state/session";
import { requestBotReminders } from "../api/matterBotReminders";
import { isMatterBotsRequestError, type MachineBot } from "../api/matterBots";
import { DateRow, FieldRow } from "../settings/scheduled/ScheduledTaskFields";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import { routineDate } from "./botWatchSummary";

type Draft = {
  readonly id: string;
  readonly revision: number;
  readonly text: string;
  readonly date: Date;
};

export function BotReminders({
  entry,
  currentHost,
  canOperate,
  canSave,
}: {
  entry: MachineBot;
  currentHost: () => boolean;
  canOperate: boolean;
  canSave: boolean;
}) {
  const gt = useGT();
  const { environmentId, bot } = entry;
  const [pending, setPending] = useState<readonly MatterBotReminder[] | null>(null);
  const [draft, showDraft] = useState<Draft | null>(null);
  // Native text, picker and button events can arrive before React commits the previous one.
  const liveDraft = useRef<Draft | null>(null);
  const setDraft = useStableCallback((value: Draft | null) => {
    liveDraft.current = value;
    showDraft(value);
  });
  const [failure, setFailure] = useState<"load" | "changed" | "unconfirmed" | "past" | null>(null);
  const [busy, setBusy] = useState(false);
  const full = (pending?.length ?? 0) >= 32;
  const controller = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const confirming = useRef(false);

  const allowed = useStableCallback(
    (action?: MatterBotReminderRequest["action"]) =>
      !!controller.current &&
      isAppActive() &&
      currentHost() &&
      appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId))?.connection
        .phase === "connected" &&
      (!action ||
        (canOperate &&
          readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) &&
          (action !== "save" || canSave))),
  );

  const request = useStableCallback(async (body?: MatterBotReminderRequest, expected?: Draft) => {
    const signal = controller.current?.signal;
    if (
      !signal ||
      inFlight.current ||
      !allowed(body?.action) ||
      (body && (!expected || liveDraft.current !== expected || (failure && failure !== "past")))
    )
      return;
    if (body?.action === "save" && !body.expectedRevision && full) return;
    if (body?.action === "save" && Date.parse(body.dueAt) <= Date.now()) {
      setFailure("past");
      return;
    }
    inFlight.current = true;
    // A retry requires a fresh action, even if the host returns the same revision.
    if (liveDraft.current) setDraft({ ...liveDraft.current });
    setBusy(true);
    const result = await requestBotReminders(entry, signal, body).then(
      (rows) => ({ rows }),
      (error: unknown) => ({ error }),
    );
    if (signal.aborted) return;
    inFlight.current = false;
    setBusy(false);
    if (!allowed(body?.action)) return;
    if ("rows" in result) {
      const { rows } = result;
      setPending(rows);
      setFailure(null);
      // Refresh never rebases an unsaved edit onto another device's revision.
      if (
        body ||
        (draft && (rows?.find((item) => item.id === draft.id)?.revision ?? 0) !== draft.revision)
      )
        setDraft(null);
    } else {
      const { error } = result;
      if (isMatterBotsRequestError(error) && error.status === 404) {
        setPending(null);
        setFailure(null);
        setDraft(null);
      } else {
        setFailure(
          !body
            ? "load"
            : isMatterBotsRequestError(error) && error.status === 409
              ? "changed"
              : "unconfirmed",
        );
      }
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one HTTP snapshot per focused bot session, including cancellation on dismissal
  useLayoutEffect(() => {
    controller.current = new AbortController();
    void request();
    return () => {
      controller.current?.abort();
      controller.current = null;
      inFlight.current = false;
    };
  }, [request]);

  const open = useStableCallback((item?: MatterBotReminder) => {
    if (
      liveDraft.current ||
      failure ||
      !pending ||
      inFlight.current ||
      (item ? !pending.includes(item) : full) ||
      !allowed(item ? "cancel" : "save")
    )
      return;
    setDraft(
      item
        ? { ...item, date: new Date(item.dueAt) }
        : {
            id: uuidv4(),
            revision: 0,
            text: "",
            date: new Date((Math.floor(Date.now() / 60_000) + 60) * 60_000),
          },
    );
  });

  const update = useStableCallback((edit: Draft, patch: Partial<Pick<Draft, "date" | "text">>) => {
    const current = liveDraft.current;
    if (
      !current ||
      edit !== draft ||
      inFlight.current ||
      !allowed("save") ||
      (failure && failure !== "past")
    )
      return;
    if (patch.date && failure === "past") setFailure(null);
    setDraft({ ...current, ...patch });
  });
  const save = useStableCallback((edit: Draft) => {
    const current = liveDraft.current;
    if (!current || edit !== draft || failure || inFlight.current) return;
    const text = current.text.trim();
    if (!text || text.length > 1000) return;
    void request(
      {
        action: "save",
        environmentId,
        id: current.id,
        expectedRevision: current.revision,
        text,
        dueAt: current.date.toISOString(),
      },
      current,
    );
  });

  if (!pending && !failure) return null;
  const error =
    failure === "changed"
      ? gt`This reminder changed. Refresh to see the latest version.`
      : failure === "unconfirmed"
        ? gt`Couldn’t confirm the change. Refresh before trying again.`
        : failure === "load"
          ? gt`Couldn’t load reminders.`
          : null;
  const refresh = (
    <MButton
      title={gt`Refresh`}
      accessibilityLabel={gt`Refresh Reminders`}
      variant="plain"
      size="small"
      loading={busy}
      onPress={() => void request()}
    />
  );
  const cancel = (item: MatterBotReminder, edit: Draft) => {
    if (liveDraft.current !== edit || confirming.current || inFlight.current || !allowed("cancel"))
      return;
    confirming.current = true;
    Dialog.confirm({
      title: gt`Cancel Reminder?`,
      message: [routineDate(item.dueAt), item.text].join("\n"),
      cancelText: gt`Keep Reminder`,
      confirmText: gt`Cancel Reminder`,
      destructive: true,
      onCancel: () => {
        confirming.current = false;
      },
      onConfirm: () => {
        confirming.current = false;
        void request(
          { action: "cancel", environmentId, id: item.id, expectedRevision: item.revision },
          edit,
        );
      },
    });
  };
  const editor = (edit: Draft, original?: MatterBotReminder) => {
    const text = edit.text.trim();
    const invalid = text.length > 1000;
    const unchanged =
      original && text === original.text && edit.date.getTime() === Date.parse(original.dueAt);
    const disabled = busy || !!error;
    const atLimit = !original && full;
    return (
      <View key={edit.id}>
        {canSave ? (
          <>
            <FieldRow
              title={gt`Reminder`}
              stacked
              multiline
              value={edit.text}
              placeholder={gt`What should appear in Main?`}
              disabled={disabled}
              error={invalid ? gt`Use 1,000 characters or fewer.` : null}
              showsError
              onChangeText={(value) => update(edit, { text: value })}
            />
            <DateRow
              title={gt`When`}
              components={["date", "hourAndMinute"]}
              value={edit.date}
              disabled={disabled}
              onChange={(date) => {
                if (!Number.isFinite(date.getTime())) return;
                update(edit, { date });
              }}
            />
          </>
        ) : original ? (
          <MRow
            title={routineDate(original.dueAt)}
            subtitle={original.text}
            detailColor="secondaryInk"
          />
        ) : null}
        {failure === "past" || atLimit ? (
          <MText color="errorInk" variant="footnote" accessibilityRole="alert" style={styles.error}>
            {atLimit
              ? gt`Cancel a reminder before adding another.`
              : gt`Choose a future date and time.`}
          </MText>
        ) : null}
        {error ? <MRow title={error} accessory={refresh} /> : null}
        <View style={styles.actions}>
          <MButton
            title={gt`Close`}
            size="small"
            variant="plain"
            disabled={busy}
            onPress={() => {
              if (busy || inFlight.current || liveDraft.current !== edit) return;
              setDraft(null);
              if (!error) setFailure(null);
            }}
          />
          {canSave ? (
            <MButton
              title={gt`Save`}
              size="small"
              loading={busy}
              disabled={disabled || !text || invalid || unchanged || atLimit || failure === "past"}
              onPress={() => save(edit)}
            />
          ) : null}
        </View>
        {original ? (
          <MRow
            title={gt`Cancel Reminder`}
            destructive
            accessory="none"
            disabled={disabled}
            onPress={() => cancel(original, edit)}
          />
        ) : null}
      </View>
    );
  };
  const add = canSave && !full;
  return (
    <MSection
      header={gt`Reminders`}
      captionInk={MatterColors.secondaryInk}
      footer={
        bot.enabled
          ? gt`Posts once in Main. No model runs or notifications. If ${{ machine: entry.machineLabel }} is offline, the reminder waits until it reconnects.`
          : gt`Reminders wait until you resume this bot, then post once in Main without running a model.`
      }
    >
      {draft?.revision === 0 ? (
        editor(draft)
      ) : !draft && error ? (
        <MRow title={error} accessory={refresh} />
      ) : !draft ? (
        <MRow
          title={
            add
              ? gt`New Reminder`
              : full
                ? gt`32 reminders pending`
                : pending?.length
                  ? gt`Pending Reminders`
                  : gt`No Pending Reminders`
          }
          action={add}
          accessory={refresh}
          {...(add ? { onPress: () => open(), disabled: busy } : {})}
        />
      ) : null}
      {pending?.map((item) =>
        draft?.id === item.id ? (
          editor(draft, item)
        ) : (
          <MRow
            key={item.id}
            title={routineDate(item.dueAt)}
            subtitle={item.text}
            detailColor="secondaryInk"
            {...(canOperate ? { subtitleLines: 2 } : {})}
            {...(canOperate && !draft && !error
              ? {
                  accessibilityHint: canSave
                    ? gt`Edit or cancel this reminder.`
                    : gt`Cancel this reminder.`,
                  disabled: busy,
                  onPress: () => open(item),
                }
              : {})}
          />
        ),
      )}
    </MSection>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  error: { paddingHorizontal: 16 },
});
