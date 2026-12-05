import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";
import { voiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import {
  bargeInVoiceAssistant,
  setVoiceAssistantScopedThread,
  setVoiceModeOpen,
  toggleVoiceAssistantHandsFree,
  toggleVoiceAssistantMute,
  useVoiceAssistantState,
  type VoiceAssistantThreadScope,
} from "../voiceAssistantStore";
import { useIslandSettings } from "../islandSettingsStore";
import { voiceModeThreadKey } from "../voiceModeHost";
import { useVoiceSessionLabel, useVoiceSessionView } from "../voiceSessionView";
import { useRunVoiceExceptionAction, useVoiceException } from "./useVoiceOverlaySnapshot";
import { VoiceEndButton, VoiceExceptionLine, VoiceMuteButton } from "./VoiceControls";
import { VoiceOrb } from "./VoiceOrb";

const TITLE_PREFIX = /^● .*? · /;

/** "● Listening · Matter" in the tab while a session is open, so a background tab shows the mic. */
function useVoiceTabTitle(label: string) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the voice state into document.title, which lives outside React
  useEffect(() => {
    document.title = `● ${label} · ${document.title.replace(TITLE_PREFIX, "")}`;
    return () => {
      document.title = document.title.replace(TITLE_PREFIX, "");
    };
  }, [label]);
}

/**
 * Voice Mode in its chat, as ChatGPT draws it: an orb centred over the composer, and one line
 * under it only when a state needs you. Both sides of the talk land in the timeline as messages.
 */
export function MatterVoiceChatOrb(props: { readonly thread: VoiceAssistantThreadScope | null }) {
  const [marker, setMarker] = useState<HTMLElement | null>(null);
  // ChatView's slot above the composer shelf: there the orb is in the overlay's flow, so the
  // timeline's bottom inset makes room for it instead of scrolling turns under it.
  const slot =
    marker
      ?.closest("[data-chat-composer-stack]")
      ?.querySelector<HTMLElement>("[data-matter-voice-orb-slot]") ?? null;
  return (
    <>
      <span ref={setMarker} hidden />
      {slot ? createPortal(<VoiceChatOrb thread={props.thread} inFlow />, slot) : null}
      {marker && !slot ? <VoiceChatOrb thread={props.thread} inFlow={false} /> : null}
    </>
  );
}

function VoiceChatOrb(props: {
  readonly thread: VoiceAssistantThreadScope | null;
  readonly inFlow: boolean;
}) {
  const gt = useGT();
  const state = useVoiceAssistantState();
  const view = useVoiceSessionView();
  const stateLabel = useVoiceSessionLabel(view);
  const orbStyle = useIslandSettings().voiceOrbStyle;
  const { thread } = props;
  const hostThreadKey = thread ? voiceModeThreadKey(thread.environmentId, thread.threadId) : null;
  const exception = useVoiceException(view, hostThreadKey);
  const scoped = state.scopedThread;
  // A session opened outside any chat takes the chat it shows in; one opened before the thread
  // list loaded carries a placeholder title until its chat knows the real one.
  const adopt =
    thread !== null &&
    (scoped === null ||
      (voiceModeThreadKey(scoped.environmentId, scoped.threadId) === hostThreadKey &&
        scoped.title !== thread.title));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session's scope lives in the voice store, outside React
  useLayoutEffect(() => {
    if (adopt && thread) setVoiceAssistantScopedThread(thread);
  }, [adopt, thread]);
  const runAction = useRunVoiceExceptionAction(view);
  // The native runtime mutes by stopping capture, so a muted session is not a paused one.
  const paused =
    !state.handsFreeActive &&
    !state.muted &&
    view.state === "listening" &&
    view.mode === "handsfree";
  const label = paused ? gt({ context: "Voice Mode status" })`Paused` : stateLabel;
  useVoiceTabTitle(label);
  // The orb says most states by itself; these ones need words to be told apart.
  const showLabel = paused || view.muted || (view.mode === "ptt" && view.state === "listening");
  const speaking = view.state === "speaking";
  return (
    <div
      data-voice-chat-orb
      data-voice-state={view.state}
      className={cn(
        "pointer-events-none flex flex-col items-center gap-2 pb-7",
        props.inFlow ? "relative" : "absolute inset-x-0 bottom-full z-10",
      )}
    >
      <button
        type="button"
        aria-label={
          speaking
            ? gt({ context: "verb, stops the spoken reply" })`Interrupt`
            : state.handsFreeActive
              ? gt`Pause listening`
              : gt`Resume listening`
        }
        onClick={() => (speaking ? bargeInVoiceAssistant() : toggleVoiceAssistantHandsFree())}
        className="pointer-events-auto cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <VoiceOrb
          style={orbStyle}
          state={voiceOrbState(view)}
          level={view.level}
          size={84}
        />
      </button>
      <p
        data-voice-label
        role={exception && exception.tone !== "neutral" ? undefined : "status"}
        aria-live="polite"
        // Sits in the room under the orb, so a label coming and going never moves it.
        className={cn(
          "absolute inset-x-0 bottom-2 text-center text-xs text-muted-foreground",
          !showLabel && "sr-only",
        )}
      >
        {label}
      </p>
      {exception ? (
        <VoiceExceptionLine
          exception={exception}
          onAction={() => exception.action && runAction(exception.action.id)}
          className="pointer-events-auto max-w-[min(30rem,calc(100%-2rem))] rounded-full border border-border bg-popover py-1 ps-3 pe-1 shadow-sm"
        />
      ) : null}
    </div>
  );
}

/** Mute and End in the composer's send slot while Voice Mode runs in this chat. */
export function MatterVoiceComposerControls() {
  const state = useVoiceAssistantState();
  // Mute stands where the mic was and End where the send circle was, at the send circle's size.
  return (
    <div data-voice-composer-controls className="flex items-center gap-1.5">
      <VoiceMuteButton
        muted={state.muted}
        disabled={!state.handsFreeActive && !state.muted}
        onToggle={toggleVoiceAssistantMute}
        variant="bar"
        className="size-7"
      />
      <VoiceEndButton
        onEnd={() => setVoiceModeOpen(false)}
        className="size-7 [&_svg]:size-3.5 active:scale-[0.92]"
      />
    </div>
  );
}
