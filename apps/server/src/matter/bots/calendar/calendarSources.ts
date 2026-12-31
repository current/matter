import type { McpServerConfig } from "@t3tools/contracts/agentTools";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { McpClientOAuth } from "../../../mcp/McpClientOAuth.ts";
import { parseCredentialDestination } from "../../../mcp/mcpUpstreamDestination.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { MatterBotConnections } from "../connections/MatterBotConnections.ts";
import { toolModeFor } from "../connections/botConnectionPolicy.ts";
import { withConnectorSession } from "../connections/probeMcpTools.ts";
import { calendarError, type CalendarMcpClient } from "./calendarTypes.ts";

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
export const layer = Layer.effect(CalendarSources, make);
