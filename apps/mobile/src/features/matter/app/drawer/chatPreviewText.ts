import { failureReason } from "@t3tools/client-runtime/matter/failure-reason";
import { msg, part, plural } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import { matterStateWord } from "../ui/stateWords";
import type { ChatPreview } from "./chatPreview";

/** Localized live subagent count phrase ("1 subagent" / "2 subagents"). */
export function subagentCountText(count: number, resolve: MessageResolver): string {
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} subagent`,
        other: part`${{ count }} subagents`,
      },
    )}`,
  );
}

/** The same count beside a row's live step, where the word has little room ("3 agents"). */
export function agentCountText(count: number, resolve: MessageResolver): string {
  return resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} agent`,
        other: part`${{ count }} agents`,
      },
    )}`,
  );
}

/** The state's word, as the Mac Timeline names it; null at rest. */
export function chatStateWord(preview: ChatPreview, resolve: MessageResolver): string | null {
  switch (preview.kind) {
    case "needs": {
      const { count } = preview;
      return preview.needs === "decision"
        ? resolve(
            msg`${plural(
              { count },
              {
                one: part`${{ count }} decision`,
                other: part`${{ count }} decisions`,
              },
            )}`,
          )
        : matterStateWord("needs", resolve, preview.needs);
    }
    case "failed":
      return matterStateWord("failed", resolve);
    case "working":
      return matterStateWord("running", resolve);
    case "preparing":
      return preview.worktree
        ? resolve(msg({ context: "AI status" })`Setting up worktree`)
        : resolve(msg`Setting up`);
    case "quiet":
      return matterStateWord("quiet", resolve);
    case "waiting":
      return matterStateWord("background", resolve);
    case "away":
      return resolve(msg`Disconnected`);
    case "plan":
    case "reply":
    case "none":
      return null;
  }
}

/** The words beside the state: the reply, why it failed or was blocked, or a plan to read; else null. */
export function chatPreviewDetail(preview: ChatPreview, resolve: MessageResolver): string | null {
  switch (preview.kind) {
    case "reply":
      return preview.text;
    case "failed":
      return preview.failure === null ? null : failureReason(preview.failure, resolve);
    case "needs":
      return preview.needs === "blocked" ? resolve(msg`Wasn’t allowed to do something`) : null;
    case "plan":
      return resolve(msg`Plan ready for review`);
    default:
      return null;
  }
}

/** Line two as one phrase, for the widgets and VoiceOver; null when it names only the project. */
export function chatPreviewText(preview: ChatPreview, resolve: MessageResolver): string | null {
  return (
    [chatStateWord(preview, resolve), chatPreviewDetail(preview, resolve)]
      .filter(Boolean)
      .join(" · ") || null
  );
}
