import * as Effect from "effect/Effect";

import type { ClaudeCloudUploadedFile } from "../ClaudeCloudSessionsApi.ts";
import type { CloudPrompt } from "./claudeCloudEvents.ts";

/** Local files the message text names, as `providerMessageTextWithAttachmentPaths` writes them. */
const ATTACHED =
  /^\[Attached (\w+) "(.*)" is saved at: (.+?)(?: \(text extracted to: (.+)\))?\]$/gm;

/** What a message's files may add as text. Every character stays in the session's context. */
export const MAX_ATTACHED_TEXT_BYTES = 256 * 1024;
export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
/** Files the session takes with one message. */
const MAX_UPLOADS = 16;

const size = (text: string) => Buffer.byteLength(text, "utf8");

const blockOf = (name: string, text: string) =>
  `<attached_file name="${name.replaceAll('"', "'")}">\n${text}\n</attached_file>`;

export interface CarriedPrompt {
  /** The user's words, with the files' names in place of their paths on this computer. */
  readonly text: string;
  /** Files the session downloads to its own disk. */
  readonly uploads: ReadonlyArray<ClaudeCloudUploadedFile>;
  /** Text files that couldn't be uploaded, ready to go in a message. */
  readonly files: string;
  /** Names of the files that can't go. */
  readonly left: ReadonlyArray<string>;
}

/**
 * A cloud session can't open a path on this computer, so its files are uploaded for it. Should
 * that fail, a text file goes into the message itself. Images and PDFs are blocks already.
 */
export const carryAttachments = Effect.fnUntraced(function* <E>(
  prompt: CloudPrompt,
  from: {
    readonly upload: (
      path: string,
      name: string,
    ) => Effect.Effect<ClaudeCloudUploadedFile | null, E>;
    readonly read: (path: string) => Effect.Effect<string | null>;
  },
): Effect.fn.Return<CarriedPrompt, E> {
  const blocks = {
    image: prompt.attachments.filter((block) => block.type === "image").length,
    document: prompt.attachments.filter((block) => block.type === "document").length,
  };
  const uploads: Array<ClaudeCloudUploadedFile> = [];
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
      const uploaded = uploads.length < MAX_UPLOADS ? yield* from.upload(path!, name!) : null;
      const content = uploaded === null ? yield* from.read(extracted ?? path!) : null;
      if (uploaded !== null) {
        uploads.push(uploaded);
        state = "is among the files sent with this message";
      } else if (content === null || size(content) > room) {
        left.push(name!);
        state = "could not be sent to this machine";
      } else {
        room -= size(content);
        files.push(blockOf(name!, content));
      }
    }
    text = text.replace(line, () => `[Attached ${type} "${name}" ${state}.]`);
  }
  return { text, uploads, files: files.join("\n\n"), left };
});

/** Tells the user which files stayed here, or null. */
export const leftOutFilesNote = (left: ReadonlyArray<string>): string | null =>
  left.length === 0
    ? null
    : `Claude Cloud didn't get ${left.join(", ")}. It takes ${MAX_UPLOADS} files per message, up to ${MAX_UPLOAD_BYTES / 1024 / 1024} MB each. If yours fits, attach it again.`;

/**
 * The message that brings a prompt's files. It asks for nothing, so the prompt itself can go
 * through the CLI, which is what the session takes as the user's own words.
 */
export const filesEvent = (input: {
  readonly uuid: string;
  readonly blocks: ReadonlyArray<Record<string, unknown>>;
  readonly uploads: ReadonlyArray<ClaudeCloudUploadedFile>;
}): Record<string, unknown> | null =>
  input.blocks.length + input.uploads.length === 0
    ? null
    : {
        type: "user",
        uuid: input.uuid,
        session_id: "",
        parent_tool_use_id: null,
        shouldQuery: false,
        message: {
          role: "user",
          content: [
            ...input.blocks,
            { type: "text", text: "<matter_note>The files of my next message.</matter_note>" },
          ],
        },
        ...(input.uploads.length === 0 ? {} : { file_attachments: input.uploads }),
      };
