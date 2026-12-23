import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { PendingThreadRequests } from "@t3tools/client-runtime/state/thread-requests";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";

import { environmentThreadDetails } from "~/state/threads";
import { isMacPlatform } from "../lib/utils";
import {
  deriveVoiceSessionView,
  type VoiceSessionApproval,
  type VoiceSessionView,
} from "../../../../matter/voice-assistant/voiceSessionView";
import { useVoiceAssistantState, type VoiceAssistantStoreState } from "./voiceAssistantStore";

const NO_REQUESTS: Atom.Atom<PendingThreadRequests | null> = Atom.make(null);

/** What the voice thread waits on you for: its approvals and questions still open. */
function useVoiceScopedRequests(state: VoiceAssistantStoreState): PendingThreadRequests | null {
  const scope = state.sessionOpen ? state.scopedThread : null;
  return useAtomValue(
    scope
      ? environmentThreadDetails.pendingRequestsAtom(
          scopeThreadRef(EnvironmentId.make(scope.environmentId), ThreadId.make(scope.threadId)),
        )
      : NO_REQUESTS,
  );
}

/** The voice thread's first live approval: the one the bar can answer on screen. */
function useVoiceScopedApproval(state: VoiceAssistantStoreState): VoiceSessionApproval | null {
  const scope = state.sessionOpen ? state.scopedThread : null;
  const requests = useVoiceScopedRequests(state);
  const approval = requests?.approvals.find((item) => item.responseCapability === "live");
  if (!scope || !approval) return null;
  return {
    environmentId: scope.environmentId,
    threadId: scope.threadId,
    requestId: approval.requestId,
    threadTitle: scope.title,
    text: approval.detail ?? approval.reason ?? approval.requestKind,
  };
}

export function useVoiceSessionView(): VoiceSessionView {
  const state = useVoiceAssistantState();
  const approval = useVoiceScopedApproval(state);
  const lastUser = state.recentTurns.findLast((turn) => turn.role === "user");
  return deriveVoiceSessionView({
    phase: state.phase,
    speaking: state.speaking,
    muted: state.muted,
    inputLevel: state.inputLevel,
    outputLevel: state.outputLevel,
    liveTranscript: state.liveTranscript,
    lastUserText: lastUser?.text ?? "",
    lastReply: state.lastReply ?? "",
    statusLabel: state.statusLabel,
    error: state.error,
    micBlocked: state.micBlocked,
    interrupted: state.interrupted,
    pendingLaunch: state.pendingLaunch,
    approval,
    mode: state.inputMode,
  });
}

/** The one-line label every surface shows for a state. */
export function useVoiceSessionLabel(view: VoiceSessionView): string {
  const gt = useGT();
  if (view.muted && (view.state === "listening" || view.state === "user-speaking"))
    return gt({ context: "Voice Mode status" })`Muted`;
  switch (view.state) {
    case "listening":
      return view.mode === "ptt"
        ? isMacPlatform(navigator.platform)
          ? gt({ context: "Voice Mode status, push to talk" })`Hold Right Option to talk`
          : gt({ context: "Voice Mode status, push to talk" })`Hold to talk`
        : gt({ context: "Voice Mode status" })`Listening`;
    case "user-speaking":
      return gt({ context: "Voice Mode status" })`Hearing you`;
    case "thinking":
      return gt({ context: "Voice Mode status" })`Thinking`;
    case "speaking":
      return gt({ context: "Voice Mode status" })`Speaking`;
    case "interrupted":
      return gt({ context: "Voice Mode status, the user cut in" })`Go ahead`;
    case "tool":
      if (view.pendingLaunch)
        return view.launchTarget
          ? gt({
              context: "Voice Mode status; the value names an agent provider, such as Claude",
            })`Starting a ${{ provider: view.launchTarget }} thread`
          : gt({ context: "Voice Mode status" })`Starting a thread`;
      return view.detail ?? gt({ context: "Voice Mode status" })`Working`;
    case "approval":
      return gt({ context: "Voice Mode status" })`Needs you`;
    case "error":
      return gt({ context: "Voice Mode status" })`Voice stopped`;
    case "no-permission":
      return gt({ context: "Voice Mode status" })`Microphone blocked`;
  }
}
