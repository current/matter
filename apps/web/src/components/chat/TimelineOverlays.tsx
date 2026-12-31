import { msg, T, useMessages } from "gt-react";
import { ChevronDownIcon, PaperclipIcon } from "lucide-react";
import { type MouseEvent as ReactMouseEvent, useState } from "react";

import { useMatterPresence } from "../../lib/matterPresence";
import { MatterLiveText } from "../matter/MatterLiveText";
import { Button } from "../ui/button";
import type { ChatScrollPill as ChatScrollPillState } from "./chatScrollView";

export function WorkspaceFileDropOverlay() {
  return (
    <div
      className="pointer-events-none absolute inset-2 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary/60 bg-primary/[0.035]"
      data-chat-workspace-drop-overlay="true"
    >
      <div
        role="status"
        data-matter-drop-label=""
        className="flex items-center gap-2 rounded-full border border-primary/25 bg-background/95 px-4 py-2.5 text-sm font-medium text-foreground shadow-lg"
      >
        <PaperclipIcon
          className="size-4 text-primary"
          aria-hidden="true"
          data-matter-drop-glyph=""
        />
        <T>Drop files to attach</T>
      </div>
    </div>
  );
}

const PILL_LABELS = {
  input: msg("Needs your input"),
  new: msg("New message"),
  working: msg("Working"),
  latest: msg("Jump to latest"),
} as const;

type PillLabel = keyof typeof PILL_LABELS;
const pillKey = () => "pill";

/**
 * Calls `done` once the pill's fade ends, or at once when none runs (no stylesheet, as under tests).
 * A chat hidden mid-way drops the transition, which ends it too.
 */
function whenFaded(element: Element, done: () => void) {
  const fade = element
    .getAnimations()
    .find((running) => "transitionProperty" in running && running.transitionProperty === "opacity");
  if (fade === undefined) return done();
  let current = true;
  const end = () => {
    if (current) done();
  };
  fade.finished.then(end, end);
  return () => {
    current = false;
  };
}

/** Keeps a leaving pill where it stood when the composer below it changes height, until it returns. */
function holdPlace(slot: HTMLElement | null) {
  if (slot === null) return;
  const { bottom } = slot.style;
  slot.style.bottom = getComputedStyle(slot).bottom;
  return () => {
    slot.style.bottom = bottom;
  };
}

const POINTER_EVENTS = [
  "pointerdown",
  "pointerup",
  "mousedown",
  "mouseup",
  "click",
  "dblclick",
] as const;
const DOUBLE_CLICK_MS = 500;

/** Drops a double-click's second click where the pill was, so it can't reach the chat behind. */
function dropSecondClick(pill: Element) {
  const { left, right, top, bottom } = pill.getBoundingClientRect();
  const page = pill.ownerDocument;
  const listening = new AbortController();
  const drop = (event: MouseEvent) => {
    const { clientX: x, clientY: y } = event;
    if (x < left || x > right || y < top || y > bottom) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const type of POINTER_EVENTS) {
    page.addEventListener(type, drop, { capture: true, signal: listening.signal });
  }
  setTimeout(() => listening.abort(), DOUBLE_CLICK_MS);
}

/** Focus leaves the pill for the message field nearest it, or for nothing in a read-only chat. */
function focusNearestField(pill: HTMLElement) {
  for (let area = pill.parentElement; area !== null; area = area.parentElement) {
    const field = area.querySelector<HTMLElement>("textarea:enabled");
    if (field) return field.focus({ preventScroll: true });
  }
  pill.blur();
}

/** Sits `bottom` up, clear of the composer. The label says what waits at the end of the chat. */
export function ChatScrollPill(props: {
  readonly bottom: number | string;
  /** Null while something else takes its place, such as find in thread, even over keyboard focus. */
  readonly pill: ChatScrollPillState | null;
  readonly onClick: () => void;
  /** Takes focus after a keyboard press. By default the nearest text field does. */
  readonly focusComposer?: () => void;
}) {
  const m = useMessages();
  const label = props.pill?.label ?? null;
  const [focused, setFocused] = useState(false);
  // A pointer never focuses the button. Under keyboard focus it stays until focus moves on.
  const shown = props.pill && (label ?? (focused ? "latest" : null));
  const [opens, setOpens] = useState(props.pill?.opens);
  const opened = props.pill !== null && props.pill.opens !== opens;
  if (opened) setOpens(props.pill?.opens);
  const { entries, entered, exited } = useMatterPresence<PillLabel>(
    shown === null ? [] : [shown],
    pillKey,
    { instant: opened },
  );
  const press = (event: ReactMouseEvent<HTMLElement>) => {
    const pill = event.currentTarget;
    const byKeyboard = event.detail === 0;
    if (!byKeyboard) dropSecondClick(pill);
    props.onClick();
    if (!byKeyboard) return;
    if (props.focusComposer) props.focusComposer();
    else focusNearestField(pill);
  };
  return (
<<<<<<< refs/up/ours
    <>
      <span role="status" className="sr-only">
        {label && m(PILL_LABELS[label])}
      </span>
      {entries.map(({ key, item, phase }) => {
        const leaving = phase === "exit";
        const settle = () => (leaving ? exited(key) : entered(key));
        return (
          <div
            key={key}
            ref={leaving ? holdPlace : undefined}
            className="chat-scroll-to-bottom pointer-events-none absolute z-30 flex justify-center py-1.5"
            style={{ bottom: props.bottom }}
          >
            <Button
              ref={(element) =>
                element === null || phase === "steady" ? undefined : whenFaded(element, settle)
              }
              data-scroll-to-end="true"
              data-phase={phase === "steady" ? undefined : phase}
              inert={leaving}
              onPointerDown={(event) => event.preventDefault()}
              onClick={press}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              className={leaving ? undefined : "pointer-events-auto"}
              size="xs"
              variant="glass"
            >
              <ChevronDownIcon className="size-3.5" />
              <MatterLiveText text={m(PILL_LABELS[item])} hold={leaving} glide />
            </Button>
          </div>
        );
      })}
    </>
||||||| refs/up/base
    <div
      className="chat-scroll-to-bottom pointer-events-none absolute z-30 flex justify-center py-1.5"
      style={{ bottom: props.bottom }}
    >
      <Button
        data-scroll-to-end="true"
        onPointerDown={(event) => event.preventDefault()}
        onClick={props.onScrollToEnd}
        className="pointer-events-auto"
        size="xs"
        variant="glass"
      >
        <ChevronDownIcon className="size-3.5" />
        <T>Scroll to end</T>
        {props.summary === null ? null : (
          <span className="text-muted-foreground">
            <span aria-hidden>· </span>
            {props.summary}
          </span>
        )}
      </Button>
    </div>
=======
    <div
      className="chat-scroll-to-bottom pointer-events-none absolute z-30 flex select-none justify-center py-1.5"
      style={{ bottom: props.bottom }}
    >
      <Button
        data-scroll-to-end="true"
        onPointerDown={(event) => event.preventDefault()}
        onClick={props.onScrollToEnd}
        className="pointer-events-auto"
        size="xs"
        variant="glass"
      >
        <ChevronDownIcon className="size-3.5" />
        <T>Scroll to end</T>
        {props.summary === null ? null : (
          <span className="text-muted-foreground">
            <span aria-hidden>· </span>
            {props.summary}
          </span>
        )}
      </Button>
    </div>
>>>>>>> refs/up/theirs
  );
}
