import type { AddonId, AddonListResponse } from "@t3tools/contracts/matterAddons";
import {
  MATTER_BOT_PER_TOOL_DRIVERS,
  type MatterBotConnectionsState,
} from "@t3tools/contracts/matterBotConnections";
import type { MatterBotGmailAccess } from "@t3tools/contracts/matterBotGmail";
import type { MatterBotGrants } from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2RunStatus } from "@t3tools/contracts/orchestrationV2";
import { mSource, msg, type M, type Msg } from "gt-i18n";

const matterBotGrants: ReadonlyArray<{
  key: keyof MatterBotGrants;
  title: string | Msg;
  description: string | Msg;
  /** Required before the user can turn this on. Revoking access always remains available. */
  addon?: AddonId;
}> = [
  {
    key: "delegate",
    title: msg({ context: "bot permission" })`Delegate work`,
    description: msg`Start subagents and delegated tasks on other accounts.`,
  },
  {
    key: "messageBots",
    title: msg({ context: "bot permission" })`Message other bots`,
    description: msg`Message bots on this machine and return assignment results to them. Assigning work also requires Delegate work.`,
  },
  {
    key: "browser",
    title: msg({ context: "bot permission" })`Use the browser`,
    description: msg`Open and control tabs in a private browser on the bot’s machine.`,
  },
  {
    key: "desktopApps",
    title: msg({ context: "bot permission" })`Use desktop apps`,
    description: msg`Open offline apps and work in this bot’s Documents folder. Requires browser access.`,
  },
  {
    key: "createBots",
    title: msg({ context: "bot permission" })`Hatch teammates`,
    description: msg`Propose new bots. You approve each one before it exists.`,
  },
  {
    key: "email",
    addon: "matter-email",
    title: msg({ context: "bot permission" })`Use email`,
    description: msg`Read its inbox and draft mail. You send each email from its draft, unless the address is under Sends without asking.`,
  },
  {
    key: "phoneCalls",
    title: msg({ context: "bot permission" })`Place phone calls`,
    description: msg`Call businesses for you. You approve each call before it dials.`,
    addon: "matter-phone",
  },
  {
    key: "slack",
    title: msg({ context: "bot permission" })`Post in Slack`,
    description: msg`Post in Slack from drafts you send. Replies post by themselves only in conversations under Sends without asking.`,
    addon: "matter-slack",
  },
  {
    key: "telegram",
    title: msg({ context: "bot permission" })`Post in Telegram`,
    description: msg`Post in Telegram from drafts you send. Replies post by themselves only in conversations under Sends without asking.`,
    addon: "matter-telegram",
  },
  {
    key: "discord",
    title: msg({ context: "bot permission" })`Post in Discord`,
    description: msg`Post in Discord from drafts you send. Replies post by themselves only in conversations under Sends without asking.`,
    addon: "matter-discord",
  },
];

/** An unavailable capability stays visible until revoked, including when the host has changed. */
export function visibleBotGrants(
  grants: MatterBotGrants,
  addons: AddonListResponse | null,
  desktopApps: boolean,
) {
  return matterBotGrants.filter(({ key, addon }) => {
    if (grants[key]) return true;
    if (key === "desktopApps") return desktopApps;
    return (
      !addon || addons?.addons.some((item) => item.manifest.id === addon && item.state.enabled)
    );
  });
}

export type BotConnectorHostContract = Pick<
  MatterBotConnectionsState,
  "perTool" | "hostManagedConnectors" | "googleConfigured"
>;

/**
 * Host-managed connector execution routes MCP, Google, and HTTP/API tools through Matter's
 * host connector runtime with per-tool enforcement, including for Pi and Muse Code.
 */
function hasHostManagedConnectors(contract: BotConnectorHostContract | null | undefined): boolean {
  if (contract?.hostManagedConnectors === false) return false;
  if (
    contract?.hostManagedConnectors === true ||
    contract?.perTool === true ||
    contract?.googleConfigured !== undefined
  ) {
    return true;
  }
  // Absent contract (before state loads or default host) assumes current host-managed execution;
  // an explicit legacy contract (`perTool: false` without `hostManagedConnectors`/`googleConfigured`)
  // keeps whole-server / saved-only semantics.
  return contract === undefined || contract === null;
}

