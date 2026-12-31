import type {
  MatterThreadRecap,
  MatterThreadRecapContent,
  MatterThreadRecapErrorCode,
  MatterThreadRecapResponse,
} from "@t3tools/contracts/matterThreadRecap";

/**
 * Matter thread recap rules shared by web's dialog and mobile's sheet. Opening the recap is the
 * only trigger: the cached recap shows when it covers the thread's latest item, else one is made.
 */

/** What the recap says when it can't be shown; `unsupported` is a server without the route. */
export type MatterRecapProblem = MatterThreadRecapErrorCode | "unsupported" | "offline";

/** Maps a failed request to what the recap tells the user. */
export function matterRecapProblem(error: {
  readonly status?: number;
  readonly code?: string | null;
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

/** Problems that are a state of the thread or server, not a failure worth retrying. */
export function matterRecapProblemIsFinal(problem: MatterRecapProblem): boolean {
  return problem === "nothing_to_recap" || problem === "not_found" || problem === "unsupported";
}

export type MatterRecapView =
  | { readonly phase: "loading"; readonly stale: MatterThreadRecap | null }
  | { readonly phase: "ready"; readonly recap: MatterThreadRecap }
  | {
      readonly phase: "error";
      readonly problem: MatterRecapProblem;
      readonly stale: MatterThreadRecap | null;
    };

/** Shows the cached recap if it is current, else asks the server to make one. */
export async function loadMatterThreadRecap(input: {
  readonly read: () => Promise<MatterThreadRecapResponse>;
  readonly make: () => Promise<MatterThreadRecapResponse>;
  readonly toProblem: (error: unknown) => MatterRecapProblem;
  readonly signal: AbortSignal;
  readonly onView: (view: MatterRecapView) => void;
}): Promise<void> {
  let stale: MatterThreadRecap | null = null;
  try {
    const cached = await input.read();
    if (input.signal.aborted) return;
    if (cached.recap !== null && cached.current) {
      input.onView({ phase: "ready", recap: cached.recap });
      return;
    }
    stale = cached.recap;
    input.onView({ phase: "loading", stale });
    const made = await input.make();
    if (input.signal.aborted) return;
    input.onView(
      made.recap === null
        ? { phase: "error", problem: "failed", stale }
        : { phase: "ready", recap: made.recap },
    );
  } catch (error) {
    if (input.signal.aborted) return;
    input.onView({ phase: "error", problem: input.toProblem(error), stale });
  }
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
