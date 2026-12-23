import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";

import type { VoiceAssistantThreadScope } from "../voiceAssistantStore";

const LazyMatterVoiceChatOrb = lazy(() =>
  import("./MatterVoiceChatOrbBody").then((module) => ({ default: module.MatterVoiceChatOrb })),
);
const LazyMatterVoiceComposerControls = lazy(() =>
  import("./MatterVoiceChatOrbBody").then((module) => ({
    default: module.MatterVoiceComposerControls,
  })),
);

function subscribeReducedMotion(onChange: () => void) {
  const query = matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

const ORB_FADE_MS = 150;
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

/**
 * Voice Mode in its chat, as ChatGPT draws it: an orb centred over the composer, and one line
 * under it only when a state needs you. Both sides of the talk land in the timeline as messages.
 */
export function MatterVoiceChatOrb(props: {
  readonly thread: VoiceAssistantThreadScope | null;
  readonly leaving?: boolean;
  readonly onDockedChange?: ((docked: boolean) => void) | undefined;
}) {
  return (
    <Suspense fallback={null}>
      <LazyMatterVoiceChatOrb {...props} />
    </Suspense>
  );
}

/** Mute and End in the composer's send slot while Voice Mode runs in this chat. */
export function MatterVoiceComposerControls() {
  return (
    <Suspense
      fallback={
        <div data-voice-composer-controls className="flex items-center gap-1.5" aria-hidden>
          <span className="size-7" />
          <span className="size-7" />
        </div>
      }
    >
      <LazyMatterVoiceComposerControls />
    </Suspense>
  );
}
