import { useMessages, msg } from "gt-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";

import type { EnvironmentId, RunId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { createResendIds } from "@t3tools/client-runtime/matter/resend-ids";
import { RETRY_PROMPT } from "@t3tools/client-runtime/state/resume-thread";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";
import { randomUUID } from "~/lib/utils";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import type { makeThreadErrorSetter } from "../ChatView.logic";
import { draftSendState } from "./chatViewSend";
import type { useUsageLimitsPanel } from "./useUsageLimitsPanel";

const resumes = createResendIds(randomUUID);

interface ComposerResumeInput {
  readonly environmentId: EnvironmentId;
  readonly routeThreadKey: string;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly resumableRunId: RunId | null;
  readonly hasHeldQueuedRuns: boolean;
  readonly canResume: boolean;
  /** The latest run failed in a way that sending again could get past. */
  readonly canRetry: boolean;
  readonly isSendBusy: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly threadDetailLoading: boolean;
  readonly activeEnvironmentUnavailable: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly localCheckoutBranchMismatch: { readonly currentBranch: string } | null;
  readonly composerRef: ComposerHandleRef;
  readonly persistThreadSettingsForNextTurn: (input: {
    threadId: EnvironmentThreadShell["id"];
    createdAt: string;
    branch?: string;
    runtimeMode: RuntimeMode;
    interactionMode: ProviderInteractionMode;
  }) => Promise<AtomCommandResult<void, unknown>>;
  readonly clearUsageLimitsFor: ReturnType<typeof useUsageLimitsPanel>["clearFor"];
  readonly setThreadError: ReturnType<typeof makeThreadErrorSetter>;
}

/**
 * Resumes an interrupted run and/or releases the turns held
 * in its queue. Shares the per-route send lock with the composer's send paths.
 */
export function useComposerResume(input: ComposerResumeInput) {
  const m = useMessages();
  const {
    environmentId,
    routeThreadKey,
    activeThread,
    resumableRunId,
    hasHeldQueuedRuns,
    canResume,
    canRetry,
    isSendBusy,
    isRevertingCheckpoint,
    threadDetailLoading,
    activeEnvironmentUnavailable,
    runtimeMode,
    localCheckoutBranchMismatch,
    composerRef,
    persistThreadSettingsForNextTurn,
    clearUsageLimitsFor,
    setThreadError,
  } = input;
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const resumeThreadQueue = useOrchestrationCommand(threadEnvironment.resumeThreadQueue, {
    reportFailure: false,
  });
  const [resumingThreadKeys, setResumingThreadKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const isResuming = resumingThreadKeys.has(routeThreadKey);
  const { sendInFlight: sendInFlightRef } = draftSendState(routeThreadKey);

  const start = async (mode: "resume" | "retry") => {
    const retry = mode === "retry";
    if (
      !activeThread ||
      !(retry ? canRetry : canResume) ||
      isSendBusy ||
      isResuming ||
      isRevertingCheckpoint ||
      threadDetailLoading ||
      activeEnvironmentUnavailable ||
      sendInFlightRef.current
    ) {
      return;
    }
    const threadId = activeThread.id;
    const threadInteractionMode = activeThread.interactionMode;
    sendInFlightRef.current = true;
    setResumingThreadKeys((current) => new Set(current).add(routeThreadKey));
    setThreadError(threadId, null);
    // Commands settle into a result, so this always runs.
    const resume = async () => {
      if (!retry && resumableRunId === null) {
        return resumeThreadQueue({ environmentId, input: { threadId } });
      }
      // Read before the first await: the composer follows the route, so after the user switches
      // threads it holds the other thread's model.
      const sendContext = composerRef.current?.getSendContext();
      const modelSelection = sendContext?.selectedModelSelection;
      const interactionMode = sendContext?.interactionMode ?? threadInteractionMode;
      const createdAt = new Date().toISOString();
      const settingsResult = await persistThreadSettingsForNextTurn({
        threadId,
        createdAt,
        ...(localCheckoutBranchMismatch
          ? { branch: localCheckoutBranchMismatch.currentBranch }
          : {}),
        runtimeMode,
        interactionMode,
      });
      if (settingsResult._tag === "Failure") return settingsResult;
      // One message for each run it gets past, however often it is pressed.
      const resumed = `${routeThreadKey}:${mode}:${retry ? activeThread.latestRun?.runId : resumableRunId}`;
      const { commandId, messageId } = resumes.take(resumed);
      const turnResult = await startThreadTurn({
        environmentId,
        input: {
          commandId,
          threadId,
          ...(retry || resumableRunId === null
            ? {}
            : { manualContinuationOfRunId: resumableRunId }),
          ...(modelSelection ? { modelSelection } : {}),
          message: {
            messageId,
            role: "user",
            text: retry ? RETRY_PROMPT : "",
            attachments: [],
          },
          runtimeMode,
          interactionMode,
          dispatchMode: "start",
        },
      });
      if (turnResult._tag === "Failure" || !hasHeldQueuedRuns) {
        resumes.settle(resumed, turnResult);
        return turnResult;
      }
      clearUsageLimitsFor(routeThreadKey);
      const queueResult = await resumeThreadQueue({ environmentId, input: { threadId } });
      // The run went on, so another press must find it even when the queue's answer was a no.
      if (queueResult._tag === "Success") resumes.settle(resumed, queueResult);
      return queueResult;
    };
    const result = await resume();
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        setThreadError(
          threadId,
          thrownErrorMessage(error, m) ?? m(msg("Could not resume thread.")),
        );
      }
    } else {
      clearUsageLimitsFor(routeThreadKey);
    }
    sendInFlightRef.current = false;
    setResumingThreadKeys((current) => {
      const next = new Set(current);
      next.delete(routeThreadKey);
      return next;
    });
  };

  return {
    onResume: () => start("resume"),
    /** The server refuses to continue a failed run, so this goes out as a message of its own. */
    onRetry: () => start("retry"),
    isResuming,
  };
}
