import { useLayoutEffect, type ReactNode } from "react";

import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import type { ChatScrollView } from "./chatScrollView";
import { ChatScrollPill } from "./TimelineOverlays";
import { useChatScrollPill } from "./useChatScroll";

/** Reads the pill itself, so the chat doesn't render again each time it comes or goes. */
export function MatterChatScrollPill(props: {
  readonly scroll: ChatScrollView;
  /** Something else has the pill's place, such as find in thread. */
  readonly hidden: boolean;
  readonly composerOverlay: HTMLElement | null;
  /** Measures again where the pill sits over the composer. */
  readonly onPlace: () => void;
  readonly focusComposer: () => void;
}) {
  const { composerOverlay, onPlace } = props;
  const pill = useChatScrollPill(props.scroll);
  const labelled = pill.label !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- places the pill against the composer's DOM before it paints
  useLayoutEffect(() => {
    if (!composerOverlay) return;
    onPlace();
    // Once more after layout: the pill can mount a commit after its label.
    const stop = observeResize(composerOverlay, () => {
      stop();
      onPlace();
    });
    return stop;
  }, [
    composerOverlay,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the pill coming or going changes the box this measures
    labelled,
    onPlace,
  ]);
  return (
    <ChatScrollPill
      bottom="var(--chat-scroll-pill-bottom, 4px)"
      pill={props.hidden ? null : pill}
      onClick={props.scroll.latest}
      focusComposer={props.focusComposer}
    />
  );
}

/** The dictation level's place above the composer, one step up while the pill is there. */
export function MatterDictationPillPlace(props: {
  /** Null while the pill can't show. */
  readonly scroll: ChatScrollView | null;
  readonly covered: boolean;
  readonly children: ReactNode;
}) {
  const pill = useChatScrollPill(props.scroll);
  return (
    <div
      data-chat-composer-dictation-pill="true"
      className={cn(
        "pointer-events-none absolute inset-x-0 bottom-full z-20 flex justify-center",
        // Both sit centered above the composer, so the pill moves above the button.
        pill.label !== null && !props.covered ? "mb-12" : "mb-2",
      )}
    >
      {props.children}
    </div>
  );
}
