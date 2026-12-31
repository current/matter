import { requireOptionalNativeModule } from "expo";
import * as Haptics from "expo-haptics";
import { getMessages, mSource, msg, onLocaleChange } from "gt-react-native";
import { voiceSendingTurn } from "@t3tools/client-runtime/matter/voice-runtime";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { readThreadShell } from "../../../../state/entities";
import { environmentThreadDetails } from "../../../../state/threads";
import { pickVoiceConnection } from "../../../matter-voice/mobileVoiceContext";
import { parseStoredLastChat } from "../navigation/lastChatStore";
import { linkToMatterPath } from "../navigation/matterLinking";
import type { VoiceActivityPhase } from "./voiceActivity";
import type { VoiceHaptic } from "./voiceHaptics";
import {
  buildVoiceApprovalChatHref,
  createVoiceModeController,
  voiceReconnectDelayMs,
  type VoiceApprovalChatTarget,
  type VoiceModeScope,
  type VoiceModeSnapshot,
  type VoiceRuntimeNativeModule,
} from "./voiceModeController";
import { resolveVoiceModeScopeForLastChat } from "./voiceModeScope";
import { currentVoiceOrbStyle } from "./voiceOrbStyleStore";
import { voiceRuntimeSocketUrl } from "./voiceRuntimeApi";
import { userMessageIds } from "./voiceChatEntries";
import { voiceTranscript } from "./voiceTranscriptStore";

export {
  buildVoiceApprovalChatHref,
  voiceReconnectDelayMs,
  type VoiceApprovalChatTarget,
  type VoiceModeScope,
  type VoiceModeSnapshot,
};

const native = requireOptionalNativeModule<VoiceRuntimeNativeModule>("T3VoiceRuntime");

/** Voice Mode runs on this build: the native runtime is linked (iOS). */
export const voiceModeSupported = native !== null;

// Development runs on the simulator: a 16 kHz WAV in place of the mic, and replies at zero volume.
const DEV_INJECT = __DEV__ ? (process.env.EXPO_PUBLIC_MATTER_VOICE_INJECT ?? "") : "";
const DEV_SILENT = __DEV__ && process.env.EXPO_PUBLIC_MATTER_VOICE_SILENT === "1";
// Development without voice keys: a stand-in runtime socket that speaks the same protocol.
const DEV_RUNTIME_URL = __DEV__ ? (process.env.EXPO_PUBLIC_MATTER_VOICE_RUNTIME_URL ?? "") : "";

function playVoiceHaptic(haptic: VoiceHaptic) {
  switch (haptic) {
    case "connected":
      return void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
    case "heard":
      return void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    case "interrupted":
      return void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
    case "launch":
      return void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    case "error":
      return void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  }
}

async function activityLabel(input: {
  readonly phase: VoiceActivityPhase;
  readonly muted: boolean;
  readonly reconnecting: boolean;
  readonly hasPendingApproval: boolean;
}): Promise<string> {
  const m = await getMessages().catch(() => mSource);
  if (input.reconnecting) return m(msg("Reconnecting…"));
  if (input.hasPendingApproval) return m(msg("Needs your input"));
  if (input.muted && input.phase !== "paused" && input.phase !== "error") return m(msg("Muted"));
  switch (input.phase) {
    case "connecting":
      return m(msg("Connecting…"));
    case "hearing":
    case "listening":
      return m(msg("Listening"));
    case "thinking":
      return m(msg("Thinking"));
    case "speaking":
      return m(msg("Speaking"));
    case "working":
      return m(msg("Working…"));
    case "paused":
      return m(msg("Paused"));
    case "error":
      return m(msg("Voice Mode stopped"));
  }
}

