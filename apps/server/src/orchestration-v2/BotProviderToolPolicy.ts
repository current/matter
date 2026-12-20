import type { MatterBot } from "@t3tools/contracts";
import { botStateTools, type BotToolPolicy } from "@t3tools/provider-core/server/botPolicy";
import { T3_MCP_TOOL_NAMES } from "@t3tools/shared/t3McpToolPresentation";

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

export function restrictedBotTools(restriction: "created" | "daily") {
  return restriction === "created" ? ["matter_bot_ask", "matter_bot_update"] : ["matter_bot_ask"];
}

export function discussionTools({ grants }: Pick<Profile, "grants">) {
  return [
    "tool_search",
    "tool_call",
    "matter_bot_artifact_create",
    "matter_bot_gmail_accounts",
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
  mode: "discussion" | "created" | "daily" | "normal",
  connectors: readonly string[] = [],
): BotToolPolicy {
  if (!bot) return { nativeCodingTools: false, matterTools: [] };
  if (mode === "daily" || mode === "created")
    return { nativeCodingTools: false, matterTools: restrictedBotTools(mode) };
  if (mode === "discussion") return { nativeCodingTools: false, matterTools: discussionTools(bot) };
  return {
    nativeCodingTools: bot.projectId !== null,
    matterTools: [
      ...new Set([
        ...discussionTools(bot),
        ...botStateTools,
        ...connectors,
        "matter_bot_list",
        "matter_bot_attach_file",
        "matter_bot_routine_create",
        "matter_bot_card_read",
        "matter_bot_card_update",
        "request_secret",
        "schedule_task",
        "list_scheduled_tasks",
        "update_scheduled_task",
        "delete_scheduled_task",
        "run_scheduled_task_now",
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
