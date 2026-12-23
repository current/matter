import { describe, expect, it } from "vite-plus/test";

import { plainErrorText } from "./plainError.ts";

const answered = (status: number, code: string, detail?: string) => ({
  _tag: "MatterApiError",
  status,
  code,
  detail,
  message: detail ? `${code}: ${detail}` : code,
});

describe("plainErrorText", () => {
  it.each([
    [answered(409, "conflict", "The bot was renamed."), "The bot was renamed."],
    // The computer answered, so its words stand even when they mention a timeout or a network.
    [
      answered(502, "upstream", "Slack timed out. The message was not posted."),
      "Slack timed out. The message was not posted.",
    ],
    [answered(404, "http_404"), "Update Matter on that computer to use this."],
    [answered(404, "not_found"), "This is no longer there. Reload to see what changed."],
    [answered(500, "http_500"), "Something went wrong on that computer. Try again."],
    [
      answered(500, "store_failed", "ENOSPC: no space left on device, write"),
      "The computer is out of disk space. Free some up, then try again.",
    ],
    [
      answered(500, "http_500", "TypeError: x is not a function\n    at run (/srv/a.js:1:2)"),
      "Something went wrong on that computer. Try again.",
    ],
    [
      Object.assign(new Error("The request timed out."), { name: "TimeoutError" }),
      "No answer yet. It may still be working, so check before you try again.",
    ],
    [
      new TypeError("Failed to fetch"),
      "Could not reach the computer. It may be asleep or offline.",
    ],
    [new SyntaxError("Unexpected token < in JSON"), "Something went wrong. Try again."],
    [new Error("Pick a project first."), "Pick a project first."],
    [new Error("EACCES: permission denied, open 'x'"), "Something went wrong. Try again."],
    [{ odd: true }, "Something went wrong. Try again."],
  ])("words %j", (error, words) => {
    expect(plainErrorText(error)).toBe(words);
  });
});
