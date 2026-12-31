// Shared MCP servers: one copy of a stdio server per machine or project instead of one per chat.
// Claude and Codex sessions get an HTTP entry under the server's own name, which replaces the
// same-named server from their own config, pointing at /mcp/shared/<name> with the session's T3
// bearer. A route exists only for servers the session was given, so a bot's grants and a
// thread's switches decide reach exactly as they do for the stdio copy.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A stable digest of a server's config, computed synchronously.
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as NodeURL from "node:url";

import { mcpServerVariableRecord, type ResolvedMcpServer } from "@t3tools/contracts/agentTools";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_SHARED_MCP_PATH_PREFIX,
  type MatterSharedMcpScope,
} from "@t3tools/contracts/matterSharedMcp";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import { sharedMcpScope } from "@t3tools/shared/matterSharedMcp";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { agentTools } from "../../mcp/resolveAgentTools.ts";
import { SharedStdioMcpServer, type SharedStdioSpec } from "./sharedStdioMcp.ts";

/** Drivers that take an HTTP MCP entry in place of a same-named stdio one. */
const SHARING_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);
const IDLE_MS = 10 * 60 * 1000;
/** Far more than run at once. A chat routes again whenever its session starts. */
const MAX_BINDINGS = 500;

export interface SharedMcpRouteInput {
  readonly threadId: ThreadId;
  readonly driver: ProviderDriverKind;
  readonly credentialId: string;
  /** T3's own MCP endpoint, `…/mcp`, as the session reaches it. */
  readonly endpoint: string;
  readonly authorizationHeader: string;
  readonly tools: McpProviderSessionTools;
  /** Undefined when unreadable, which keeps every server the provider's own copy. */
  readonly settings: Effect.Effect<ServerSettings | undefined>;
  /** The thread's project folder, read only when a per-project server needs it. */
  readonly projectRoot: Effect.Effect<string | undefined>;
}

export interface SharedMcpTarget {
  readonly host: SharedStdioMcpServer;
  readonly scope: Exclude<MatterSharedMcpScope, "off">;
  readonly hiddenTools: ReadonlySet<string>;
}

interface Binding {
  readonly credentialId: string;
  readonly servers: ReadonlyMap<string, { readonly key: string; readonly target: SharedMcpTarget }>;
}

export class MatterSharedMcp extends Context.Service<
  MatterSharedMcp,
  {
    /** Points the thread's shareable servers at their shared copy; anything else is unchanged. */
    readonly route: (input: SharedMcpRouteInput) => Effect.Effect<McpProviderSessionTools>;
    /** The shared copy a session credential may reach under this name, if any. */
    readonly target: (
      threadId: ThreadId,
      credentialId: string,
      name: string,
    ) => SharedMcpTarget | undefined;
    /** Running shared processes, for diagnostics and tests. */
    readonly running: Effect.Effect<ReadonlyArray<{ readonly name: string; readonly pid: number }>>;
  }
>()("t3/matter/sharedMcp/MatterSharedMcp") {}

