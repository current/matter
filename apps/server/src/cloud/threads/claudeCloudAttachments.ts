import * as Effect from "effect/Effect";

import type { CloudPrompt } from "./claudeCloudEvents.ts";

/** Local files the message text names, as `providerMessageTextWithAttachmentPaths` writes them. */
const ATTACHED =
  /^\[Attached (\w+) "(.*)" is saved at: (.+?)(?: \(text extracted to: (.+)\))?\]$/gm;

/** What a message's files may add as text. Every character stays in the session's context. */
export const MAX_ATTACHED_TEXT_BYTES = 256 * 1024;

const size = (text: string) => Buffer.byteLength(text, "utf8");

const blockOf = (name: string, text: string) =>
  `<attached_file name="${name.replaceAll('"', "'")}">\n${text}\n</attached_file>`;

export interface CarriedPrompt {
  /** The user's words, with the files' names in place of their paths on this computer. */
  readonly text: string;
  /** The text files, ready to go in a message. */
  readonly files: string;
  /** Names of the files that can't go. */
  readonly left: ReadonlyArray<string>;
}

/**
 * A cloud session can't open a path on this computer, so text files go into the message itself.
 * Images and PDFs go as blocks of the message already.
 */
export const carryAttachments = Effect.fnUntraced(function* (
  prompt: CloudPrompt,
  read: (path: string) => Effect.Effect<string | null>,
) {
  const blocks = {
    image: prompt.attachments.filter((block) => block.type === "image").length,
    document: prompt.attachments.filter((block) => block.type === "document").length,
  };
  const files: Array<string> = [];
  const left: Array<string> = [];
  let room = MAX_ATTACHED_TEXT_BYTES;
  let text = prompt.text;
  for (const [line, type, name, path, extracted] of prompt.text.matchAll(ATTACHED)) {
    const kind =
      type === "image" ? "image" : path!.toLowerCase().endsWith(".pdf") ? "document" : null;
    let state = "is in this message";
    if (kind !== null && blocks[kind] > 0) {
      blocks[kind] -= 1;
    } else {
      const content = kind === null ? yield* read(extracted ?? path!) : null;
      if (content === null || size(content) > room) {
        left.push(name!);
        state = "could not be sent to this machine";
      } else {
        room -= size(content);
        files.push(blockOf(name!, content));
      }
    }
    text = text.replace(line, () => `[Attached ${type} "${name}" ${state}.]`);
  }
  return { text, files: files.join("\n\n"), left } satisfies CarriedPrompt;
});

/** Tells the user which files stayed here, or null. */
export const leftOutFilesNote = (left: ReadonlyArray<string>): string | null =>
  left.length === 0
    ? null
    : `Claude Cloud didn't get ${left.join(", ")}. It takes images, PDFs up to 100 pages, and up to ${MAX_ATTACHED_TEXT_BYTES / 1024} KB of text files with a message.`;
