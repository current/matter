import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasCommentChangeInput,
  CanvasCommentThread,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";

/** Older messages beyond this are left out of the ask, newest kept. */
const MAX_TRANSCRIPT_CHARS = 12_000;

export interface CanvasCommentAsk {
  readonly chat: ThreadId;
  /** Stable per ask, so a retried request replays the same send. */
  readonly key: string;
  readonly text: string;
}

const quote = (text: string) =>
  text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");

/** The thread as the agent reads it: who said what, newest last, older messages cut first. */
function transcript(thread: CanvasCommentThread) {
  const lines = thread.messages.map(
    (message) => `${message.author.kind === "user" ? "User" : "Agent"}:\n${quote(message.text)}`,
  );
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.toReversed()) {
    if (kept.length > 0 && size + line.length > MAX_TRANSCRIPT_CHARS) break;
    kept.unshift(line);
    size += line.length;
  }
  const cut = lines.length - kept.length;
  return [...(cut > 0 ? [`(${cut} earlier messages left out)`] : []), ...kept].join("\n\n");
}

/**
 * The chat message a user's "Ask the agent" sends: the comment thread, where it is pinned and the
 * IDs the design tools take, so the agent can make the change and answer in the thread.
 */
export function canvasCommentAsk(
  work: CanvasWork,
  input: CanvasCommentChangeInput,
): CanvasCommentAsk | null {
  const { operation } = input;
  const chat = "askChat" in operation ? operation.askChat : undefined;
  if (chat === undefined) return null;
  const page = work.pages.find((item) => item.id === input.pageId);
  const thread = page?.comments.find((item) => item.id === operation.threadId);
  if (!page || !thread) return null;
  const frame = page.frames.find((item) => item.id === thread.frameId);
  const layer = thread.layerId
    ? frame?.layers.nodes.find((node) => node.id === thread.layerId)
    : undefined;
  const layerName =
    layer?.type === "element" ? (layer.attributes["data-name"]?.trim() ?? layer.tag) : undefined;
  const frameTitle = frame?.title ?? "a frame";
  const target = layerName ? `"${layerName}" in "${frameTitle}"` : `"${frameTitle}"`;
  const ids = [
    `workId=${work.id}`,
    `pageId=${page.id}`,
    `frameId=${thread.frameId}`,
    ...(thread.layerId ? [`layerId=${thread.layerId}`] : []),
    `commentThreadId=${thread.id}`,
  ].join(", ");
  const text = [
    `Design comment on ${target} (Matter Design work "${work.title}", page "${page.title}"):`,
    transcript(thread),
    `Make the change on the canvas with the design_* tools, then answer in the comment thread with design_reply_comment (threadId is the commentThreadId; resolve it once it is done). ${ids}`,
  ].join("\n\n");
  const last = "messageId" in operation ? operation.messageId : thread.askedAt;
  return { chat, key: `${work.id}:${thread.id}:${last ?? "ask"}`, text };
}
