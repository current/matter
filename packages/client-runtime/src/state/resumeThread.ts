import type {
  ResumeThreadQueueInput,
  SetThreadInteractionModeInput,
  SetThreadRuntimeModeInput,
  StartThreadTurnInput,
} from "../operations/index.ts";
import type { AtomCommandResult } from "./runtime.ts";
import type {
  CommandId,
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";

type Command<Input, E> = (request: {
  readonly environmentId: EnvironmentId;
  readonly input: Input;
}) => Promise<AtomCommandResult<unknown, E>>;

/** Says it for the user after a failed run, which the server refuses to continue as a run. */
export const RETRY_PROMPT = "Continue where you left off.";

/** Resolves to the first failed command's result, or the last successful one. */
export async function resumeThread<E>(input: {
  readonly thread: {
    readonly environmentId: EnvironmentId;
    readonly id: ThreadId;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
  };
  readonly resumableRunId: RunId | null;
  /** Sends `RETRY_PROMPT` as a message of its own in place of continuing a run. */
  readonly retry?: boolean;
  readonly queueHeld: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly modelSelection: ModelSelection | null;
  readonly messageId: MessageId;
  /** Kept by a caller that may send this again, so a lost answer never sends it twice. */
  readonly commandId?: CommandId;
  /**
   * Hears how the message went, for a caller that keeps its ids. A run that went on before the
   * queue refused says nothing, so the next tap finds it instead of sending again.
   */
  readonly settled?: (result: AtomCommandResult<unknown, E>) => void;
  readonly createdAt: string;
  readonly setRuntimeMode: Command<SetThreadRuntimeModeInput, E>;
  readonly setInteractionMode: Command<SetThreadInteractionModeInput, E>;
  readonly startTurn: Command<StartThreadTurnInput, E>;
  readonly resumeQueue: Command<ResumeThreadQueueInput, E>;
}): Promise<AtomCommandResult<unknown, E>> {
  const { thread, runtimeMode, interactionMode, createdAt } = input;
  const environmentId = thread.environmentId;
  // The server holds the queue behind a stopped or usage-limited run until that run is continued.
  if (input.retry || input.resumableRunId !== null) {
    // A turn on an existing thread runs with the thread's saved modes, not the turn's.
    if (runtimeMode !== thread.runtimeMode) {
      const saved = await input.setRuntimeMode({
        environmentId,
        input: { threadId: thread.id, runtimeMode, createdAt },
      });
      if (saved._tag === "Failure") return saved;
    }
    if (interactionMode !== thread.interactionMode) {
      const saved = await input.setInteractionMode({
        environmentId,
        input: { threadId: thread.id, interactionMode, createdAt },
      });
      if (saved._tag === "Failure") return saved;
    }
    const continued = await input.startTurn({
      environmentId,
      input: {
        ...(input.commandId === undefined ? {} : { commandId: input.commandId }),
        creationSource: "mobile",
        threadId: thread.id,
        ...(input.retry || input.resumableRunId === null
          ? {}
          : { manualContinuationOfRunId: input.resumableRunId }),
        ...(input.modelSelection ? { modelSelection: input.modelSelection } : {}),
        message: {
          messageId: input.messageId,
          role: "user",
          text: input.retry ? RETRY_PROMPT : "",
          attachments: [],
        },
        runtimeMode,
        interactionMode,
        dispatchMode: "start",
      },
    });
    if (continued._tag === "Failure" || !input.queueHeld) {
      input.settled?.(continued);
      return continued;
    }
  }
  const released = await input.resumeQueue({ environmentId, input: { threadId: thread.id } });
  if (released._tag !== "Failure") input.settled?.(released);
  return released;
}
