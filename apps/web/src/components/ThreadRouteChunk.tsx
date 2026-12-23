import ChatViewComponent from "./ChatView";
import { ChatView, rememberOpenedChat } from "./chatViewSlot";

ChatView.provide(ChatViewComponent);
rememberOpenedChat();

/** Loads ChatView with the thread and draft routes. The `_chat` layout draws it, so this is empty. */
export function ThreadRouteChunk() {
  return null;
}
