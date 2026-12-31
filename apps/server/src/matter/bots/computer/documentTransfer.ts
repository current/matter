import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
} from "@t3tools/contracts/auth";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as SqlClient from "effect/sql/SqlClient";
import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../../auth/SessionStore.ts";
import { ServerEnvironmentIdentity } from "../../../environment/ServerEnvironment.ts";
import { MatterBotService } from "../MatterBotService.ts";
import { MatterBotError, MatterBotStore } from "../MatterBotStore.ts";

export const archiveScopes = [AuthOrchestrationOperateScope, AuthOrchestrationReadScope] as const;
export const transferScopes = [...archiveScopes, AuthAccessWriteScope] as const;

const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });

export const makeTransferChecks = Effect.gen(function* () {
  const bots = yield* MatterBotService;
  const store = yield* MatterBotStore;
  const sessions = yield* SessionStore;
  const sql = yield* SqlClient.SqlClient;
  const platform = yield* HostProcess.Platform;
  const identity = yield* ServerEnvironmentIdentity;
  const host = yield* identity.getEnvironmentId;

  const operator = Effect.fn("BotComputer.transferOperator")(function* (
    auth: AuthenticatedSession,
    scopes: AuthenticatedSession["scopes"] = transferScopes,
  ) {
    // A DPoP proof can be used only once. Recheck the live grant by the authenticated session ID.
    const session = (yield* sessions.listActive().pipe(Effect.mapError(storage))).find(
      (entry) => entry.sessionId === auth.sessionId,
    );
    const now = yield* DateTime.now;
    if (
      !session ||
      session.subject !== auth.subject ||
      session.subject === "mcp-client" ||
      session.method !== auth.method ||
      !DateTime.isGreaterThan(session.expiresAt, now) ||
      (auth.expiresAt && !DateTime.isGreaterThan(auth.expiresAt, now)) ||
      !scopes.every((scope) => auth.scopes.includes(scope) && session.scopes.includes(scope)) ||
      !host ||
      (yield* identity.getEnvironmentId) !== host
    )
      return yield* new MatterBotError({ reason: "forbidden" });
    yield* bots.requireEnabled;
  });

  const supported = Effect.gen(function* () {
    if (platform !== "linux") return false;
    const status = yield* store.hostStatus();
    return status.writable && status.desktop === "installed" && status.desktopApps === true;
  });
  const available = Effect.fn("BotComputer.documentTransferAvailable")(function* (
    auth: AuthenticatedSession,
  ) {
    yield* operator(auth);
    const result = yield* supported;
    yield* operator(auth);
    return { available: result };
  });

  const check = Effect.fn("BotComputer.checkDocumentTransfer")(function* (
    auth: AuthenticatedSession,
    id: string,
    upload: boolean,
    expected?: MatterBot,
  ) {
    yield* operator(auth);
    if (!(yield* supported)) return yield* new MatterBotError({ reason: "forbidden" });
    const bot = yield* bots.get(id);
    const thread = bot.mainThreadId;
    const source = bot.grants.browser && bot.grants.desktopApps === true;
    if (
      bot.id !== id ||
      bot.archivedAt !== null ||
      thread !== matterBotMainThreadId(id) ||
      (expected && !Equal.equals(bot, expected)) ||
      (source
        ? upload
        : bot.enabled ||
          bot.createdBy !== "user" ||
          bot.lastRestore ||
          Object.values(bot.grants).some(Boolean))
    )
      return yield* new MatterBotError({ reason: "forbidden" });

    // A move prepares an empty main chat. A pause, a cleared transcript or a rolled-back run
    // must never turn a previously used bot into a staging destination.
    const fresh = source
      ? sql``
      : sql`
      AND archived_at IS NULL AND active_provider_thread_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_runs WHERE thread_id=${thread})
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_messages WHERE thread_id=${thread})
      AND NOT EXISTS (SELECT 1 FROM orchestration_events WHERE aggregate_kind='thread'
        AND stream_id=${thread} AND event_type IN ('run.created','message.updated'))
      AND NOT EXISTS (SELECT 1 FROM matter_bot_turns WHERE bot_id=${id})
      AND NOT EXISTS (SELECT 1 FROM matter_bot_finished_runs WHERE bot_id=${id})
      AND NOT EXISTS (SELECT 1 FROM matter_bot_computers WHERE bot_id=${id})
      AND NOT EXISTS (SELECT 1 FROM orchestration_v2_projection_threads WHERE thread_id != ${thread}
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json,'$.lineage.rootThreadId') END=${thread})`;
    const [main] = yield* sql`SELECT 1 FROM orchestration_v2_projection_threads
      WHERE thread_id=${thread} AND deleted_at IS NULL
      AND json_extract(payload_json,'$.id')=${thread}
      AND json_extract(payload_json,'$.lineage.rootThreadId')=${thread}
      AND json_extract(payload_json,'$.lineage.parentThreadId') IS NULL
      AND (${bot.projectId} IS NULL OR project_id=${bot.projectId}) ${fresh}`.pipe(
      Effect.mapError(storage),
    );
    if (!main) return yield* new MatterBotError({ reason: "forbidden" });
    return { bot, source };
  });
  return {
    available,
    check,
    archiveOperator: (auth: AuthenticatedSession) => operator(auth, archiveScopes),
  };
});
