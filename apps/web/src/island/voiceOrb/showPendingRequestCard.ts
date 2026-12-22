import { chatScrollViewAt } from "../../components/chat/chatScrollView";
import { getVoiceAssistantState, talkWaitingRequest } from "../voiceAssistantStore";
import { voiceThreadRelay, type VoiceRelayRequest } from "../voiceThreadRelay";

/** The chat as Show sees it: what it renders now, and how to move it. */
export interface RequestCardChat<Card> {
  /** The card that waits on you, when the chat renders it right now. */
  readonly findCard: () => Card | null;
  /** Whether any of the card is in the part of the chat you can see. */
  readonly onScreen: (card: Card) => boolean;
  /** Sends the chat to its end, where a waiting card sits. */
  readonly scrollToEnd: () => void;
  /** Puts the chat at its end directly; false when it is there already. */
  readonly jumpToEnd: () => boolean;
  /** Centres the card and marks it. */
  readonly reveal: (card: Card) => void;
  /** Calls back whenever the chat scrolls or renders something, until the returned cleanup runs. */
  readonly watch: (onChange: () => void) => () => void;
  /** The chat never rendered the card: goes to where it can be answered, if that is elsewhere. */
  readonly missing: () => void;
}

/** How long Show waits for the chat to bring the card on screen. */
export const SHOW_REQUEST_CARD_WAIT_MS = 4000;
/** The chat counts as arrived once the card is on screen and nothing has moved for this long. */
export const SHOW_REQUEST_CARD_SETTLE_MS = 150;
/** Nothing moving for this long without the card on screen: the chat is not on its way there. */
export const SHOW_REQUEST_CARD_REST_MS = 400;

/**
 * Shows the card that waits on you. Far away the chat may not render it, and its place is a guess
 * until the rows between are measured: Show sends the chat to its end and reveals the card once it
 * is on screen and the chat rests, going there itself where the chat stops short. A card the chat
 * never renders is `missing`; no other card stands in for it. Returns a cancel.
 */
export function showRequestCard<Card>(
  chat: RequestCardChat<Card>,
  waitMs = SHOW_REQUEST_CARD_WAIT_MS,
): () => void {
  const shown = () => {
    const card = chat.findCard();
    return card !== null && chat.onScreen(card) ? card : null;
  };
  const revealNow = () => {
    const card = chat.findCard();
    if (card !== null) chat.reveal(card);
    return card !== null;
  };
  if (shown() !== null) {
    revealNow();
    return () => {};
  }
  let unwatch: (() => void) | null = null;
  let settle: ReturnType<typeof setTimeout> | null = null;
  let rest: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    clearTimeout(deadline);
    if (settle !== null) clearTimeout(settle);
    if (rest !== null) clearTimeout(rest);
    settle = null;
    rest = null;
    unwatch?.();
    unwatch = null;
  };
  // Out of time: the card, if it rendered, is revealed from where the chat stands.
  const deadline = setTimeout(() => {
    stop();
    if (!revealNow()) chat.missing();
  }, waitMs);
  const awaitRest = () => {
    if (rest !== null) clearTimeout(rest);
    rest = setTimeout(() => {
      rest = null;
      // At rest short of the card: one that is rendered is revealed from here, else on to the end.
      if (chat.findCard() !== null) {
        stop();
        revealNow();
      } else if (chat.jumpToEnd()) awaitRest();
    }, SHOW_REQUEST_CARD_REST_MS);
  };
  unwatch = chat.watch(() => {
    if (settle !== null) clearTimeout(settle);
    settle = null;
    awaitRest();
    if (shown() === null) return;
    settle = setTimeout(() => {
      stop();
      revealNow();
    }, SHOW_REQUEST_CARD_SETTLE_MS);
  });
  chat.scrollToEnd();
  awaitRest();
  return stop;
}

/**
 * The chat `chat()` finds (none while it isn't there yet): a chat left open under this page stays
 * mounted, and its cards are not it. `requestId` names the one card Show looks for.
 */
