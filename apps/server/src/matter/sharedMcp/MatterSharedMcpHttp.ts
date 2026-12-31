// /mcp/shared/<name>: MCP Streamable HTTP in front of a shared stdio server (MatterSharedMcp).
// Answers are plain JSON; there is no server-sent stream, so progress and list-changed
// notifications don't reach the agent.
import { MATTER_SHARED_MCP_PATH_PREFIX } from "@t3tools/contracts/matterSharedMcp";
import { resolveAgentTools } from "../../mcp/resolveAgentTools.ts";
import { sharedMcpScope } from "@t3tools/shared/matterSharedMcp";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { parseBearerToken } from "../../auth/EnvironmentAuth.ts";
import { readBody } from "../../bots/matterHttp.ts";
import * as McpSessionRegistry from "../../mcp/McpSessionRegistry.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import { requestUrl } from "../../requestUrl.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { MatterSharedMcp, sharedMcpServerName } from "./MatterSharedMcp.ts";

const MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const SESSION_HEADER = "mcp-session-id";
const NO_STORE = { "cache-control": "no-store" };
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const makeHandler = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const registry = yield* McpSessionRegistry.McpSessionRegistry;
  const shared = yield* MatterSharedMcp;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  /** Whether settings still share this server with the thread, the way its session was routed. */
  const stillShared = Effect.fn("MatterSharedMcpHttp.stillShared")(
    function* (
      threadId: Parameters<typeof projections.getThreadShell>[0],
      name: string,
      scope: string,
    ) {
      const current = yield* settings.getSettings;
      const thread = yield* projections.getThreadShell(threadId);
      if (thread === null) return false;
      const server = resolveAgentTools(
        current,
        thread.projectId,
        thread.toolOverrides,
      ).servers.find((candidate) => candidate.name === name);
      return server !== undefined && sharedMcpScope(current, name, server.transport) === scope;
    },
    (effect) => effect.pipe(Effect.orElseSucceed(() => false)),
  );

  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // No browser may call it, as the MCP spec requires of local servers.
    if (request.headers.origin !== undefined) return HttpServerResponse.empty({ status: 403 });
    const url = requestUrl(request);
    if (Option.isNone(url)) return HttpServerResponse.empty({ status: 400 });
    const name = sharedMcpServerName(url.value.pathname);
    if (name === undefined) return HttpServerResponse.empty({ status: 404 });
    if (request.method === "GET") {
      // No server-to-client stream is offered; the spec lets a server refuse it.
      return HttpServerResponse.empty({ status: 405, headers: { allow: "POST, DELETE" } });
    }
    if (request.method !== "POST" && request.method !== "DELETE") {
      return HttpServerResponse.empty({ status: 405, headers: { allow: "POST, DELETE" } });
    }

    // Only a provider session's own credential, and only for a server its session was given.
    const bearer = parseBearerToken(request) ?? "";
    const scope = yield* registry.resolve(bearer);
    if (scope === undefined) {
      return HttpServerResponse.jsonUnsafe(
        { error: "invalid_mcp_credential", message: "A valid Matter MCP credential is required." },
        {
          status: 401,
          headers: { ...NO_STORE, "www-authenticate": 'Bearer error="invalid_token"' },
        },
      );
    }
    const { threadId, providerSessionId } = scope.thread;
    const target = shared.target(threadId, providerSessionId, name);
    if (target === undefined || !(yield* stillShared(threadId, name, target.scope))) {
      yield* Effect.logWarning("matter.shared-mcp.refused", { threadId, server: name });
      return HttpServerResponse.empty({ status: 404 });
    }
    const sessionId = request.headers[SESSION_HEADER];

    if (request.method === "DELETE") {
      return HttpServerResponse.empty({
        status:
          sessionId !== undefined && target.host.endSession(sessionId, providerSessionId)
            ? 200
            : 404,
      });
    }

    const text = yield* readBody(request.text).pipe(
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_REQUEST_BYTES)),
    );
    const body = decodeJson(text);
    if (Option.isNone(body)) {
      return HttpServerResponse.jsonUnsafe(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
        { status: 400, headers: NO_STORE },
      );
    }
    // Interrupted when the agent hangs up, which cancels the call on the shared server too.
    const answer = yield* Effect.promise((signal) =>
      target.host.exchange({
        sessionId,
        owner: providerSessionId,
        body: body.value,
        hiddenTools: target.hiddenTools,
        signal,
      }),
    );
    if (answer.status === 202) return HttpServerResponse.empty({ status: 202 });
    return HttpServerResponse.jsonUnsafe(answer.body, {
      status: answer.status,
      headers: {
        ...NO_STORE,
        ...(answer.status === 200 && answer.sessionId !== undefined
          ? { [SESSION_HEADER]: answer.sessionId }
          : {}),
      },
    });
  }).pipe(
    Effect.orElseSucceed(() =>
      HttpServerResponse.jsonUnsafe(
        { error: "mcp_shared_failed", message: "The shared MCP server couldn't answer." },
        { status: 502, headers: NO_STORE },
      ),
    ),
  );
});

export const layer = Layer.unwrap(
  makeHandler.pipe(
    Effect.map((handler) => HttpRouter.add("*", `${MATTER_SHARED_MCP_PATH_PREFIX}*`, handler)),
  ),
);
