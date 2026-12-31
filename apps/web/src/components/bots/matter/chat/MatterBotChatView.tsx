import { matterBotChatThemeCssVars } from "@t3tools/client-runtime/matter/bot-avatar";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBotActivity } from "@t3tools/contracts/matterNativeBots";
import { Children, useState, type CSSProperties, type ReactNode } from "react";

import { ComposerHandleContext } from "../../../../composerHandleContext";
import ChatView from "../../../ChatView";
import { BackgroundThreadContext } from "../../../chat/backgroundThread";
import { useOpenThreadPage } from "../../../workflows/WorkflowThreadPane";
import type { MatterBotTalk } from "../MatterBotTalk";
import {
  MatterBotChatPresentationCtx,
  MatterBotLiveComputerCtx,
  type MatterBotChatIdentity,
} from "./botChatPresentation";
import { BotTypingRow } from "./BotTypingRow";
import { BotTypingRowSlot } from "./botTypingRowSlot";

BotTypingRowSlot.provide(BotTypingRow);

/**
 * A native bot's chat: upstream's ChatView, drawn as a messenger. The presentation context turns
 * the bot's replies into avatar-led bubbles, folds each run to one activity line and strips the
 * coding pickers from the composer. "Open as thread" still reaches the full coding chat.
 */
export function MatterBotChatView({
  threadRef,
  bot,
  activity,
  needsSignIn = false,
  talk,
  onOpenIntegrations = null,
  liveComputer = null,
  children,
}: {
  threadRef: ScopedThreadRef;
  bot: MatterBotChatIdentity;
  activity: MatterBotActivity;
  needsSignIn?: boolean;
  /** The page's Talk: the composer's empty primary circle calls the bot with it. */
  talk: MatterBotTalk | null;
  /** Opens the bot's unified Integrations modal from the composer menu. */
  onOpenIntegrations?: (() => void) | null;
  /** Shown under the typing row while a run uses the bot's computer (its live thumbnail). */
  liveComputer?: ReactNode;
  /** Strips shown above the transcript (computer link, assignments). */
  children?: ReactNode;
}) {
  const openThreadPage = useOpenThreadPage();
  const openFull = () => openThreadPage(threadRef);
  const [openSteps, setOpenSteps] = useState<ReadonlySet<string>>(() => new Set());
  const toggleSteps = (key: string) =>
    setOpenSteps((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const bannerChildren = Children.toArray(children);
  const themeStyle = matterBotChatThemeCssVars(bot.avatar) as unknown as CSSProperties;
  return (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div
      data-side-chat-pane
      className="flex min-h-0 flex-1 flex-col"
      data-matter-bot-chat=""
      data-matter-bot-presentation=""
      style={themeStyle}
    >
      {bannerChildren.length > 0 ? (
        <div data-matter-bot-banner="" className="shrink-0">
          {children}
        </div>
      ) : null}
      <MatterBotChatPresentationCtx
        value={{
          bot,
          activity,
          needsSignIn,
          openSteps,
          toggleSteps,
          showAllSteps: false,
          talk,
          onOpenIntegrations,
        }}
      >
        <MatterBotLiveComputerCtx value={liveComputer}>
          <BackgroundThreadContext value>
            <ComposerHandleContext value={null}>
              <ChatView
                environmentId={threadRef.environmentId}
                threadId={threadRef.threadId}
                routeKind="server"
                embedded={{ hostRef: threadRef, openToolDiff: openFull, runShellCommand: openFull }}
              />
            </ComposerHandleContext>
          </BackgroundThreadContext>
        </MatterBotLiveComputerCtx>
      </MatterBotChatPresentationCtx>
    </div>
  );
}
