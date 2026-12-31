import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  ClaudeCloudArchiveRequest,
  ClaudeCloudOpenRequest,
  ClaudeCloudSettingsPatch,
  type ClaudeCloudErrorCode,
} from "@t3tools/contracts/matterClaudeCloud";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";

import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
  readQuery,
} from "../bots/matterHttp.ts";
import * as ClaudeCloudService from "./ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "./ClaudeCloudSessionsApi.ts";
import { claudeCloudThreadBackend } from "./threads/claudeCloudThreadBackend.ts";

const decodeArchive = Schema.decodeUnknownEffect(ClaudeCloudArchiveRequest);
const decodeOpen = Schema.decodeUnknownEffect(ClaudeCloudOpenRequest);
const decodeSettings = Schema.decodeUnknownEffect(ClaudeCloudSettingsPatch);
const decodeProjectId = Schema.decodeUnknownOption(ProjectId);

const ERROR_STATUS: Record<ClaudeCloudErrorCode, number> = {
  addon_disabled: 409,
  delegation_off: 403,
  approval_required: 428,
  reason_required: 400,
  invalid_request: 400,
  account_not_ready: 412,
  project_not_found: 404,
  not_eligible: 412,
  not_found: 404,
  cli_failed: 502,
  launch_timeout: 504,
  api_unavailable: 503,
  usage_limit: 429,
};

const errorResponse = (error: ClaudeCloudService.ClaudeCloudError) =>
  Effect.succeed(
    json(
      { error: error.code, detail: error.message },
      ERROR_STATUS[error.code as ClaudeCloudErrorCode] ?? 500,
    ),
  );

const decodePathSegment = (value: string): string | null => {
  try {
    const decoded = decodeURIComponent(value);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
};

/** `/api/mattr/claude-cloud/*`. Everything but status answers 409 while the add-on is off. */
export const layerClaudeCloudRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const cloud = yield* ClaudeCloudService.ClaudeCloudService;
    const sessionsApi = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;

    const statusRoute = HttpRouter.add(
      "GET",
      "/api/mattr/claude-cloud/status",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const query = yield* readQuery;
        const projectId = decodeProjectId(query.get("projectId") ?? undefined);
        return yield* cloud
          .getStatus({
            refresh: query.get("refresh") === "1",
            ...(projectId._tag === "Some" ? { projectId: projectId.value } : {}),
          })
          .pipe(
            Effect.map((status) => json(status)),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    const settingsRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/settings",
      Effect.gen(function* () {
        yield* authenticate(AuthSettingsWriteScope);
        const body = yield* readJson(decodeSettings);
        if (!body) return INVALID_REQUEST;
        return yield* cloud.updateSettings(body).pipe(
          Effect.map((settings) => json({ settings })),
          Effect.catchTags({ ClaudeCloudError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const remoteSessionsRoute = HttpRouter.add(
      "GET",
      "/api/mattr/claude-cloud/remote-sessions",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const query = yield* readQuery;
        return yield* sessionsApi
          .listRemoteSessions({ includeArchived: query.get("archived") === "1" })
          .pipe(
            Effect.map((response) => json(response)),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    const openRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/sessions/:id/open",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const sessionId = decodePathSegment((yield* HttpRouter.params).id ?? "");
        const body = yield* readJson(decodeOpen);
        if (!sessionId || !body) return INVALID_REQUEST;
        return yield* claudeCloudThreadBackend.pipe(
          Effect.flatMap((backend) => backend.openSession({ ...body, sessionId })),
          Effect.map((threadId) => json({ threadId })),
          Effect.catchTags({ ClaudeCloudError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const archiveRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/archive",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeArchive);
        if (!body) return INVALID_REQUEST;
        return yield* sessionsApi
          .setArchived(body)
          .pipe(
            Effect.as(json({ ok: true })),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    return Layer.mergeAll(openRoute, archiveRoute, statusRoute, settingsRoute, remoteSessionsRoute);
  }),
);
