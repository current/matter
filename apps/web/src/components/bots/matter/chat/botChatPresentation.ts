import type { MatterBotActivity, MatterBotAvatar } from "@t3tools/contracts";
import type { useGT } from "gt-react";
import { createContext, type ReactNode } from "react";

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
  /** Live runs whose steps the reader opened, by the user message that started them. */
  readonly openSteps: ReadonlySet<string>;
  readonly toggleSteps: (segmentKey: string) => void;
  /** Bot chats show every step, as a coding chat does ("Bot chats show work details"). */
  readonly showAllSteps: boolean;
  /** The page's Talk, which the composer's call circle starts and ends. */
  readonly talk: MatterBotTalk | null;
}

/**
 * Set only inside a native bot's chat. Upstream timeline and composer rows read it through
 * one-line hooks and draw the messenger look; everywhere else it is null and nothing changes.
 */
export const MatterBotChatPresentationCtx = createContext<MatterBotChatPresentation | null>(null);

/** A live picture of the bot's computer, drawn under the typing row while a run uses it. */
export const MatterBotLiveComputerCtx = createContext<ReactNode>(null);

/** The site the bot's browser is on during the live run, for "Rex is browsing acme.com…". */
export const MatterBotLiveHostCtx = createContext<string | null>(null);

/** The composer's prompt in a bot chat: "Message Rex". */
export function botChatPlaceholder(
  presentation: MatterBotChatPresentation | null,
  gt: ReturnType<typeof useGT>,
): string | null {
  return presentation ? gt`Message ${{ name: presentation.bot.name }}` : null;
}

/** The composer's prompt while the bot waits on an approval: "Tell Rex what to do instead". */
export function botChatRedirectPlaceholder(
  presentation: MatterBotChatPresentation | null,
  gt: ReturnType<typeof useGT>,
): string | null {
  return presentation ? gt`Tell ${{ name: presentation.bot.name }} what to do instead` : null;
}
