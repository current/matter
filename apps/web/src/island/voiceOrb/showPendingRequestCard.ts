import { getVoiceAssistantState, talkWaitingRequestId } from "../voiceAssistantStore";
import { voiceThreadRelay } from "../voiceThreadRelay";

/** The chat as Show sees it: what it renders now, and how to move it. */
export interface RequestCardChat<Card> {
  /** The card that waits on you, when the chat renders it right now. */
  readonly findCard: () => Card | null;
  /** Whether any of the card is in the part of the chat you can see. */
  readonly onScreen: (card: Card) => boolean;
  /** Sends the chat to its end, where a waiting card sits, the chat's own way when it offers one. */
  readonly scrollToEnd: () => void;
  /** Puts the chat at its end directly; false when it is there already. */
  readonly jumpToEnd: () => boolean;
  /** Centres the card and marks it. */
  readonly reveal: (card: Card) => void;
  /** Calls back whenever the chat scrolls or renders something, until the returned cleanup runs. */
  readonly watch: (onChange: () => void) => () => void;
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
 * is on screen and the chat rests, going there itself where the chat stops short. Returns a cancel.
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
  // Out of time: whatever card there is gets revealed from where the chat stands.
  const deadline = setTimeout(() => {
    stop();
    revealNow();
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
 * mounted, and its cards are not it.
 */
const chatIn = (chat: () => ParentNode | null): RequestCardChat<HTMLElement> => ({
  // The request Talk names, wherever the chat shows it (a subagent's in its own card or the
  // Whisper Pill); else the last one waiting, as an answered one further up the chat is history.
  findCard: () => {
    const root = chat();
    const id = talkWaitingRequestId();
    const questions = root?.querySelector<HTMLElement>("[data-matter-questions]") ?? null;
    if (questions && getVoiceAssistantState().relayWaiting === "question") return questions;
    return (
      (id ? root?.querySelector<HTMLElement>(`[data-request-id="${CSS.escape(id)}"]`) : null) ??
      [
        ...(root?.querySelectorAll<HTMLElement>(
          "[data-pending-approval], [data-matter-child-approval], [data-matter-live-line][data-request-id]",
        ) ?? []),
      ].at(-1) ??
      questions
    );
  },
  onScreen: (card) => {
    const rect = card.getBoundingClientRect();
    const view = card.closest(".messages-timeline-scroll")?.getBoundingClientRect();
    return rect.bottom > (view?.top ?? 0) && rect.top < (view?.bottom ?? window.innerHeight);
  },
  scrollToEnd: () => chat()?.querySelector<HTMLElement>("[data-scroll-to-end]")?.click(),
  jumpToEnd: () => {
    const scroller = chat()?.querySelector<HTMLElement>(".messages-timeline-scroll");
    if (!scroller || scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 1) {
      return false;
    }
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: "auto" });
    return true;
  },
  reveal: (card) => {
    card.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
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

/**
 * Shows the card that waits on you in the chat `orb` stands in: its approval row, else its
 * questions.
 */
export function showPendingRequestCard(orb: Element | null): void {
  // A second Show replaces the wait of the first.
  cancelPending?.();
  const inChat = orb?.closest("[data-chat-canvas]") ?? null;
  if (!inChat) {
    // Away from Talk's chat (another tab of the bot's page), Show opens it and finds the card there
    // once the orb stands in it, never in another chat left mounted underneath.
    const { sessionOpen, scopedThread } = getVoiceAssistantState();
    voiceThreadRelay(sessionOpen ? scopedThread : null)?.openChat();
  }
  cancelPending = showRequestCard(
    chatIn(
      () =>
        inChat ??
        document.querySelector("[data-voice-chat-orb]")?.closest("[data-chat-canvas]") ??
        null,
    ),
  );
}
