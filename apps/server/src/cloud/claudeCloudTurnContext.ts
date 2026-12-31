import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  ClaudeCloudAddonSettings,
  ClaudeCloudOffloadAdvice,
} from "@t3tools/contracts/matterClaudeCloud";
import * as Effect from "effect/Effect";

/**
 * The hidden line a turn gets while heavy work should leave this machine. Agents defer MCP tools
 * and rarely ask `claude_cloud_status` on their own, and the `<claude_cloud>` note is read once per
 * session, so the live advice rides on the turn itself. Empty unless the advice is prefer_cloud.
 */
export const claudeCloudTurnAdviceLine = (
  advice: ClaudeCloudOffloadAdvice,
  settings: Pick<ClaudeCloudAddonSettings, "offloadPolicy">,
): string => {
  if (settings.offloadPolicy === "off" || advice.level !== "prefer_cloud") return "";
  const consent =
    settings.offloadPolicy === "ask"
      ? " The user wants to be asked first: ask, and pass `userApproved: true` once they agree."
      : "";
  return [
    "<claude_cloud_advice>",
    `Claude Cloud advice right now: prefer_cloud (${advice.reasons.join("; ")}). In this turn, send long builds, full test suites, Docker builds or runs, and broad refactors or upgrades to Claude Cloud with \`claude_cloud_launch\` instead of running them here. When the task itself needs them (an upgrade across packages, reproducing a production bug, checking a broad change), launch the whole task there before starting it. It starts from the pushed branch (commit first; \`pushFirst\` pushes) and reports back to this chat.${consent} Keep quick checks, single test files and work that needs this machine here: simulators, macOS or iOS builds, local databases or services, local secrets, or a dev server the user is watching.`,
    "</claude_cloud_advice>",
  ].join("\n");
};

export interface ClaudeCloudTurnTarget {
  readonly projectId: ProjectId;
  /** The thread's checkout; null for the project root. */
  readonly cwd: string | null;
}

type TurnContextReader = (target: ClaudeCloudTurnTarget) => Effect.Effect<string>;

let reader: TurnContextReader | null = null;

/** ClaudeCloudService registers its reader while it runs, so turn starts need no dependency. */
export function registerClaudeCloudTurnContext(next: TurnContextReader | null): void {
  reader = next;
}

/** The turn's `<claude_cloud_advice>` line, or "" when none applies or it can't be read in time. */
export const claudeCloudTurnContext = (target: ClaudeCloudTurnTarget, skip: boolean) =>
  Effect.suspend(() =>
    skip || reader === null
      ? Effect.succeed("")
      : reader(target).pipe(
          Effect.timeout("3 seconds"),
          Effect.orElseSucceed(() => ""),
        ),
  );
