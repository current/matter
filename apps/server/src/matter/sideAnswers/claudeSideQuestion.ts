const NOTHING_TO_SAY = "NOTHING_TO_SAY";

// The side model sees the conversation but cannot act; the steer or the queued turn carries any request.
export function claudeSideQuestionPrompt(text: string, delivery: "steer" | "queued"): string {
  return [
    delivery === "steer"
      ? "The user sent the message below while your current task is still running. The main run will receive the same message as a steer."
      : "The user sent the message below while your current task is still running. The same message is queued for the main run after the current task.",
    "Reply now, in at most three short sentences, from what you can already see. Do not restate the message or the request back to the user. If the conversation already answers or settles it, say so in one line instead of answering it again.",
    "Say only what the conversation so far already establishes. You cannot see what the main run will decide, so never predict or promise what it will do, how, or when. If the message asks for something to be done or changed, do not say you will do it, are doing it or have done it, and do none of it here.",
    `Post only what helps the user now. If the conversation holds no answer to the message, or the message only asks for work, reply with exactly ${NOTHING_TO_SAY} and nothing else: do not say what you have not seen, and do not report progress nobody asked about.`,
    "Do not mention the main run, and do not say that more is coming.",
    "",
    "<message>",
    text,
    "</message>",
  ].join("\n");
}

/** Claude Code's own words where the side model tried to work or failed; its reply is no answer. */
const NO_ANSWER = /\((?:Side questions can(?:.?t|not)|API error:) /;

/** What the user is shown of the side model's reply; null posts nothing. */
export function claudeSideReply(response: string): string | null {
  const text = response.trim();
  return text === "" || text.includes(NOTHING_TO_SAY) || NO_ANSWER.test(text) ? null : text;
}
