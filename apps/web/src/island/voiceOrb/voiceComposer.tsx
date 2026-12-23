import { useEffect, useState, useSyncExternalStore } from "react";

import { onDemand } from "../../lib/matterOnDemand";
import {
  setVoiceModeOpen,
  toggleVoiceAssistantMute,
  useVoiceAssistantState,
} from "../voiceAssistantStore";
import { VoiceEndButton, VoiceMuteButton } from "./VoiceControls";

/** The orb and its shaders load with the first Voice Mode session a chat shows. */
export const VoiceChatOrb = onDemand(() =>
  import("./MatterVoiceChatOrb").then((module) => module.MatterVoiceChatOrb),
);

function subscribeReducedMotion(onChange: () => void) {
  const query = matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

export const ORB_FADE_MS = 150;
const ORB_COLLAPSE_MS = 200;

/** Keeps the orb mounted while it leaves, unless Reduce Motion asks it to go at once. */
export function useVoiceChatOrbPresence(open: boolean): "open" | "leaving" | "gone" {
  const reducedMotion = usePrefersReducedMotion();
  const [wasOpen, setWasOpen] = useState(open);
  const [leaving, setLeaving] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setLeaving(!open && !reducedMotion);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer ends the exit once its transitions have run
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(false), ORB_FADE_MS + ORB_COLLAPSE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);
  return open ? "open" : leaving ? "leaving" : "gone";
}

/** Mute and End in the composer's send slot while Voice Mode runs in this chat. */
export function MatterVoiceComposerControls() {
  const state = useVoiceAssistantState();
  // Mute stands where the mic was and End where the send circle was, at the send circle's size.
  return (
    <div data-voice-composer-controls className="flex items-center gap-1.5">
      <VoiceMuteButton
        muted={state.muted}
        disabled={state.phase === "error" || state.micBlocked}
        onToggle={toggleVoiceAssistantMute}
        className="size-7"
      />
      <VoiceEndButton
        onEnd={() => setVoiceModeOpen(false)}
        className="size-7 [&_svg]:size-3.5 active:scale-[0.92]"
      />
    </div>
  );
}
