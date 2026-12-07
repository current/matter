import { useNavigate } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";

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
  retryVoiceSession,
  toggleVoiceAssistantHandsFree,
  useVoiceAssistantState,
  type VoiceAssistantStoreState,
} from "../voiceAssistantStore";
import { useIslandSettings } from "../islandSettingsStore";
import { voiceModeThreadKey } from "../voiceModeHost";
import { voiceThreadRelay } from "../voiceThreadRelay";
import { useVoiceSessionLabel, useVoiceSessionView } from "../voiceSessionView";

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
  if (!relay || state.relayStatus !== "working" || view.state !== "thinking") return label;
  return gt({ context: "Voice Mode status; the value is a bot's name" })`${{
    name: relay.name,
  }} is working`;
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
  const presence = voicePresence(state, view);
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
  if (relay && state.relayStatus === "approval" && view.state !== "error") {
    return {
      tone: "warning",
      // Only a request read out in full can be answered aloud; otherwise its card answers it.
      text: state.approvalHeard
        ? gt({ context: "a bot waits on an approval; the value is its name" })`${{
            name: relay.name,
          }} needs your approval. Say approve or deny.`
        : gt({ context: "a bot waits on an approval; the value is its name" })`${{
            name: relay.name,
          }} needs your approval. Approve or deny it in the chat.`,
      action: null,
    };
  }
  if (relay && state.relayStatus === "question" && view.state !== "error") {
    return {
      tone: "warning",
      text: gt({ context: "a bot asked the user a question; the value is its name" })`${{
        name: relay.name,
      }} asked you something. Answer in the chat.`,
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
  return (id: VoiceExceptionActionId) => {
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