const make = Effect.gen(function* () {
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const bindings = new Map<ThreadId, Binding>();
  const hosts = new Map<string, { readonly name: string; readonly host: SharedStdioMcpServer }>();

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const { host } of hosts.values()) host.close();
      hosts.clear();
    }),
  );

  const hostFor = (name: string, key: string, spec: SharedStdioSpec, root: string | undefined) => {
    const known = hosts.get(key);
    if (known !== undefined) return known.host;
    const host = new SharedStdioMcpServer(spec, {
      idleMs: IDLE_MS,
      roots: root === undefined ? [] : [{ uri: NodeURL.pathToFileURL(root).href, name: "project" }],
      onEvent: (event) =>
        runFork(
          event.type === "started"
            ? Effect.logInfo("matter.shared-mcp.started", { server: name, pid: event.pid })
            : Effect.logInfo("matter.shared-mcp.stopped", {
                server: name,
                reason: event.reason,
                ...(event.reason === "exit" ? { stderr: event.stderr.slice(-512) } : {}),
              }),
        ),
    });
    hosts.set(key, { name, host });
    return host;
  };

  /** Stopped copies nobody is routed to any more (a changed config, a project gone). */
  const prune = () => {
    const used = new Set<string>();
    for (const binding of bindings.values()) {
      for (const { key } of binding.servers.values()) used.add(key);
    }
    for (const [key, { host }] of hosts) {
      if (!used.has(key) && !host.running) {
        host.close();
        hosts.delete(key);
      }
    }
  };

  const route = Effect.fn("MatterSharedMcp.route")(function* (input: SharedMcpRouteInput) {
    const settings = yield* input.settings;
    if (settings?.matterSharedMcpEnabled !== true || !SHARING_DRIVERS.has(input.driver)) {
      bindings.delete(input.threadId);
      return input.tools;
    }
    const scopes = input.tools.servers.map((server) =>
      server.transport.type === "stdio"
        ? sharedMcpScope(settings, server.name, server.transport)
        : ("off" as const),
    );
    const projectRoot = scopes.includes("project") ? yield* input.projectRoot : undefined;
    const routed = new Map<string, { key: string; target: SharedMcpTarget }>();
    const servers = input.tools.servers.map((server, index): ResolvedMcpServer => {
      const scope = scopes[index]!;
      if (scope === "off" || server.transport.type !== "stdio") return server;
      const root = scope === "project" ? projectRoot : undefined;
      // A per-project copy never starts outside its project.
      if (scope === "project" && root === undefined) return server;
      const spec: SharedStdioSpec = {
        command: server.transport.command,
        args: server.transport.args,
        env: mcpServerVariableRecord(server.transport.env),
        cwd: root ?? NodeOS.homedir(),
      };
      const key = NodeCrypto.createHash("sha256")
        .update(JSON.stringify({ name: server.name, scope, spec }))
        .digest("hex");
      const hiddenTools = new Set(
        Object.entries(server.toolModes ?? {}).flatMap(([tool, mode]) =>
          mode === "off" ? [tool] : [],
        ),
      );
      routed.set(server.name, {
        key,
        target: { host: hostFor(server.name, key, spec, root), scope, hiddenTools },
      });
      return {
        ...server,
        transport: {
          type: "http",
          url: `${input.endpoint}/shared/${encodeURIComponent(server.name)}`,
          headers: [{ name: "Authorization", value: input.authorizationHeader, sensitive: true }],
        },
      };
    });
    if (routed.size === 0) {
      bindings.delete(input.threadId);
      prune();
      return input.tools;
    }
    bindings.delete(input.threadId);
    bindings.set(input.threadId, { credentialId: input.credentialId, servers: routed });
    for (const threadId of bindings.keys()) {
      if (bindings.size <= MAX_BINDINGS) break;
      bindings.delete(threadId);
    }
    prune();
    return agentTools(servers, input.tools.disabledSkills, input.tools.disabledAgentMcpServers);
  });

  return MatterSharedMcp.of({
    route,
    target: (threadId: ThreadId, credentialId: string, name: string) => {
      const binding = bindings.get(threadId);
      if (binding === undefined || binding.credentialId !== credentialId) return undefined;
      // In use, so the last to be dropped.
      bindings.delete(threadId);
      bindings.set(threadId, binding);
      return binding.servers.get(name)?.target;
    },
    running: Effect.sync(() =>
      [...hosts.values()].flatMap(({ name, host }) =>
        host.pid === undefined ? [] : [{ name, pid: host.pid }],
      ),
    ),
  });
});

export const layer = Layer.effect(MatterSharedMcp, make);

export const sharedMcpServerName = (pathname: string): string | undefined => {
  if (!pathname.startsWith(MATTER_SHARED_MCP_PATH_PREFIX)) return undefined;
  const raw = pathname.slice(MATTER_SHARED_MCP_PATH_PREFIX.length);
  if (raw.length === 0 || raw.includes("/")) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
};