const controller = createVoiceModeController({
  native,
  pickConnection: pickVoiceConnection,
  fetchSocketUrl: voiceRuntimeSocketUrl,
  currentOrbStyle: currentVoiceOrbStyle,
  playHaptic: playVoiceHaptic,
  linkToPath: linkToMatterPath,
  activityLabel,
  messages: {
    connectToMachine: () => mSource(msg("Connect to a machine to use Voice Mode.")),
    connectToChatMachine: () => mSource(msg("Connect to this chat's machine to use Voice Mode.")),
    couldntConnectPrefix: () => mSource(msg("Voice Mode couldn't connect:")),
  },
  devRuntimeUrl: DEV_RUNTIME_URL,
  devInject: DEV_INJECT,
  devSilent: DEV_SILENT,
});

// What is said in a chat becomes that chat's own message. Until it does, the words show where it
// will stand; a bot's chat shows them as a caption on the stage instead.
controller.subscribe(() => {
  const { runtime, scope } = controller.getSnapshot();
  const captioned = Boolean(scope?.expectedBotId);
  const sending = captioned ? null : voiceSendingTurn(runtime);
  voiceTranscript.update({
    threadId: scope?.threadId ?? null,
    userMessageIds: () =>
      scope?.threadId && scope.environmentId
        ? userMessageIds(
            appAtomRegistry.get(
              environmentThreadDetails.timelineVisibleTurnItemsAtom({
                environmentId: EnvironmentId.make(scope.environmentId),
                threadId: ThreadId.make(scope.threadId),
              }),
            ),
          )
        : [],
    liveText: captioned ? "" : runtime.liveTranscript,
    sending: sending && {
      id: controller.transcriptId(sending.id),
      text: sending.text,
      turn: sending.serverTurn,
    },
    unsent: runtime.turns.flatMap((turn) =>
      turn.unsent ? [{ id: controller.transcriptId(turn.id), text: turn.text, at: turn.at }] : [],
    ),
    failed: runtime.error !== null,
  });
});

if (native) {
  onLocaleChange(controller.refreshActivityLabel);
}

// Back from Settings with the microphone allowed: the session tries again by itself.
AppState.addEventListener("change", (state) => {
  const runtime = controller.getSnapshot().runtime;
  if (state === "active" && runtime.open && runtime.micBlocked) controller.resumeVoiceMode();
});

// The island's, the Lock Screen's and Control Center's buttons act on the session as the app's do.
native?.addListener("onVoiceIntent", ({ action }) => {
  if (action === "toggle-mute") controller.toggleVoiceMute();
  else if (action === "end") controller.endVoiceMode();
  else if (action === "start") void controller.handleStartIntent(resolveLastChatScope);
});

/** Control Center and the Action button: the chat last showing on this device, or none. */
async function resolveLastChatScope(): Promise<VoiceModeScope> {
  const chat = await readLastChat();
  return resolveVoiceModeScopeForLastChat(chat, readThreadShell);
}

async function readLastChat() {
  try {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, "matter-last-chat.json");
    return file.exists ? parseStoredLastChat(await file.text()) : null;
  } catch {
    return null;
  }
}

export const startVoiceMode = controller.startVoiceMode;
export const resumeVoiceMode = controller.resumeVoiceMode;
export const endVoiceMode = controller.endVoiceMode;
export const toggleVoiceMute = controller.toggleVoiceMute;
export const stopVoiceSpeech = controller.stopVoiceSpeech;
export const cancelVoiceWork = controller.cancelVoiceWork;
export const cancelVoiceLaunch = controller.cancelVoiceLaunch;
export const openVoiceApprovalChat = controller.openVoiceApprovalChat;
export const getVoiceModeSnapshot = controller.getSnapshot;

export function useVoiceMode(): VoiceModeSnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}

/** Whether Voice Mode runs in this chat's composer. */
export function useVoiceModeInChat(environmentId: string | null, threadId: string | null): boolean {
  return useSyncExternalStore(controller.subscribe, () => {
    const snapshot = controller.getSnapshot();
    return (
      snapshot.runtime.open &&
      threadId !== null &&
      snapshot.scope?.threadId === threadId &&
      snapshot.scope.environmentId === environmentId
    );
  });
}
