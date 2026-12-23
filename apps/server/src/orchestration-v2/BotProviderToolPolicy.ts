import {
  isMatterBotFamilyThread,
  OrchestratorMcpFailure,
  type MatterBot,
  type MatterBotChannelOrigin,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { botStateTools, type BotToolPolicy } from "@t3tools/provider-core/server/botPolicy";
import { T3_MCP_TOOL_NAMES } from "@t3tools/shared/t3McpToolPresentation";

import { MATTER_BOT_MAC_APP_TOOLS } from "../mcp/toolkits/matterBotMacApps/names.ts";

export const BOT_BLOCKED_SCHEDULE_TOOLS: ReadonlySet<string> = new Set([
  "schedule_task",
  "update_scheduled_task",
  "delete_scheduled_task",
  "run_scheduled_task_now",
]);

export function isBotRootedThread(
  thread:
    | {
        readonly id: string;
        readonly lineage?: { readonly rootThreadId: string } | undefined;
      }
    | undefined,
): boolean {
  if (!thread) return false;
  return isMatterBotFamilyThread({
    id: thread.id,
    lineage: { rootThreadId: thread.lineage?.rootThreadId ?? thread.id },
  });
}

export function refuseBotScheduledTask(
  thread:
    | {
        readonly id: string;
        readonly lineage?: { readonly rootThreadId: string } | undefined;
      }
    | undefined,
) {
  return isBotRootedThread(thread)
    ? Effect.fail(
        new OrchestratorMcpFailure({
          code: "capability_denied",
          message:
            "Matter Bots must propose routines with matter_bot_routine_create so the user can confirm them on a card.",
        }),
      )
    : Effect.void;
}

type Profile = Pick<MatterBot, "grants" | "projectId">;

const browserTools = [...T3_MCP_TOOL_NAMES].filter((name) => name.startsWith("preview_"));
const projectTools = [...T3_MCP_TOOL_NAMES].filter((name) =>
  /^(?:t3_worktree_|pull_request_|ci_|device_)|_(?:pull_requests?|pull_request_guides?|issues?|issue_state)$/.test(
    name,
  ),
);
const delegationTools = [...T3_MCP_TOOL_NAMES].filter(
  (name) =>
    name.startsWith("t3_thread_") ||
    [
      "orchestrator_capabilities",
      "delegate_task",
      "task_status",
      "task_cancel",
      "create_threads",
    ].includes(name),
);

export function outsideChannel(origin: MatterBotChannelOrigin | undefined) {
  return origin && (!origin.owner || origin.group) ? origin : undefined;
}

export function channelReplyTool(origin: MatterBotChannelOrigin) {
  return `matter_bot_${origin.kind}_${origin.kind === "email" || origin.kind === "imessage" ? "send" : "post"}`;
}

export function channelAllowsCall(origin: MatterBotChannelOrigin, name: string, args: unknown) {
  if (name === "matter_bot_remember") return true;
  if (name !== channelReplyTool(origin) || !args || typeof args !== "object") return false;
  switch (origin.kind) {
    case "slack":
      return (
        "channel" in args &&
        args.channel === origin.conversationId &&
        ("threadTs" in args ? args.threadTs : null) === origin.threadId
      );
    case "email":
      return (
        "replyToMessageId" in args &&
        args.replyToMessageId === origin.replyTo &&
        !["draftId", "to", "cc", "bcc", "attachments"].some((key) => key in args)
      );
    case "imessage":
      return "replyTo" in args && args.replyTo === origin.replyTo && !("handle" in args);
    default:
      return "conversation" in args && args.conversation === origin.conversationId;
  }
}

export function restrictedBotTools(_restriction: "daily") {
  return ["matter_bot_ask"];
}

export function discussionTools({ grants }: Pick<Profile, "grants">) {
  return [
    "tool_search",
    "tool_call",
    "matter_bot_artifact_create",
    "matter_bot_gmail_accounts",
    "matter_bot_gmail_draft_email",
    "matter_bot_gmail_search",
    "matter_bot_gmail_read",
    "matter_bot_gmail_send",
    "matter_bot_gmail_draft",
    "matter_bot_calendar_list",
    "matter_bot_calendar_find_free",
    "matter_bot_calendar_propose",
    "matter_bot_imessage_send",
    ...(grants.browser ? browserTools : []),
    ...(grants.browser && grants.desktopApps ? ["matter_bot_desktop"] : []),
    ...(grants.messageBots
      ? ["matter_room_list", "matter_room_read", "matter_room_post", "matter_room_reply_file"]
      : []),
    ...(grants.email
      ? [
          "matter_bot_email_list",
          "matter_bot_email_read",
          "matter_bot_email_send",
          "matter_bot_email_draft",
        ]
      : []),
    ...(grants.slack ? ["matter_bot_slack_post"] : []),
    ...(grants.telegram ? ["matter_bot_telegram_post"] : []),
    ...(grants.discord ? ["matter_bot_discord_post"] : []),
    ...(grants.phoneCalls
      ? ["phone_call_place", "phone_call_status", "phone_call_instruct", "phone_call_hangup"]
      : []),
  ];
}

export function resolveBotProviderToolPolicy(
  bot: Profile | null,
  mode: "discussion" | "created" | "daily" | "normal" | MatterBotChannelOrigin,
  connectors: readonly string[] = [],
  platform?: NodeJS.Platform,
): BotToolPolicy {
  if (!bot) return { nativeCodingTools: false, matterTools: [] };
  if (typeof mode === "object") {
    const reply = channelReplyTool(mode);
    return {
      nativeCodingTools: false,
      matterTools: [
        "matter_bot_remember",
        ...discussionTools(bot).filter((name) => name === reply),
      ],
    };
  }
  if (mode === "daily") return { nativeCodingTools: false, matterTools: restrictedBotTools(mode) };
  if (mode === "discussion") return { nativeCodingTools: false, matterTools: discussionTools(bot) };
  return {
    nativeCodingTools: bot.projectId !== null,
    nativeWebSearch: true,
    matterTools: [
      ...new Set([
        ...discussionTools(bot),
        ...botStateTools,
        "matter_bot_search_history",
        "matter_bot_read_history",
        "matter_bot_update_self",
        "matter_bot_render_plot",
        ...(platform === "darwin" ? MATTER_BOT_MAC_APP_TOOLS : []),
        ...connectors,
        "matter_bot_web_search",
        "matter_bot_web_fetch",
        "matter_bot_message_user",
        "matter_bot_list",
        "matter_bot_attach_file",
        "matter_bot_routine_create",
        "matter_bot_card_read",
        "matter_bot_card_update",
        "matter_bot_secret_request",
        "request_secret",
        "list_scheduled_tasks",
        ...(bot.grants.messageBots
          ? [
              "matter_bot_message",
              ...(bot.grants.delegate ? ["matter_bot_assign", "matter_bot_assignment_status"] : []),
            ]
          : []),
        ...(bot.grants.createBots ? ["matter_bot_create"] : []),
        ...(bot.grants.delegate ? delegationTools : []),
        ...(bot.projectId !== null ? projectTools : []),
      ]),
    ],
  };
}
