import type { MatterThreadRecapContent, MatterThreadRecapErrorCode } from "@t3tools/contracts";

/** What the recap dialog says when a recap can't be shown; `unsupported` is a server without the route. */
export type MatterRecapProblem = MatterThreadRecapErrorCode | "unsupported" | "offline";

/** Maps a failed request to what the dialog tells the user. */
export function matterRecapProblem(error: {
  readonly status?: number;
  readonly code?: string;
}): MatterRecapProblem {
  switch (error.code) {
    case "not_found":
    case "nothing_to_recap":
    case "no_account":
    case "failed":
      return error.code;
  }
  if (error.status === 404 || error.status === 405) return "unsupported";
  return error.status === undefined ? "offline" : "failed";
}

export interface MatterRecapLabels {
  readonly goal: string;
  readonly done: string;
  readonly state: string;
  readonly next: string;
}

/** The recap as Markdown, for pasting into a hand-off or a new thread. */
export function matterRecapMarkdown(
  title: string | null,
  recap: MatterThreadRecapContent,
  labels: MatterRecapLabels,
): string {
  const lines: string[] = [];
  if (title !== null && title.trim().length > 0) lines.push(`## ${title.trim()}`, "");
  lines.push(`**${labels.goal}:** ${recap.goal}`);
  if (recap.done.length > 0) {
    lines.push("", `**${labels.done}:**`, ...recap.done.map((point) => `- ${point}`));
  }
  lines.push("", `**${labels.state}:** ${recap.state}`);
  if (recap.next !== null) lines.push("", `**${labels.next}:** ${recap.next}`);
  return lines.join("\n");
}
