import type {
  MatterTimelineNeedsKind,
  MatterTimelineSectionKind,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../../i18n/messages";
import type { MatterTimelineRowInfo } from "./matterTimelineList";

/** This list files by activity only, so the other groupings' sections never reach it. */
const SECTION_LABEL: Partial<Record<MatterTimelineSectionKind, string | Msg>> = {
  needs: msg({ context: "thread list section, threads waiting on the user" })`Needs you`,
  pinned: msg({ context: "thread list section" })`Pinned`,
  working: msg({
    context: "thread list section, threads whose agents are working or waiting on background work",
  })`Active`,
  today: msg({ context: "thread list section" })`Today`,
  yesterday: msg({ context: "thread list section" })`Yesterday`,
  week: msg({ context: "thread list section" })`Previous 7 days`,
  days30: msg({ context: "thread list section" })`Previous 30 days`,
  snoozed: msg({ context: "thread list section" })`Snoozed`,
  settled: msg({ context: "thread list section, threads put away" })`Settled`,
};

export function matterTimelineSectionLabel(
  section: {
    readonly kind: MatterTimelineSectionKind;
    readonly monthStartMs: number | null;
    readonly showYear: boolean;
  },
  locale: string,
  resolve: MessageResolver,
): string {
  if (section.kind !== "month" || section.monthStartMs === null) {
    return resolve(SECTION_LABEL[section.kind === "month" ? "days30" : section.kind] ?? "");
  }
  return new Intl.DateTimeFormat(
    locale,
    section.showYear ? { month: "long", year: "numeric" } : { month: "long" },
  ).format(new Date(section.monthStartMs));
}

const NEEDS_LABEL: Record<MatterTimelineNeedsKind, string | Msg> = {
  approval: msg({ context: "a thread is waiting for the user to approve an action" })`Approval`,
  input: msg({ context: "a thread is waiting for the user to answer a question" })`Question`,
  limited: msg({ context: "a thread stopped at its provider's usage limit" })`Usage limit`,
  subagent: msg({ context: "one of a thread's subagents is waiting for the user" })`Subagent`,
  request: msg({ context: "a guest of a thread is waiting for its owner" })`Guest`,
  decision: msg({ context: "an Orchestrate thread's lead waits on the user's decision" })`Decision`,
};

const STATE_LABEL = {
  failed: msg({ context: "thread status" })`Failed`,
  running: msg({ context: "a thread's agent is running now" })`Working`,
  background: msg({
    context: "a thread's agent resumes by itself once its background work ends",
  })`Waiting`,
  quiet: msg({ context: "thread status, the agent has sent nothing" })`No activity`,
} as const;

/**
 * The state named at a row's right edge; idle rows name none. A working run whose agent has gone
 * quiet says No activity, as desktop's Timeline does.
 */
export function matterTimelineStateLabel(
  info: Pick<MatterTimelineRowInfo, "tone" | "needsKind">,
  resolve: MessageResolver,
  quietFor: string | null = null,
): string | null {
  switch (info.tone) {
    case "needs":
      return resolve(NEEDS_LABEL[info.needsKind ?? "request"]);
    case "running":
      return resolve(STATE_LABEL[quietFor === null ? "running" : "quiet"]);
    case "failed":
    case "background":
      return resolve(STATE_LABEL[info.tone]);
    case "idle":
      return null;
  }
}

/** What a screen reader hears for a row: everything its two lines show. */
export function matterTimelineRowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly info: MatterTimelineRowInfo;
    readonly timeText: string;
    readonly providerName: string | null;
    readonly pinned: boolean;
    readonly hasQueuedMessages: boolean;
    /** How long a working run has been quiet, which then stands for its elapsed time. */
    readonly quietFor?: string | null;
  },
  resolve: MessageResolver,
): string {
  const { info } = input;
  const quietFor = input.quietFor ?? null;
  const state = matterTimelineStateLabel(info, resolve, quietFor);
  return [
    input.title,
    info.tone === "needs" && state !== null ? resolve(msg`Needs you: ${{ reason: state }}`) : state,
    info.tone === "idle" && info.unread ? resolve(msg({ context: "thread status" })`Unread`) : null,
    (quietFor ?? input.timeText) || null,
    input.pinned ? resolve(msg({ context: "thread is pinned" })`Pinned`) : null,
    info.projectName,
    input.providerName,
    info.branchLabel === null ? null : resolve(msg`Branch ${{ branch: info.branchLabel }}`),
    info.pullRequestNumber === null
      ? null
      : resolve(msg`Pull request #${{ number: info.pullRequestNumber }}`),
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
  ]
    .filter((part) => part !== null && part !== "")
    .join(", ");
}
