import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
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
import { voiceThreadRelay } from "../voiceThreadRelay";
import { useVoiceSessionLabel, useVoiceSessionView } from "../voiceSessionView";
import {
  useRunVoiceExceptionAction,
  useVoiceException,
  useVoicePresenceLabel,
  useVoiceRelayLabel,
  voicePresence,
} from "./useVoiceOverlaySnapshot";
import { VoiceEndButton, VoiceExceptionLine, VoiceMuteButton } from "./VoiceControls";
import { VoiceOrb } from "./VoiceOrb";
import { PAUSED_ORB } from "./VoiceOrbOverlay";

const TITLE_PREFIX = /^● .*? · /;

/** "● Listening · Matter" in the tab while a session is open, so a background tab shows the mic. */
function useVoiceTabTitle(label: string | null) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the voice state into document.title, which lives outside React
  useEffect(() => {
    if (label === null) return;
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
export function MatterVoiceChatOrb(props: {
  readonly thread: VoiceAssistantThreadScope | null;
  /** Ending: the orb fades out, then its room closes, so the timeline glides back down. */
  readonly leaving?: boolean;
}) {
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
      {slot
        ? createPortal(
            <VoiceChatOrb thread={props.thread} inFlow leaving={props.leaving ?? false} />,
            slot,
          )
        : null}
      {marker && !slot && !props.leaving ? (
        <VoiceChatOrb thread={props.thread} inFlow={false} leaving={false} />
      ) : null}
    </>
  );
}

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

function VoiceChatOrb(props: {
  readonly thread: VoiceAssistantThreadScope | null;
  readonly inFlow: boolean;
  readonly leaving: boolean;
}) {
  const gt = useGT();
  const state = useVoiceAssistantState();
  const view = useVoiceSessionView();
  const stateLabel = useVoiceSessionLabel(view);
  const orbStyle = useIslandSettings().voiceOrbStyle;
  const reducedMotion = usePrefersReducedMotion();
  const { thread } = props;
  const hostThreadKey = thread ? voiceModeThreadKey(thread.environmentId, thread.threadId) : null;
  const exception = useVoiceException(view, hostThreadKey);
  const scoped = state.scopedThread;
  // A session opened outside any chat takes the chat it shows in; one opened before the thread
  // list loaded carries a placeholder title until its chat knows the real one.
  const [collapsing, setCollapsing] = useState(false);
  if (collapsing && !props.leaving) setCollapsing(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer closes the orb's room once it has faded
  useEffect(() => {
    if (!props.leaving) return;
    const timer = setTimeout(() => setCollapsing(true), ORB_FADE_MS);
    return () => clearTimeout(timer);
  }, [props.leaving]);
  const adopt =
    !props.leaving &&
    thread !== null &&
    (scoped === null ||
      (voiceModeThreadKey(scoped.environmentId, scoped.threadId) === hostThreadKey &&
        scoped.title !== thread.title));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session's scope lives in the voice store, outside React
  useLayoutEffect(() => {
    if (adopt && thread) setVoiceAssistantScopedThread(thread);
  }, [adopt, thread]);
  const runAction = useRunVoiceExceptionAction(view);
  const presence = voicePresence(state, view);
  const presenceLabel = useVoicePresenceLabel(presence, stateLabel);
  const label = useVoiceRelayLabel(view, presenceLabel);
  useVoiceTabTitle(props.leaving ? null : label);
  // The orb says most states by itself; these need words, and under Reduce Motion every one does.
  // A bot's Talk always says whose turn it is (Listening, Speaking): its answers take a while.
  const showLabel =
    reducedMotion ||
    voiceThreadRelay(state.sessionOpen ? scoped : null) !== null ||
    label !== presenceLabel ||
    presence === "starting" ||
    view.muted ||
    (view.mode === "ptt" && view.state === "listening");
  // A briefing read out while the bot waits on you is speech too: the orb cuts it off, not the session.
  const speaking =
    view.state === "speaking" || state.speaking || state.approvalBriefing?.stage === "reading";
  const orbAction = speaking
    ? {
        label: gt({ context: "verb, stops the spoken reply" })`Interrupt`,
        run: bargeInVoiceAssistant,
      }
    : state.muted
      ? { label: gt({ context: "verb, microphone" })`Unmute`, run: toggleVoiceAssistantMute }
      : state.handsFreeActive
        ? { label: gt`Pause listening`, run: toggleVoiceAssistantHandsFree }
        : { label: gt`Resume listening`, run: toggleVoiceAssistantHandsFree };
  const leaving = props.leaving;
  return (
    <div
      data-voice-chat-orb
      data-voice-state={view.state}
      inert={leaving}
      className={cn(
        "pointer-events-none grid transition-[grid-template-rows] duration-200 ease-out",
        props.inFlow ? "relative" : "absolute inset-x-0 bottom-full z-10",
      )}
      style={{ gridTemplateRows: collapsing ? "0fr" : "1fr" }}
    >
      <div
        className={cn(
          "flex min-h-0 flex-col items-center transition-[opacity,scale] duration-150 ease-out",
          leaving && "scale-90 opacity-0",
          collapsing && "overflow-hidden",
        )}
      >
        <button
          type="button"
          aria-label={orbAction.label}
          onClick={orbAction.run}
          className="pointer-events-auto cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <span className={cn("flex", presence === "paused" && PAUSED_ORB)}>
            <VoiceOrb
              style={orbStyle}
              state={voiceOrbState(view)}
              level={view.level}
              still={leaving || presence === "paused"}
              size={84}
            />
          </span>
        </button>
        {/* A fixed room under the orb for the label or the line a state adds, so neither moves it. */}
        <div className="relative flex h-11 w-full shrink-0 items-center justify-center">
          {exception && !leaving ? (
            <VoiceExceptionLine
              exception={exception}
              singleLine
              onAction={() => exception.action && runAction(exception.action.id)}
              className={cn(
                "pointer-events-auto min-h-7 max-w-[min(30rem,calc(100%-2rem))] rounded-full border border-border bg-popover py-0.5 ps-3 shadow-sm",
                exception.action ? "pe-0.5" : "pe-3",
              )}
            />
          ) : null}
          <p
            data-voice-label
            role={exception && exception.tone !== "neutral" ? undefined : "status"}
            aria-live="polite"
            className={cn(
              "text-center text-xs text-muted-foreground",
              (!showLabel || exception) && "sr-only",
            )}
          >
            {leaving ? null : label}
          </p>
        </div>
      </div>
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
