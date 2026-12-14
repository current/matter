import {
  ProviderInstanceId,
  resolveProjectProviderInstanceEnabled,
  type MatterBot,
  type McpServerConfig,
} from "@t3tools/contracts";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { McpClientOAuth } from "../../../mcp/McpClientOAuth.ts";
import { parseCredentialDestination } from "../../../mcp/mcpUpstreamDestination.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { MatterBotConnections } from "../connections/MatterBotConnections.ts";
import { toolModeFor } from "../connections/botConnectionPolicy.ts";
import { withConnectorSession } from "../connections/probeMcpTools.ts";
import { withClaudeCalendars } from "./claudeCalendar.ts";
import { calendarError, type CalendarMcpClient } from "./calendarTypes.ts";

/** A connector's clients: one for an MCP server, one per signed-in account for Claude Code. */
export type CalendarClient = CalendarMcpClient & { readonly linkId?: string };
export type UseCalendars = <A>(
  signal: AbortSignal,
  operation: (clients: ReadonlyArray<CalendarClient>) => Promise<A>,
) => Promise<A>;
export interface CalendarSource {
  /** Pins the connector: a binding made through it never moves to another. */
  readonly source: string;
  readonly connector: string;
  readonly open: (bot?: MatterBot) => Effect.Effect<UseCalendars, ReturnType<typeof calendarError>>;
}

// Explicit names only: never start unrelated stdio servers looking for a calendar.
const calendarServer = (name: string) =>
  /(?:^|[-_. ])(?:g?cal(?:endar)?|google[-_. ]?calendar|google[-_. ]?workspace|workspace[-_. ]mcp)(?:$|[-_. ])/i.test(
    name,
  );

const make = Effect.gen(function* () {
  const settings = yield* ServerSettingsService;
  const connections = yield* MatterBotConnections;
  const signIn = yield* Effect.serviceOption(McpClientOAuth);

  const configured = (name: string, config: McpServerConfig): CalendarSource => {
    const source = hashToolInput({ name, transport: config.transport, use: "calendar" });
    return {
      source,
      connector: name,
      open: Effect.fn("Calendar.hostConnector")(function* (bot?: MatterBot) {
        const current = yield* settings.getSettings.pipe(
          Effect.mapError(() => calendarError("unavailable")),
        );
        const scoped = bot ? resolveProjectSettings(current, bot.projectId).settings : current;
        const active = scoped.mcpServers[name];
        if (
          !active?.enabled ||
          source !== hashToolInput({ name, transport: active.transport, use: "calendar" })
        )
          return yield* calendarError("forbidden");
        const rule = bot
          ? (yield* connections
              .list(bot.id)
              .pipe(Effect.mapError(() => calendarError("unavailable")))).find(
              (entry) => entry.server === name,
            )
          : undefined;
        let transport = active.transport;
        if (
          transport.type === "http" &&
          Option.isSome(signIn) &&
          parseCredentialDestination(transport.url) !== undefined &&
          !transport.headers.some((header) => header.name.toLowerCase() === "authorization")
        ) {
          const token = yield* signIn.value.accessToken({ name, transport });
          if (token)
            transport = {
              ...transport,
              headers: [
                ...transport.headers,
                { name: "Authorization", value: "Bearer " + token, sensitive: true },
              ],
            };
          else if (transport.oauth) return yield* calendarError("sign_in");
        }
        const use: UseCalendars = async (signal, operation) => {
          const result = await withConnectorSession(
            transport,
            async (session) =>
              operation([
                {
                  tools: await session.listTools(),
                  call: async (tool, args) => {
                    // A bot that also has this server directly keeps its Off and Ask rules here.
                    if (rule && toolModeFor(rule, tool) !== "allow")
                      throw calendarError("forbidden");
                    return session.callTool(tool, args);
                  },
                },
              ]).then(
                (value) => ({ ok: true as const, value }),
                (error: unknown) => ({ ok: false as const, error }),
              ),
            signal,
          );
          if (!result.ok) throw result.error;
          return result.value;
        };
        return use;
      }),
    };
  };

  const list = Effect.fn("Calendar.sources")(function* () {
    const current = yield* settings.getSettings.pipe(
      Effect.mapError(() => calendarError("unavailable")),
    );
    return Object.entries(current.mcpServers).flatMap(([name, config]) =>
      config.enabled && calendarServer(name) ? [configured(name, config)] : [],
    );
  });
  return { list };
});

export class CalendarSources extends Context.Service<
  CalendarSources,
  Effect.Success<typeof make>
>()("t3/matter/bots/calendar/calendarSources") {}

/** Host MCP servers, plus the signed-in Claude Code on this computer when it is installed. */
export const layer = Layer.effect(
  CalendarSources,
  Effect.gen(function* () {
    const sources = yield* make;
    const fs = yield* FileSystem.FileSystem;
    const home = yield* HostProcess.HomeDirectory;
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin" && platform !== "linux") return sources;
    const binary = yield* Effect.findFirst(
      ["/opt/homebrew/bin/claude", "/usr/local/bin/claude", home + "/.local/bin/claude"],
      (path) => fs.exists(path).pipe(Effect.orElseSucceed(() => false)),
    );
    if (Option.isNone(binary)) return sources;
    const settings = yield* ServerSettingsService;
    const enabled = Effect.fn("Calendar.claudeEnabled")(function* (bot?: MatterBot) {
      const current = yield* settings.getSettings.pipe(
        Effect.mapError(() => calendarError("unavailable")),
      );
      return resolveProjectProviderInstanceEnabled(
        current,
        bot?.projectId ?? null,
        ProviderInstanceId.make("claudeAgent"),
      );
    });
    const desktop: CalendarSource = {
      connector: "Claude Code",
      source: hashToolInput({ profile: "claude-code-user", home, binary: binary.value }),
      open: Effect.fn("Calendar.claudeCode")(function* (bot?: MatterBot) {
        if (!(yield* enabled(bot))) return yield* calendarError("forbidden");
        const use: UseCalendars = (signal, operation) =>
          withClaudeCalendars(binary.value, home, signal, (clients) =>
            operation(clients.map((client) => ({ ...client, linkId: client.id }))),
          );
        return use;
      }),
    };
    return {
      list: Effect.fn("Calendar.allSources")(function* () {
        const entries = yield* sources.list();
        return (yield* enabled()) ? [...entries, desktop] : entries;
      }),
    };
  }),
);
