import { useNavigate } from "@tanstack/react-router";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { canCancelVoiceWork } from "../../../../../matter/voice-assistant/voiceSessionView";
import { revealVoiceRequest } from "./showPendingRequestCard";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { ComposerBanner } from "~/components/chat/ComposerBanner";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { voiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import {
  bargeInVoiceAssistant,
  cancelVoiceWork,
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
import { chatScrollViewAt } from "../../components/chat/chatScrollView";
import { VoiceEndButton, VoiceExceptionLine, VoiceMuteButton } from "./VoiceControls";
import { VoiceOrb } from "./VoiceOrb";
import { PAUSED_ORB } from "./VoiceOrbOverlay";
import { chatRunsUnderOrb, dockTimeline } from "./voiceOrbDock";

function VoiceWorkRows() {
  const gt = useGT();
  const navigate = useNavigate();
  const { work, connecting } = useVoiceAssistantState();
  if (!work.length) return null;
  return (
    <div className="pointer-events-auto max-h-24 w-full max-w-md shrink-0 overflow-y-auto rounded-2xl border border-border bg-popover p-1 text-xs shadow-sm">
      {work.map((job) => {
        const label = [job.title, job.summary].filter(Boolean).join(" · ");
        return (
          <div key={job.taskId} role="group" aria-label={label} className="flex items-center gap-1">
            <button
              type="button"
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-start hover:bg-foreground/8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              onClick={() =>
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: {
                    environmentId: EnvironmentId.make(job.environmentId),
                    threadId: ThreadId.make(job.threadId),
                  },
                }).then(() => revealVoiceRequest(job))
              }
            >
              <span role="status" className="line-clamp-2 flex-1 break-words">
                {label}
              </span>
              <span className="shrink-0 font-medium">
                {job.status === "needsInput" ? gt`Review` : gt`Open chat`}
              </span>
            </button>
            {canCancelVoiceWork(job) ? (
              <button
                type="button"
                disabled={connecting}
                className="shrink-0 cursor-pointer rounded-full bg-foreground/8 px-3 py-1.5 font-medium hover:bg-foreground/14 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50"
                onClick={() => cancelVoiceWork(job.taskId)}
              >{gt`Cancel task`}</button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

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
  /** The orb stands docked in its line, which offers Scroll to end in place of the chat's pill. */
  readonly onDockedChange?: ((docked: boolean) => void) | undefined;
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
            <VoiceChatOrb
              thread={props.thread}
              inFlow
              leaving={props.leaving ?? false}
              onDockedChange={props.onDockedChange}
            />,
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
const ORB_SIZE = 84;
const DOCKED_ORB_SIZE = 28;

/**
 * True while chat content runs into the room `root` (the orb) stands in: the chat is scrolled
 * away from its end. Read a frame after each change, once the timeline has followed its own end.
 */
function useChatRunsUnderOrb(root: HTMLElement | null): boolean {
  const [under, setUnder] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the timeline's scroll position and layout, which live in the DOM; before paint, so the chat's pill leaves before the room lifts it
  useLayoutEffect(() => {
    const canvas = root?.closest<HTMLElement>("[data-chat-canvas]");
    if (!root || !canvas) return;
    // The timeline can mount a new scroller or list under the same chat (a model change starts a
    // new session), so each look finds them again rather than keep the first ones.
    let scroller: HTMLElement | null = null;
    let content: Element | null = null;
    let unobserve = () => {};
    let frame = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const nextScroller = canvas.querySelector<HTMLElement>(".messages-timeline-scroll");
        const nextContent = nextScroller?.firstElementChild ?? null;
        // Caught between one timeline and the next: look again shortly, as nothing else will call.
        clearTimeout(retry);
        if (!nextScroller || !nextContent) retry = setTimeout(schedule, 250);
        if (nextScroller !== scroller || nextContent !== content) {
          unobserve();
          scroller = nextScroller;
          content = nextContent;
          // A reply that grows while the chat stays put moves its end without a scroll.
          unobserve = scroller
            ? observeResize(content ? [scroller, content] : scroller, schedule)
            : () => {};
        }
        setUnder(
          scroller !== null &&
            chatRunsUnderOrb(dockTimeline(scroller), root.getBoundingClientRect().top),
        );
      });
    };
    // A chat already running past the room's foot is scrolled away, whatever it follows next.
    const opening = canvas.querySelector(".messages-timeline-scroll");
    if (opening && chatRunsUnderOrb(dockTimeline(opening), root.getBoundingClientRect().bottom)) {
      // oxlint-disable-next-line react/set-state-in-effect -- only the laid-out chat tells, and a frame later the pill has already jumped
      setUnder(true);
    }
    schedule();
    // Scroll events don't bubble; caught on their way down, they reach here from any scroller.
    canvas.addEventListener("scroll", schedule, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(retry);
      canvas.removeEventListener("scroll", schedule, { capture: true });
      unobserve();
    };
  }, [root]);
  return under && root !== null;
}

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
  readonly onDockedChange?: ((docked: boolean) => void) | undefined;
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
    state.speaking ||
    reducedMotion ||
    voiceThreadRelay(state.sessionOpen ? scoped : null) !== null ||
    label !== presenceLabel ||
    presence === "starting" ||
    view.muted ||
    (view.mode === "ptt" && view.state === "listening");
  const orbAction =
    view.state === "speaking" || state.speaking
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
  const [root, setRoot] = useState<HTMLElement | null>(null);
  // Scrolled away from the chat's end, the orb steps out of the turns' way: it docks, small, into
  // its line, as a tab on the composer's top edge. Its room stays, so nothing you read moves.
  const docked = useChatRunsUnderOrb(props.inFlow && !leaving ? root : null);
  // The orb and its line's button are drawn anew as they dock and undock. Whichever held the
  // keyboard focus keeps it; the orb takes it from Scroll to end, which goes away.
  const [wasDocked, setWasDocked] = useState(docked);
  const [refocus, setRefocus] = useState<{ readonly control: "orb" | "action" } | null>(null);
  if (docked !== wasDocked) {
    setWasDocked(docked);
    const held = root?.contains(document.activeElement) ? document.activeElement : null;
    setRefocus(
      held ? { control: held.closest("[data-voice-exception]") ? "action" : "orb" } : null,
    );
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keyboard focus lives in the DOM, and the control that held it was replaced by this render
  useLayoutEffect(() => {
    if (!refocus || !root) return;
    const orbButton = root.querySelector<HTMLElement>("[data-voice-orb-button]");
    const target =
      refocus.control === "action"
        ? (root.querySelector<HTMLElement>("[data-voice-exception] button") ?? orbButton)
        : orbButton;
    target?.focus({ preventScroll: true });
  }, [refocus, root]);
  const { onDockedChange } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- docking follows the timeline's scroll position in the DOM, and the chat's pill must step aside before the docked line paints
  useLayoutEffect(() => {
    if (!docked) return;
    onDockedChange?.(true);
    return () => onDockedChange?.(false);
  }, [docked, onDockedChange]);
  const orb = (size: number) => (
    <button
      type="button"
      data-voice-orb-button
      aria-label={orbAction.label}
      onClick={orbAction.run}
      // The focus ring is drawn over the orb, which would cover one of the button's own, and in
      // two tones: the text colour against the bar, and the bar's colour against the orb.
      className="pointer-events-auto relative shrink-0 cursor-pointer rounded-full outline-none transition-opacity duration-150 ease-out after:pointer-events-none after:absolute after:inset-0 after:rounded-full focus-visible:after:ring-2 focus-visible:after:ring-foreground focus-visible:after:ring-inset focus-visible:after:outline-1 focus-visible:after:-outline-offset-3 focus-visible:after:outline-background starting:opacity-0 motion-reduce:transition-none"
    >
      <span className={cn("flex", presence === "paused" && PAUSED_ORB)}>
        <VoiceOrb
          style={orbStyle}
          state={voiceOrbState(view)}
          level={view.level}
          still={leaving || presence === "paused"}
          size={size}
        />
      </span>
    </button>
  );
  const line = (
    <>
      {docked ? orb(DOCKED_ORB_SIZE) : null}
      {exception && !leaving ? (
        <VoiceExceptionLine
          exception={exception}
          singleLine
          onAction={() => exception.action && runAction(exception.action.id, root)}
          className={cn(
            "pointer-events-auto min-h-7 py-0.5",
            docked
              ? "min-w-0"
              : "max-w-[min(30rem,calc(100%-2rem))] rounded-full border border-border bg-popover ps-3 shadow-sm",
            !docked && (exception.action ? "pe-0.5" : "pe-3"),
          )}
        />
      ) : null}
      <p
        data-voice-label
        role={exception && exception.tone !== "neutral" ? undefined : "status"}
        aria-live="polite"
        className={cn(
          "text-center text-xs text-muted-foreground",
          docked && "pe-2",
          (!showLabel || exception) && "sr-only",
        )}
      >
        {leaving ? null : state.speaking ? gt({ context: "Voice Mode status" })`Speaking` : label}
      </p>
      {docked ? (
        <button
          type="button"
          aria-label={gt`Scroll to end`}
          // Stands in for the chat's own pill, which is hidden while docked.
          onClick={() => {
            const canvas = root?.closest("[data-chat-canvas]");
            const scroller = canvas?.querySelector(".messages-timeline-scroll");
            if (scroller) chatScrollViewAt(scroller)?.latest();
          }}
          className="pointer-events-auto -me-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <ChevronDownIcon className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </>
  );
  return (
    <div
      ref={setRoot}
      data-voice-chat-orb
      data-voice-state={view.state}
      data-voice-docked={docked ? "" : undefined}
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
        <div className="flex shrink-0" style={{ height: ORB_SIZE }}>
          {docked ? null : orb(ORB_SIZE)}
        </div>
        {!leaving ? <VoiceWorkRows /> : null}
        {/* A fixed room under the orb for the label or the line a state adds, so neither moves it. */}
        <div
          data-voice-orb-line
          className={cn(
            "relative flex h-11 w-full shrink-0 justify-center gap-2",
            // Docked, the tab stands on a strip of the page's own colour, faded in from above: the
            // timeline ends over the tab, so no line of a turn runs beside or under it, and
            // nothing hidden there takes a click.
            docked
              ? "pointer-events-auto items-end bg-background before:absolute before:inset-x-0 before:bottom-full before:h-4 before:bg-linear-to-b before:from-transparent before:to-background"
              : "items-center",
          )}
        >
          {docked ? (
            // Docked, the line is part of the composer, a tab tucked under its top edge like Stash,
            // rather than something floating over the chat.
            <ComposerBanner.Root
              width="content"
              density="comfortable"
              variant={exception && exception.tone !== "neutral" ? "warning" : "default"}
              className="pointer-events-auto max-w-[min(32rem,100%)] translate-y-[calc(1rem+1px)]"
            >
              <div className="flex min-w-0 items-center gap-2 pe-0.5">{line}</div>
            </ComposerBanner.Root>
          ) : (
            line
          )}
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
