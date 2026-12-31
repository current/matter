import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as Equal from "effect/Equal";
import { useGT, useMessages } from "gt-react";
import { useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { useDeadlinePassed } from "../../../hooks/useDeadline";
import { useClientSettings } from "../../../hooks/useSettings";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { getDocumentActivity, subscribeDocumentActivity } from "../../../lib/documentActivity";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope } from "../../../state/session";
import { formatDateTimeTimestamp } from "../../../timestampFormat";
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
import { watchRetryLabels } from "@t3tools/client-runtime/matter/bot-watch";
import {
  requestRoutineRetry,
  retryForProblem,
  type RetryReview,
  type WatchTurn,
} from "./matterBotRoutineRetry.logic";
import { botDayHost, type BotDayHost } from "./useBotDayHosts";

type RetryProps = {
  bot: MatterBot;
  task: ScheduledTask;
  problem: WatchTurn;
};

function RetryOutcome({ turn }: { turn: WatchTurn }) {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const time = formatDateTimeTimestamp(turn.startedAt, timestampFormat);
  return (
    <div role="status" className="order-last basis-full text-sm">
      {m(watchRetryLabels[turn.status])} · {time}
    </div>
  );
}

export function MatterBotRoutineRetry({
  environmentId,
  bot,
  task,
  problem,
  canRetry,
}: RetryProps & { environmentId: EnvironmentId; canRetry: boolean }) {
  const host = useAtomValue(botDayHost(environmentId));
  const expired = useDeadlinePassed(host?.expiresAt ?? null);
  const writable = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const { visible, focused } = useSyncExternalStore(subscribeDocumentActivity, getDocumentActivity);
  const [owner, setOwner] = useState({ host, task, generation: 0 });
  if (owner.host !== host || !Equal.equals(owner.task, task)) {
    setOwner({ host, task, generation: owner.generation + 1 });
  }
  const retry = retryForProblem(bot, task, problem);
  if (retry?.turn) return null;
  if (!retry || !canRetry || !host || expired || !writable || !visible || !focused) return null;
  return <RetryAction key={owner.generation} host={host} bot={bot} task={task} problem={problem} />;
}

type Result = Awaited<ReturnType<typeof requestRoutineRetry>>;

function RetryAction({ host, bot, task, problem }: RetryProps & { host: BotDayHost }) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const registry = useContext(RegistryContext);
  const schedule = serverEnvironment.scheduledTasksLive({
    environmentId: host.environmentId,
    input: {},
  });
  const active = useRef<AbortController | null | undefined>(undefined);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const draft =
    result && typeof result !== "string" && result.status === "ready" ? result : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the mounted review can start or finish a request
  useLayoutEffect(() => {
    active.current = null;
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, []);

  const request = useStableCallback(async (review?: RetryReview) => {
    if (busy || active.current !== null || review !== draft) return;
    const live = registry.get(schedule);
    const latest = live._tag === "Success" && live.value.tasks.find((row) => row.id === task.id);
    if (!latest || !Equal.equals(latest, task)) {
      setResult("unavailable");
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setResult(review ?? null);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
    const answer = await requestRoutineRetry(
      registry,
      host,
      bot,
      latest,
      problem,
      signal,
      review,
    ).catch(() => "unknown" as const);
    if (controller.signal.aborted) return;
    active.current = null;
    setBusy(false);
    setResult(answer);
    if (typeof answer === "string" || answer.status === "recorded") registry.refresh(schedule);
  });
  const cancel = () => {
    if (active.current === undefined) return;
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setResult(busy ? "unknown" : null);
  };
  if (result && typeof result !== "string" && result.status === "recorded")
    return <RetryOutcome turn={result.turn} />;

  return (
    <>
      <Button size="xs" variant="outline" disabled={busy || !!draft} onClick={() => void request()}>
        {busy && !draft ? gt`Checking…` : gt`Review retry…`}
      </Button>
      {typeof result === "string" ? (
        <div role="alert" className="order-last basis-full text-sm text-muted-foreground">
          {result === "unavailable"
            ? gt`This retry is unavailable. Check the latest routine.`
            : gt`Couldn’t confirm the retry. Review it again to check its status.`}
        </div>
      ) : null}
      {draft ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) cancel();
          }}
        >
          <DialogPopup showCloseButton={false} className="max-w-xl">
            <DialogHeader>
              <DialogTitle>{task.title}</DialogTitle>
              <DialogDescription>{gt`Original message · ${{ time: formatDateTimeTimestamp(problem.startedAt, timestampFormat) }}`}</DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <p className="text-sm">{gt`${{ name: bot.name }} will receive the same message in Main without another check. The bot may have already done some work and could repeat actions.`}</p>
              <p
                dir="auto"
                className="border-s-2 ps-3 text-sm wrap-anywhere whitespace-pre-wrap select-text"
              >
                {draft.text}
              </p>
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={cancel}>
                {busy ? gt`Close` : gt`Cancel`}
              </Button>
              <Button disabled={busy} onClick={() => void request(draft)}>
                {busy ? gt`Requesting…` : gt`Ask again once`}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
