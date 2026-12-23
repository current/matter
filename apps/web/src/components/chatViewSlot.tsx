import type { ComponentProps } from "react";

import type ChatViewComponent from "./ChatView";
import { onDemand } from "../lib/matterOnDemand";

const OPENED_CHAT_KEY = "mattr:opened-chat:v1";

/**
 * ChatView, apart from the `_chat` layout that draws it, so a page without a chat (first run,
 * Settings, Bots) doesn't download it. The thread and draft routes hand it over with their own
 * chunk, so the router has it before it shows a chat and switching chats never waits.
 */
export const ChatView = onDemand<ComponentProps<typeof ChatViewComponent>>(
  () => import("./ChatView").then((module) => module.default),
  { required: true },
);

export function rememberOpenedChat() {
  try {
    localStorage.setItem(OPENED_CHAT_KEY, "1");
  } catch {
    // Without storage the chat still loads, only later on the next start.
  }
}

function hasOpenedChat() {
  try {
    return localStorage.getItem(OPENED_CHAT_KEY) !== null;
  } catch {
    return false;
  }
}

// Home opens a draft as soon as the projects are known, so a device that has chats starts loading
// now. Any other page leaves the chat for when one opens.
if (hasOpenedChat() && window.location.pathname === "/") void ChatView.preload();
