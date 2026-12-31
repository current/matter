import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasCommentThread,
  CanvasPage,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";

/** Replies by someone else since the user last opened the thread, as the canvas counts them. */
export function isDesignCommentUnread(thread: CanvasCommentThread): boolean {
  const readAt = thread.readAt ? Date.parse(thread.readAt) : Number.NEGATIVE_INFINITY;
  return thread.messages.some(
    (message) => message.author.kind === "agent" && Date.parse(message.createdAt) > readAt,
  );
}

/**
 * The chat "Ask the agent" sends a comment to: the page's most recently used chat, else the
 * work's, as the canvas picks it. Null when no chat has worked on the canvas.
 */
export function designAskChat(work: Pick<CanvasWork, "chats">, pageId: string): ThreadId | null {
  const newest = (chats: CanvasWork["chats"]) =>
    chats.reduce<CanvasWork["chats"][number] | null>(
      (best, chat) => (best === null || chat.usedAt > best.usedAt ? chat : best),
      null,
    );
  return (
    newest(work.chats.filter((chat) => chat.pageId === pageId))?.threadId ??
    newest(work.chats)?.threadId ??
    null
  );
}

export interface DesignCommentEntry {
  readonly page: CanvasPage;
  readonly frame: DesignFrame | null;
  readonly thread: CanvasCommentThread;
}

/** A work's comment threads, newest activity first, optionally on one frame. */
export function designCommentEntries(
  work: Pick<CanvasWork, "pages">,
  frameId?: string,
): DesignCommentEntry[] {
  const entries = work.pages.flatMap((page) =>
    page.comments
      .filter((thread) => frameId === undefined || thread.frameId === frameId)
      .map((thread) => ({
        page,
        frame: page.frames.find((frame) => frame.id === thread.frameId) ?? null,
        thread,
      })),
  );
  return entries.sort((a, b) => (a.thread.updatedAt < b.thread.updatedAt ? 1 : -1));
}

/** Open threads and how many of them have unread replies. */
export function designCommentCounts(threads: ReadonlyArray<CanvasCommentThread>) {
  const open = threads.filter((thread) => thread.status === "open");
  return { open: open.length, unread: open.filter(isDesignCommentUnread).length };
}

/** A thread's pin in frame pixels; a layer-anchored pin is resolved in the WebView. */
export interface DesignPin {
  readonly id: string;
  readonly layerId: string | null;
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly unread: boolean;
}

/** Open threads on a frame as pins, numbered oldest first so a new comment renumbers none. */
export function designFramePins(page: Pick<CanvasPage, "comments">, frameId: string): DesignPin[] {
  return page.comments
    .filter((thread) => thread.frameId === frameId && thread.status === "open")
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
    .map((thread, index) => ({
      id: thread.id,
      layerId: thread.layerId,
      x: thread.x,
      y: thread.y,
      label: String(index + 1),
      unread: isDesignCommentUnread(thread),
    }));
}