const chatIn = (
  chat: () => ParentNode | null,
  requestId: () => string | null,
  missing: () => void,
): RequestCardChat<HTMLElement> => ({
  missing,
  // Only the request Show was asked for, wherever the chat shows it: a subagent's in its own card
  // or the Whisper Pill, a question in the composer. Until the app has loaded it there is no card.
  findCard: () => {
    const id = requestId();
    return id
      ? (chat()?.querySelector<HTMLElement>(`[data-request-id="${CSS.escape(id)}"]`) ?? null)
      : null;
  },
  onScreen: (card) => {
    const rect = card.getBoundingClientRect();
    const view = card.closest(".messages-timeline-scroll")?.getBoundingClientRect();
    return rect.bottom > (view?.top ?? 0) && rect.top < (view?.bottom ?? window.innerHeight);
  },
  // Not through the pill: Find, a docked orb and its own exit all take it away.
  scrollToEnd: () => {
    const scroller = chat()?.querySelector(".messages-timeline-scroll");
    if (scroller) chatScrollViewAt(scroller)?.latest();
  },
  jumpToEnd: () => {
    const scroller = chat()?.querySelector(".messages-timeline-scroll");
    const view = scroller && chatScrollViewAt(scroller);
    if (!view || view.isAtEnd()) return false;
    view.latest();
    return true;
  },
  reveal: (card) => {
    // A card in the composer is outside the chat's scroller, and always in view.
    const view = chatScrollViewAt(card);
    void view?.reveal(() => view.offsetOf(card, 0.5), { animated: true });
    // Focus lands on the card, not on one of its buttons, so a stray Enter decides nothing.
    if (!card.hasAttribute("tabindex")) card.tabIndex = -1;
    card.focus({ preventScroll: true });
    // A card already in view doesn't move, so it lights up for a moment to show where it is.
    card.animate(
      [
        { boxShadow: "0 0 0 2px var(--ring)", borderRadius: "0.75rem" },
        { boxShadow: "0 0 0 2px transparent", borderRadius: "0.75rem" },
      ],
      { duration: 1400, easing: "ease-out" },
    );
  },
  watch: (onChange) => {
    const observer = new MutationObserver(onChange);
    observer.observe(document.body, { childList: true, subtree: true });
    // Scroll events don't bubble; capturing hears the timeline's.
    document.addEventListener("scroll", onChange, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", onChange, { capture: true });
    };
  },
});

let cancelPending: (() => void) | null = null;

export function revealVoiceRequest(target: {
  environmentId: string;
  threadId: string;
  requestId?: string;
}) {
  cancelPending?.();
  cancelPending = null;
  const { requestId } = target;
  if (!requestId) return;
  const selector = `[data-chat-environment="${CSS.escape(target.environmentId)}"][data-chat-thread="${CSS.escape(target.threadId)}"]`;
  cancelPending = showRequestCard(
    chatIn(
      () => document.querySelector(selector),
      () => requestId,
      () => {},
    ),
  );
}

type Asker = NonNullable<VoiceRelayRequest["asker"]>;

/**
 * The request Show was clicked for, fixed at the click out of what `waiting` says waits: one that
 * takes its place meanwhile is never shown instead. Null when nothing waited.
 */
export function showTarget(waiting: () => VoiceRelayRequest | null) {
  const asked = waiting();
  if (asked === null) return null;
  let id = asked.id;
  const current = () => {
    const now = waiting();
    return now !== null && now.kind === asked.kind && (id === null || now.id === id) ? now : null;
  };
  return {
    asked,
    /** Its id; one still loading at the click is taken once it loads, while the request waits. */
    id: () => (id ??= current()?.id ?? null),
    /** The chat that asks, for as long as the request waits; null once it was answered. */
    asker: () => current()?.asker ?? null,
  };
}

/**
 * Shows the card of the request Talk's line is about as Show is clicked, in the chat `orb` stands
 * in; one that takes its place meanwhile is never shown instead. Where that chat doesn't show it
 * (a subagent's it never renders, or one on a linked machine), `openThread` opens the chat that
 * asks, told which environment Talk runs in.
 */
export function showPendingRequestCard(
  orb: Element | null,
  openThread: (thread: Asker, talkEnvironmentId: string) => void,
): void {
  // A second Show replaces the wait of the first.
  cancelPending?.();
  cancelPending = null;
  const { sessionOpen, scopedThread } = getVoiceAssistantState();
  const target = showTarget(talkWaitingRequest);
  if (target === null || !scopedThread) return;
  const inChat = orb?.closest("[data-chat-canvas]") ?? null;
  const chat = chatIn(
    () =>
      inChat ??
      document.querySelector("[data-voice-chat-orb]")?.closest("[data-chat-canvas]") ??
      null,
    target.id,
    () => {
      // Answered while Show looked for it: there is nowhere left to lead.
      const asker = target.asker();
      if (asker) openThread(asker, scopedThread.environmentId);
    },
  );
  // A request on another machine has no card in this chat to wait for.
  const { asker } = target.asked;
  if (asker && asker.environmentId !== scopedThread.environmentId && chat.findCard() === null) {
    openThread(asker, scopedThread.environmentId);
    return;
  }
  if (!inChat) {
    // Away from Talk's chat (another tab of the bot's page), Show opens it and finds the card there
    // once the orb stands in it, never in another chat left mounted underneath.
    voiceThreadRelay(sessionOpen ? scopedThread : null)?.openChat();
  }
  cancelPending = showRequestCard(chat);
}
