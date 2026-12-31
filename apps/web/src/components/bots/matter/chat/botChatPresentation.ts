import type { MatterAiStatusPhase } from "@t3tools/client-runtime/matter/ai-status";
import {
  matterBotLiveFace,
  type MatterBotAvatarState,
} from "@t3tools/client-runtime/matter/bot-avatar/motion";
import type { MatterBotActivity, MatterBotAvatar } from "@t3tools/contracts/matterNativeBots";
import * as Atom from "effect/reactivity/Atom";
import type { useGT } from "gt-react";
import { createContext, type ReactNode } from "react";

import { observeResize } from "../../../../lib/observeResize";
import type { MatterBotTalk } from "../MatterBotTalk";

/** The bot a chat belongs to, as its messages and status rows draw it. */
export interface MatterBotChatIdentity {
  readonly id: string;
  readonly name: string;
  readonly handle: string;
  readonly avatar: MatterBotAvatar;
}

export interface MatterBotChatPresentation {
  readonly bot: MatterBotChatIdentity;
  readonly activity: MatterBotActivity;
  /** The run waits for the user to sign in on the bot's computer. */
  readonly needsSignIn?: boolean;
  /** Live runs whose steps the reader opened, by the user message that started them. */
  readonly openSteps: ReadonlySet<string>;
  readonly toggleSteps: (segmentKey: string) => void;
  /** Bot chats show every step, as a coding chat does ("Bot chats show work details"). */
  readonly showAllSteps: boolean;
  /** The page's Talk, which the composer's call circle starts and ends. */
  readonly talk: MatterBotTalk | null;
  /** Opens the bot's unified Integrations modal from the chat composer menu. */
  readonly onOpenIntegrations?: (() => void) | null;
}

/**
 * Set only inside a native bot's chat. Upstream timeline and composer rows read it through
 * one-line hooks and draw the messenger look; everywhere else it is null and nothing changes.
 */
export const MatterBotChatPresentationCtx = createContext<MatterBotChatPresentation | null>(null);

/** The face of the chat's live turn, for its live row and the title pill alike. */
export function botChatLiveFace(
  presentation: MatterBotChatPresentation,
  phase: MatterAiStatusPhase,
): MatterBotAvatarState {
  return matterBotLiveFace(presentation.needsSignIn ? "input" : phase);
}

/**
 * The face an open bot chat's live row wears, by scoped thread key, for the title pill outside
 * the chat; null while no live row shows.
 */
export const matterBotLiveFaceAtom = Atom.family((_threadKey: string) =>
  Atom.make<MatterBotAvatarState | null>(null).pipe(Atom.keepAlive),
);

/** A live picture of the bot's computer, drawn under the typing row while a run uses it. */
export const MatterBotLiveComputerCtx = createContext<ReactNode>(null);

/** The site the bot's browser is on during the live run, for "Browsing acme.com". */
export const MatterBotLiveHostCtx = createContext<string | null>(null);

/** Specific live step phrase for the active bot run (e.g., "Searching X for prompts"). */
export const MatterBotLiveActivityCtx = createContext<string | null>(null);

/** The composer's prompt in a bot chat: "Message Rex". */
export function botChatPlaceholder(
  presentation: MatterBotChatPresentation | null,
  gt: ReturnType<typeof useGT>,
  hasAttachments = false,
): string | null {
  if (presentation && hasAttachments) return gt`Add a message, or hit send`;
  return presentation ? gt`Message ${{ name: presentation.bot.name }}` : null;
}

/** The composer's prompt while the bot waits on an approval: "Tell Rex what to do instead". */
export function botChatRedirectPlaceholder(
  presentation: MatterBotChatPresentation | null,
  gt: ReturnType<typeof useGT>,
): string | null {
  return presentation ? gt`Tell ${{ name: presentation.bot.name }} what to do instead` : null;
}

/** Animate the rim, leaving the measured grid at its natural size and its controls on the bottom. */
export function observeBotComposer(surface: HTMLElement) {
  const rim = surface.parentElement;
  if (!rim) return;
  const motion = window.matchMedia(
    "(min-width: 640px) and (prefers-reduced-motion: no-preference)",
  );
  let previous = surface.offsetHeight;
  let glide: Animation | undefined;
  const stop = observeResize(surface, () => {
    const next = surface.offsetHeight;
    if (next === previous) return;
    const from = glide?.playState === "running" ? rim.getBoundingClientRect().height : previous + 2;
    previous = next;
    glide?.cancel();
    if (!motion.matches || !next) return;
    glide = rim.animate([{ height: `${from}px` }, { height: `${next + 2}px` }], {
      duration: 210,
      easing: "cubic-bezier(0.2, 0, 0, 1)",
    });
  });
  return () => {
    stop();
    glide?.cancel();
  };
}
