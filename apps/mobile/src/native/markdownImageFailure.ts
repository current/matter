import * as Schema from "effect/Schema";

/**
 * Why a picture in a message can't be drawn, thrown by a source resolver that knows: `gone` when its
 * machine has no such picture any more, `away` when the machine can't be reached. A resolver that
 * is still connecting throws any other error, and the picture keeps its place.
 */
export class MarkdownImageFailure extends Schema.TaggedError<MarkdownImageFailure>()(
  "MarkdownImageFailure",
  { reason: Schema.Literals(["gone", "away"]) },
) {
  override get message(): string {
    return `Markdown image is unavailable: ${this.reason}`;
  }
}

export type MarkdownImageFailureReason = MarkdownImageFailure["reason"];

export const isMarkdownImageFailure = Schema.is(MarkdownImageFailure);
