import { useNavigate } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { voiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import {
  captionTail,
  type VoiceException,
  type VoiceExceptionActionId,
  type VoiceOverlaySnapshot,
} from "../../../../../matter/voice-assistant/voiceOverlaySnapshot";
import type { VoiceSessionView } from "../../../../../matter/voice-assistant/voiceSessionView";
import {
  canOpenVoiceMicSettings,
  cancelVoiceLaunch,
  openVoiceMicSettings,
  relayNoticeText,
  retryVoiceSession,
  toggleVoiceAssistantHandsFree,
  useVoiceAssistantState,
  type VoiceAssistantStoreState,
} from "../voiceAssistantStore";
import { useIslandSettings } from "../islandSettingsStore";
import { showPendingRequestCard } from "./showPendingRequestCard";
import { voiceModeThreadKey } from "../voiceModeHost";
import { voiceThreadRelay } from "../voiceThreadRelay";
import {
  useVoiceScopedRequests,
  useVoiceSessionLabel,
  useVoiceSessionView,
} from "../voiceSessionView";

/**
 * Where an open session stands apart from what the runtime reports: paused by the user, or not
 * listening yet because it is still starting. Muted is neither.
 */
export function voicePresence(
  state: VoiceAssistantStoreState,
  view: VoiceSessionView,
): "live" | "paused" | "starting" {
  if (state.voiceInputMissing) return "paused";
  if (state.connecting) return "starting";
  if (state.handsFreeActive || state.muted || view.state !== "listening") return "live";
  return state.paused ? "paused" : "starting";
}

/** The session's label, with the two states only the web store knows (Paused, Connecting). */
export function useVoicePresenceLabel(
  presence: ReturnType<typeof voicePresence>,
  stateLabel: string,
): string {
  const gt = useGT();
  if (presence === "paused") return gt({ context: "Voice Mode status" })`Paused`;
  if (presence === "starting") return gt({ context: "Voice Mode status" })`Connecting`;
  return stateLabel;
}

/**
 * In a bot's Talk, what the bot is doing while you wait on its answer ("Rex is working"), else
 * the session's own label.
 */
export function useVoiceRelayLabel(view: VoiceSessionView, label: string): string {
  const gt = useGT();
  const state = useVoiceAssistantState();
  const relay = voiceThreadRelay(state.sessionOpen ? state.scopedThread : null);
  if (!relay || view.state !== "thinking") return label;
  if (state.relayStatus === "working") {
    return gt({ context: "Voice Mode status; the value is a bot's name" })`${{
      name: relay.name,
    }} is working`;
  }
  // Its run has ended and the answer has yet to reach the chat: not working, not listening yet.
  if (state.relayStatus === "answer") {
    return gt({
      context:
        "Voice Mode status; a bot finished and its answer is on its way; the value is its name",
    })`Waiting for ${{ name: relay.name }}'s answer…`;
  }
  return label;
}

/**
 * Where an approval stands in a bot's Talk: being read out, read out in full (so "approve" or
 * "deny" answers it), or left to its card in the chat. Tied to the request itself: one answered
 * on its card stops counting at once, before the next request is read.
 */
export function talkApprovalStage(
  state: Pick<VoiceAssistantStoreState, "approvalBriefing" | "pendingBriefingCount">,
  pendingRequestIds: ReadonlyArray<string>,
): "reading" | "ready" | "chat" | null {
  const briefing = state.approvalBriefing;
  if (briefing && pendingRequestIds.includes(briefing.requestId)) return briefing.stage;
  // Nothing left to answer: a request just answered never points to the chat on its way out.
  if (pendingRequestIds.length === 0) return null;
  // One still waiting its turn to be read out is about to be, so it doesn't point there either.
  return state.pendingBriefingCount > 0 ? "reading" : "chat";
}

/** A new request's briefing is queued a moment after the request shows up in the chat. */
const BRIEFING_DUE_MS = 1500;

/**
 * True for a moment after `requestId` first shows up while the orb is on screen: its briefing is
 * about to be queued, so the line doesn't send you to the chat and then start reading after all.
 * A request that already waited when the orb appeared gets no briefing, so it is never due.
 */
function useBriefingDue(requestId: string | null): boolean {
  const [seen, setSeen] = useState(requestId);
  // The request whose briefing is due; a newer request starts the moment over.
  const [due, setDue] = useState<string | null>(null);
  if (requestId !== seen) {
    setSeen(requestId);
    setDue(requestId);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer ends the moment a briefing may still be queued in
  useEffect(() => {
    if (due === null) return;
    const timer = setTimeout(() => setDue(null), BRIEFING_DUE_MS);
    return () => clearTimeout(timer);
  }, [due]);
  return due !== null;
}

/**
 * What a state needs from you, if anything: a stopped session, a blocked mic, a launch you can
 * still cancel, paused listening, or an approval in another chat. In the chat that asks, its
 * timeline card answers.
 */
export function useVoiceException(
  view: VoiceSessionView,
  hostThreadKey: string | null,
): VoiceException | null {
  const gt = useGT();
  const state = useVoiceAssistantState();
  const requests = useVoiceScopedRequests(state);
  const presence = voicePresence(state, view);
  const announce = useIslandSettings().voiceAssistant;
  const approvalIds = requests?.approvals.map((approval) => approval.requestId) ?? [];
  const briefingDue = useBriefingDue(
    announce.proactiveBriefings && announce.announceApprovals ? (approvalIds[0] ?? null) : null,
  );
  if (state.voiceInputMissing) {
    return {
      tone: "warning",
      text: gt`Set up voice input to talk. You can still type.`,
      action: {
        id: "open-voice-settings",
        label: gt({ context: "verb, opens Voice settings" })`Settings`,
      },
    };
  }
  // In a bot's Talk, the bot waiting on you says so beside the orb, with what to do.
  const relay = voiceThreadRelay(state.sessionOpen ? state.scopedThread : null);
  const talk = relay && view.state !== "error" ? relay : null;
  const showCard = {
    id: "show-request",
    label: gt({ context: "verb, scrolls the chat to the card that waits on the user" })`Show`,
  } as const;
  const stage = talk ? talkApprovalStage(state, approvalIds) : null;
  // With listening paused, "approve" is not heard: the card answers, and Show leads to it.
  const unheard = state.muted || state.paused;
  const approvalStage =
    stage === "chat" && briefingDue ? "reading" : stage === "ready" && unheard ? "chat" : stage;
  // One instruction at a time: nothing to say while the request is read, then how to answer it.
  if (talk && approvalStage === "reading") {
    return {
      tone: "warning",
      text: gt({
        context: "Voice Mode status, an approval request is being read aloud",
      })`Reading approval…`,
      action: null,
    };
  }
  if (talk && approvalStage === "ready") {
    return {
      tone: "warning",
      text: gt({ context: "a bot waits on an approval; the value is its name" })`${{
        name: talk.name,
      }} needs your approval. Say approve or deny.`,
      action: null,
    };
  }
  if (talk && approvalStage === "chat") {
    // Not read out in full, so it can't be answered aloud: its card answers it.
    return {
      tone: "warning",
      text: gt({ context: "a bot waits on an approval; the value is its name" })`${{
        name: talk.name,
      }} needs your approval. Approve or decline it in the chat.`,
      action: showCard,
    };
  }
  if (talk && (state.relayStatus === "question" || (requests?.userInputs.length ?? 0) > 0)) {
    return {
      tone: "warning",
      text: gt({ context: "a bot asked the user a question; the value is its name" })`${{
        name: talk.name,
      }} asked you something. Answer on its card.`,
      action: showCard,
    };
  }
  if (talk && state.relayNotice) {
    return {
      tone: "neutral",
      text: relayNoticeText(state.relayNotice, talk.name),
      action: null,
    };
  }
  if (presence === "paused" && view.state === "listening") {
    return {
      tone: "neutral",
      text: gt({ context: "Voice Mode status" })`Listening is paused`,
      action: { id: "resume", label: gt({ context: "verb, starts listening again" })`Resume` },
    };
  }
  switch (view.state) {
    case "error":
      return {
        tone: "danger",
        text: view.detail ?? gt({ context: "Voice Mode status" })`Voice stopped`,
        action: { id: "retry", label: gt({ context: "verb" })`Retry` },
      };
    case "no-permission":
      return canOpenVoiceMicSettings()
        ? {
            tone: "danger",
            text: gt`Matter can't use the microphone. Allow it in System Settings.`,
            action: {
              id: "open-mic-settings",
              label: gt({
                context: "verb, opens macOS microphone privacy settings",
              })`Open Settings`,
            },
          }
        : {
            tone: "danger",
            text: gt`Allow the microphone for this site in your browser, then try again.`,
            action: { id: "retry", label: gt({ context: "verb" })`Try again` },
          };
    case "tool":
      if (!view.pendingLaunch) return null;
      return {
        tone: "neutral",
        text: view.detail
          ? gt({ context: "a thread about to start; the value is its task" })`Starting: ${{
              task: view.detail,
            }}`
          : gt({ context: "Voice Mode status" })`Starting a thread`,
        action: {
          id: "cancel-launch",
          label: gt({ context: "verb, stops a thread from starting" })`Cancel`,
        },
      };
    case "approval": {
      const approval = view.approval;
      if (!approval) return null;
      if (voiceModeThreadKey(approval.environmentId, approval.threadId) === hostThreadKey) {
        return null;
      }
      return {
        tone: "warning",
        text: gt({ context: "an agent chat waits on an approval; the value is its title" })`${{
          title: approval.threadTitle,
        }} needs you`,
        action: {
          id: "review-approval",
          label: gt({ context: "verb, opens the chat whose approval request is waiting" })`Review`,
        },
      };
    }
    default:
      return null;
  }
}

export function useRunVoiceExceptionAction(view: VoiceSessionView) {
  const navigate = useNavigate();
  // `orb` is where the action was clicked: Show looks for the card in that orb's own chat.
  return (id: VoiceExceptionActionId, orb: Element | null = null) => {
    switch (id) {
      case "retry":
        retryVoiceSession();
        return;
      case "open-mic-settings":
        openVoiceMicSettings();
        return;
      case "cancel-launch":
        cancelVoiceLaunch();
        return;
      case "resume":
        toggleVoiceAssistantHandsFree();
        return;
      case "open-voice-settings":
        void navigate({ to: "/settings/voice" });
        return;
      case "show-request":
        showPendingRequestCard(orb);
        return;
      case "review-approval": {
        const approval = view.approval;
        if (!approval) return;
        void navigate({
          to: "/$environmentId/$threadId",
          params: {
            environmentId: EnvironmentId.make(approval.environmentId),
            threadId: ThreadId.make(approval.threadId),
          },
        });
      }
    }
  };
}

/** The floating orb's content, built from the live session. */
export function useVoiceOverlaySnapshot(): {
  readonly snapshot: VoiceOverlaySnapshot;
  readonly view: VoiceSessionView;
} {
  const state = useVoiceAssistantState();
  const orbStyle = useIslandSettings().voiceOrbStyle;
  const view = useVoiceSessionView();
  const stateLabel = useVoiceSessionLabel(view);
  const exception = useVoiceException(view, null);
  const presence = voicePresence(state, view);
  const label = useVoiceRelayLabel(view, useVoicePresenceLabel(presence, stateLabel));
  const userNewest = view.state === "user-speaking" || view.state === "interrupted";
  const text = userNewest ? view.userCaption : view.assistantCaption || view.userCaption;
  const role = userNewest || !view.assistantCaption ? "user" : "assistant";
  return {
    view,
    snapshot: {
      orbStyle,
      orbState: voiceOrbState(view),
      paused: presence === "paused",
      level: view.level,
      label,
      threadTitle: state.scopedThread?.title ?? null,
      caption: text ? { role, text: captionTail(text) } : null,
      muted: state.muted,
      canMute: view.state !== "error" && view.state !== "no-permission",
      exception,
    },
  };
}
