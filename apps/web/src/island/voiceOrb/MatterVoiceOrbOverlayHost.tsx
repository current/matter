import { useNavigate } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import {
  bargeInVoiceAssistant,
  setVoiceModeOpen,
  toggleVoiceAssistantMute,
  useVoiceAssistantState,
} from "../voiceAssistantStore";
import { useRunVoiceExceptionAction, useVoiceOverlaySnapshot } from "./useVoiceOverlaySnapshot";
import { VoiceOrbOverlay } from "./VoiceOrbOverlay";

/** The floating orb inside the web page, while no chat on screen hosts Voice Mode. */
export function MatterVoiceOrbOverlayHost() {
  const navigate = useNavigate();
  const scope = useVoiceAssistantState().scopedThread;
  const { snapshot, view } = useVoiceOverlaySnapshot();
  const runAction = useRunVoiceExceptionAction(view);
  return (
    <VoiceOrbOverlay
      snapshot={snapshot}
      onOpen={
        scope
          ? () =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: {
                  environmentId: EnvironmentId.make(scope.environmentId),
                  threadId: ThreadId.make(scope.threadId),
                },
              })
          : null
      }
      onToggleMute={toggleVoiceAssistantMute}
      onStop={bargeInVoiceAssistant}
      onEnd={() => setVoiceModeOpen(false)}
      onAction={runAction}
    />
  );
}
