import { useAtomSet } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isVoiceKeyMissingError } from "@t3tools/client-runtime/matter/voice-runtime";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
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
  relayNoticeText,
  retryVoiceSession,
  talkWaitLine,
  toggleVoiceAssistantHandsFree,
  useVoiceAssistantState,
  type VoiceAssistantStoreState,
} from "../voiceAssistantStore";
import { toastManager } from "../../components/ui/toast";
import {
  addEnvironmentPrefillAtom,
  openThreadOnLinkedEnvironment,
  whenConnectedTo,
} from "../../state/linkedThreadView";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useIslandSettings } from "../islandSettingsStore";
import { showPendingRequestCard } from "./showPendingRequestCard";
import { voiceModeThreadKey } from "../voiceModeHost";
import { voiceThreadRelay } from "../voiceThreadRelay";
import { useVoiceSessionLabel, useVoiceSessionView } from "../voiceSessionView";

/**
 * Where an open session stands apart from what the runtime reports: paused, or not listening yet
 * because it is still starting. Muted wins over both.
 */
export function voicePresence(
  state: VoiceAssistantStoreState,
  view: VoiceSessionView,
): "live" | "paused" | "starting" {
  if (state.voiceInputMissing) return "paused";
  if (state.muted) return "live";
  if (state.connecting) return "starting";
  return state.paused && view.state === "listening" ? "paused" : "live";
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
  if (view.state === "listening" && !state.connecting && !state.paused && !state.muted) {
    // Hearing you as you speak, over its own reply too, is what Listening means; less says so.
    if (state.voiceRoute === "clip") return [label, gt`Voice clips`].join(" · ");
    if (state.voiceRoute === "takeTurns") return [label, gt`Take turns`].join(" · ");
  }
  // An agent chat shows its own working row.
  if (!relay || relay.chat || view.state !== "thinking") return label;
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
  if (state.notice && view.state !== "error" && view.state !== "no-permission") {
    return {
      tone: "warning",
      text:
        state.notice === "reconnecting"
          ? gt`Reconnecting… Some audio may be missing.`
          : gt`Voice Mode ends in 30 seconds.`,
      action: null,
    };
  }
  if (state.problem) return { tone: "warning", text: state.problem, action: null };
  // In a bot's Talk, the bot waiting on you says so beside the orb, with what to do.
  const relay = voiceThreadRelay(state.sessionOpen ? state.scopedThread : null);
  const talk = relay && view.state !== "error" ? relay : null;
  const showCard = {
    id: "show-request",
    label: gt({ context: "verb, scrolls the chat to the card that waits on the user" })`Show`,
  } as const;
  // A request is decided on its card, never by voice: the line says so, and Show leads there.
  // What waits is the chat's own requests and its subagents', newest first.
  if (talk && state.relayWaiting) {
    return { tone: "warning", text: talkWaitLine(state.relayWaiting, talk.name), action: showCard };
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
      if (isVoiceKeyMissingError(view.detail)) {
        return {
          tone: "warning",
          text: gt`Voice Mode is missing a key.`,
          action: {
            id: "open-voice-settings",
            label: gt({ context: "verb, opens Voice Mode setup" })`Set up`,
          },
        };
      }
      return {
        tone: "danger",
        text: view.detail ?? gt({ context: "Voice Mode status" })`Voice stopped`,
        action: { id: "retry", label: gt({ context: "verb" })`Retry` },
      };
    case "no-permission":
      return canOpenVoiceMicSettings()
        ? {
            tone: "danger",
            text: gt`Allow the microphone for Matter in System Settings.`,
            action: {
              id: "open-mic-settings",
              label: gt({
                context: "verb, opens macOS microphone privacy settings",
              })`Open Settings`,
            },
          }
        : {
            tone: "danger",
            text: gt`Allow the microphone for this site in your browser.`,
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
  const gt = useGT();
  const setAddEnvironment = useAtomSet(addEnvironmentPrefillAtom);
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
        void navigate({ to: "/settings/voice", hash: "matter-voice-assistant" });
        return;
      case "show-request":
        showPendingRequestCard(orb, (thread, talkEnvironmentId) =>
          // The asking chat may be on a machine this client isn't connected to: Talk's reads it.
          openThreadOnLinkedEnvironment({
            viaEnvironmentId: EnvironmentId.make(talkEnvironmentId),
            thread: {
              environmentId: EnvironmentId.make(thread.environmentId),
              threadId: ThreadId.make(thread.threadId),
              label: thread.label ?? "",
            },
            // Two machines away: read through the machine between, or its task leads there.
            between: thread.via && {
              environmentId: EnvironmentId.make(thread.via.environmentId),
              threadId: ThreadId.make(thread.via.threadId),
              label: thread.via.label ?? "",
            },
            navigate,
            // Nothing here reads across two links: the task between opens, and a notice says
            // where the card is. Pairing with that machine opens it there, in place: the notice
            // stays up and turns into Open there once this device is connected to it.
            onOpenedBetween: (route) => {
              const machine =
                route.thread.label ||
                gt({ context: "stands in for a computer whose name is unknown" })`another machine`;
              let stopWaiting = () => {};
              const id = toastManager.add({
                type: "info",
                // Up until dismissed: pairing takes longer than a notice usually stays.
                timeout: 0,
                data: { onClose: () => stopWaiting() },
                title: gt({
                  context: "the value is the name of a computer",
                })`The request is on ${{ machine }}`,
                description: route.between.label
                  ? gt({
                      context: "the values are names of computers",
                    })`This device can't read it from here. This is the task on ${{
                      between: route.between.label,
                    }} that leads to it. Answer it on ${{ machine }}.`
                  : gt({
                      context: "the value is the name of a computer",
                    })`This device can't read it from here. This is the task that leads to it. Answer it on ${{
                      machine,
                    }}.`,
                actionProps: {
                  children: gt({
                    context: "verb and the name of a computer: pairs this device with it",
                  })`Pair ${{ machine }}`,
                  onClick: () => {
                    setAddEnvironment({
                      environmentId: route.thread.environmentId,
                      label: route.thread.label,
                      host: null,
                    });
                    void navigate({ to: "/settings/connections" });
                  },
                },
              });
              stopWaiting = whenConnectedTo(route.thread.environmentId, () =>
                toastManager.update(id, {
                  type: "success",
                  title: gt({
                    context: "the value is the name of a computer",
                  })`This device is paired with ${{ machine }}`,
                  description: gt({
                    context: "a request waiting for an answer on another computer",
                  })`Open the request there to answer it.`,
                  actionProps: {
                    children: gt({
                      context: "verb, opens a chat on the computer just paired with",
                    })`Open there`,
                    onClick: () => {
                      toastManager.close(id);
                      void navigate({
                        to: "/$environmentId/$threadId",
                        params: buildThreadRouteParams(
                          scopeThreadRef(route.thread.environmentId, route.thread.threadId),
                        ),
                      });
                    },
                  },
                }),
              );
            },
          }),
        );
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
  const said = userNewest ? view.userCaption : view.assistantCaption || view.userCaption;
  // A line the card shows as its notice (Talk's "Rex needs your OK on the card.") isn't repeated
  // as the caption above it.
  const text = said && said.trim() === exception?.text.trim() ? "" : said;
  const role = userNewest || !view.assistantCaption ? "user" : "assistant";
  const orbState = voiceOrbState(view);
  return {
    view,
    snapshot: {
      orbStyle,
      orbState,
      paused: presence === "paused",
      connecting: presence === "starting",
      level: view.level,
      label,
      threadTitle: state.scopedThread?.title ?? null,
      caption: text
        ? {
            role,
            // Interrupt takes some of the line while a reply is spoken.
            text: captionTail(text, orbState === "speaking" ? 22 : undefined),
          }
        : null,
      muted: state.muted,
      canMute: view.state !== "error" && view.state !== "no-permission",
      exception,
    },
  };
}
