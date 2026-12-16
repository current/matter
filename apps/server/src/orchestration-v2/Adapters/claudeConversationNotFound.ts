import * as Schema from "effect/Schema";

export const CLAUDE_CONVERSATION_NOT_FOUND_MESSAGE =
  "Claude Code could not find this conversation to resume.";

export class ClaudeConversationNotFoundError extends Schema.TaggedError<ClaudeConversationNotFoundError>()(
  "ClaudeConversationNotFoundError",
  {
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `${CLAUDE_CONVERSATION_NOT_FOUND_MESSAGE} Send the message again to continue in a new Claude session with this thread's history.`;
  }
}