/** The host reports rule support separately. It can't tell us which servers a client loaded. */
export function botMcpProviderInfo(
  driver: string | undefined,
  resolve: M = mSource,
  contract?: BotConnectorHostContract | null,
) {
  const hostManaged = hasHostManagedConnectors(contract);
  switch (driver) {
    case "pi":
    case "muse":
      if (hostManaged) {
        return {
          savedOnly: false,
          note: resolve(
            msg`${{ provider: driver === "pi" ? "Pi" : "Muse Code" }} uses Matter’s host connector runtime with per-tool rules.`,
          ),
        };
      }
      return {
        savedOnly: true,
        note: resolve(
          msg`${{ provider: driver === "pi" ? "Pi" : "Muse Code" }} doesn’t receive host MCP servers. Matter saves your rules for other providers.`,
        ),
      };
    case "grok":
      return {
        savedOnly: true,
        note: resolve(
          msg`The legacy Grok Build ACP integration is no longer available. Matter keeps your rules for other providers.`,
        ),
      };
    case "antigravity":
      return {
        savedOnly: false,
        note: resolve(
          msg`Antigravity may also load MCP servers from its own profile and plugins. These rules don’t cover those servers.`,
        ),
      };
    case "acpRegistry":
    case "kiro":
    case "fx":
      return {
        savedOnly: false,
        note: resolve(
          msg`ACP clients without HTTP support can use command servers and signed-in servers routed through Matter’s MCP gateway. They skip other URL servers.`,
        ),
      };
    case "opencode":
      return {
        savedOnly: false,
        note: resolve(
          msg`OpenCode 1.x needs a server started by Matter to receive host MCP servers. OpenCode 2.x also supports external servers.`,
        ),
      };
    case "cursor":
    case "claudeAgent":
    case "codex":
      return { savedOnly: false, note: null };
    default:
      return {
        savedOnly: false,
        note: resolve(msg`This provider’s support for host MCP servers is unknown.`),
      };
  }
}

/** Only saved grants are known here. Neither a tool list nor a Gmail binding proves a live login. */
export function botModelChangePreview(
  input: {
    driver: string | undefined;
    connections: MatterBotConnectionsState | null;
    gmail: readonly { mode: MatterBotGmailAccess["mode"]; sessionOnly: boolean }[] | null;
    hasMainChat: boolean;
    switchingRunStatus?: OrchestrationV2RunStatus | "idle" | undefined;
  },
  resolve: M = mSource,
) {
  const { driver, connections, gmail } = input;
  const status = input.switchingRunStatus;
  const waiting =
    status === "preparing" || status === "starting" || status === "running" || status === "waiting";
  const lines = [
    input.hasMainChat
      ? resolve(msg`The main chat and new chats use this model. Other open chats keep theirs.`)
      : resolve(msg`New chats use this model.`),
  ];
  if (waiting) lines.push(resolve(msg`Wait for the main chat’s turn to finish before switching.`));
  const hostManaged = connections?.hostManagedConnectors === true;
  const perTool =
    hostManaged ||
    ((driver === "pi" || driver === "muse") && hasHostManagedConnectors(connections)) ||
    MATTER_BOT_PER_TOOL_DRIVERS.some((kind) => kind === driver);
  const provider = botMcpProviderInfo(driver, resolve, connections);
  if (!driver) {
    lines.push(resolve(msg`MCP access is unknown.`));
  } else if (provider.savedOnly && !connections) {
    lines.push(resolve(msg`Saved MCP grants are unknown.`));
  } else if (!connections) {
    lines.push(
      perTool
        ? resolve(msg`MCP uses per-tool rules. Connected servers are unknown.`)
        : resolve(msg`Matter can share only whole MCP servers. Connected servers are unknown.`),
    );
  } else if (connections.connections.length === 0) {
    lines.push(resolve(msg`This bot has no host MCP grants.`));
  } else if (!provider.savedOnly) {
    const enabled = new Set(
      connections.servers.filter((server) => server.enabled).map((server) => server.name),
    );
    const active = connections.connections.filter((connection) => enabled.has(connection.server));
    const omitted = perTool
      ? []
      : active.filter(
          (connection) =>
            connection.listErrorKind === "sign_in" ||
            connection.tools.some((tool) => tool.mode === "off"),
        );
    if (active.length === 0) {
      lines.push(resolve(msg`All connected MCP servers are off or missing.`));
    } else if (perTool) {
      lines.push(
        connections.perTool
          ? resolve(msg`MCP keeps your per-tool rules.`)
          : resolve(msg`MCP applies saved rules per tool. Off hides only that tool.`),
      );
    } else {
      lines.push(
        resolve(
          msg`Matter can share only whole MCP servers. Individual Allow and Ask rules won’t apply.`,
        ),
      );
      if (omitted.length > 0) {
        const servers =
          omitted.length <= 2
            ? omitted.map((item) => item.server).join(", ")
            : resolve(
                msg`${{ first: omitted[0]!.server }} and ${{ count: omitted.length - 1 }} more`,
              );
        lines.push(resolve(msg`Off rules or sign-in requirements exclude ${{ servers }}.`));
      }
    }
    if (active.length > omitted.length && connections.unlistedToolsAsk !== (driver === "codex")) {
      lines.push(
        driver === "codex"
          ? resolve(msg`Unlisted tools ask first.`)
          : resolve(msg`Unlisted tools follow the chat’s approval mode.`),
      );
    }
  }
  if (driver && provider.note) lines.push(provider.note);
  const granted = gmail?.filter((account) => account.mode !== "off");
  if (!granted) {
    lines.push(resolve(msg`Gmail access is unknown.`));
  } else if (granted.length === 0) {
    lines.push(resolve(msg`This bot has no Gmail grants.`));
  } else {
    if (granted.some((account) => account.sessionOnly)) {
      lines.push(resolve(msg`Session-only Gmail needs a live session on the original account.`));
    }
    if (granted.some((account) => !account.sessionOnly)) {
      lines.push(resolve(msg`Gmail permissions on the host stay the same.`));
    }
  }
  return { lines, waiting };
}
