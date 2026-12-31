import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { forkParked } from "../serverActivation.ts";
import { steersIntoHiddenRun } from "../matter/guests/blindGuestView.ts";
import { withBlindGuestNote } from "../matter/guests/guestAgentText.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";

/**
 * A message a person queues behind a running turn waits for that whole turn. Providers that can
 * reply beside a running turn answer it at once; the queued turn still runs as before.
 */
export class QueuedSideAnswerReactor extends Context.Service<
  QueuedSideAnswerReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (
      event: OrchestrationV2DomainEvent,
    ) => Effect.Effect<
      void,
      ProjectionStore.ProjectionStoreV2Error | ProviderSessionManager.ProviderSessionManagerV2Error
    >;
  }
>()("t3/orchestration-v2/QueuedSideAnswerReactor") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;

  const pending = new Map<MessageId, { isCurrent: Effect.Effect<boolean>; discard: () => void }>();
  const handle: QueuedSideAnswerReactor["Service"]["handle"] = Effect.fnUntraced(function* (event) {
    if (event.type === "message.updated" || event.type === "run.updated") {
      const id = event.type === "message.updated" ? event.payload.id : event.payload.userMessageId;
      const entry = pending.get(id);
      if (entry && !(yield* entry.isCurrent) && pending.get(id) === entry) entry.discard();
      return;
    }
    if (event.type !== "run.created" || event.payload.status !== "queued") return;
    const queued = event.payload;
    if (queued.unattended || queued.queueHeld || queued.freshContext) return;
    const message = yield* projections.getRunMessage(queued.threadId, queued.id);
    if (
      message?.createdBy !== "user" ||
      message.runId !== queued.id ||
      message.scheduledTaskId !== undefined ||
      message.senderThreadId !== undefined ||
      message.idleCompaction !== undefined ||
      (message.creationSource !== "web" && message.creationSource !== "mobile")
    ) {
      return;
    }
    const { run, providerThread, providerTurn } = yield* projections.getRunningTurnContext(
      queued.threadId,
    );
    if (
      run === undefined ||
      run.ordinal >= queued.ordinal ||
      run.providerThreadId !== queued.providerThreadId ||
      providerThread === undefined ||
      providerThread.providerSessionId === null ||
      providerTurn === undefined
    ) {
      return;
    }
    const { thread } = yield* projections.getThreadRecords(queued.threadId, []);
    if (yield* steersIntoHiddenRun(projections.getThreadRecords, thread, message, run.id)) return;
    const session = yield* sessions.get(providerThread.providerSessionId);
    if (Option.isNone(session) || session.value.answerAside === undefined) return;
    const isCurrent = projections
      .getThreadRecords(queued.threadId, ["runs", "messages"], {
        runIds: [queued.id],
        messageIds: [message.id],
      })
      .pipe(
        Effect.map(({ runs, messages }) => {
          const latest = messages[0];
          if (
            !latest ||
            latest.text !== message.text ||
            JSON.stringify(latest.attachments) !== JSON.stringify(message.attachments)
          )
            return false;
          // Promotion cancels the queue slot and moves the same message into the running turn.
          return (
            latest.runId === run.id ||
            (latest.runId === queued.id &&
              latest.updatedAt.epochMilliseconds === message.updatedAt.epochMilliseconds &&
              runs[0] !== undefined &&
              ["queued", "preparing", "starting", "running", "waiting"].includes(runs[0].status))
          );
        }),
        Effect.orElseSucceed(() => false),
      );
    yield* session.value.answerAside(
      {
        threadId: queued.threadId,
        runId: run.id,
        providerThread,
        providerTurnId: providerTurn.id,
        message: {
          messageId: message.id,
          text: withBlindGuestNote(message, message.text),
          attachments: message.attachments,
          createdBy: message.createdBy,
          creationSource: message.creationSource,
        },
      },
      {
        isCurrent,
        onInvalidate: (discard) => {
          pending.set(message.id, { isCurrent, discard });
          return () => {
            if (pending.get(message.id)?.discard === discard) pending.delete(message.id);
          };
        },
      },
    );
  });

  const start: QueuedSideAnswerReactor["Service"]["start"] = Effect.fn(
    "QueuedSideAnswerReactor.start",
  )(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) =>
        handle(event).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("answering a queued message beside the running turn failed", {
              threadId: event.threadId,
              cause,
            }),
          ),
        ),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("queued side answer event stream failed", { cause }),
        ),
      ),
    );
  });

  return { start, handle } satisfies QueuedSideAnswerReactor["Service"];
});

export const layer = Layer.effect(QueuedSideAnswerReactor, make);
