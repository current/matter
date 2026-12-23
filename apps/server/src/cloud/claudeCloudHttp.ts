import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  ClaudeCloudArchiveRequest,
  ClaudeCloudEligibilityRequest,
  ClaudeCloudFollowUpRequest,
  ClaudeCloudInterruptRequest,
  ClaudeCloudLaunchRequest,
  ClaudeCloudOpenRequest,
  ClaudeCloudRenameRequest,
  ClaudeCloudRespondRequest,
  ClaudeCloudSetPermissionRequest,
  type ClaudeCloudErrorCode,
  ClaudeCloudSettingsPatch,
  ClaudeCloudTeleportRequest,
  ProjectId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest } from "effect/http";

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

const decodeEligibility = Schema.decodeUnknownEffect(ClaudeCloudEligibilityRequest);
const decodeLaunch = Schema.decodeUnknownEffect(ClaudeCloudLaunchRequest);
const decodeFollowUp = Schema.decodeUnknownEffect(ClaudeCloudFollowUpRequest);
const decodeInterrupt = Schema.decodeUnknownEffect(ClaudeCloudInterruptRequest);
const decodeRespond = Schema.decodeUnknownEffect(ClaudeCloudRespondRequest);
const decodeSetPermission = Schema.decodeUnknownEffect(ClaudeCloudSetPermissionRequest);
const decodeArchive = Schema.decodeUnknownEffect(ClaudeCloudArchiveRequest);
const decodeOpen = Schema.decodeUnknownEffect(ClaudeCloudOpenRequest);
const decodeRename = Schema.decodeUnknownEffect(ClaudeCloudRenameRequest);
const decodeTeleport = Schema.decodeUnknownEffect(ClaudeCloudTeleportRequest);
const decodeSettings = Schema.decodeUnknownEffect(ClaudeCloudSettingsPatch);
const decodeProjectId = Schema.decodeUnknownOption(ProjectId);
const decodeInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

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
  teleport_failed: 502,
  api_unavailable: 503,
  interrupt_unsupported: 501,
  usage_limit: 429,
};

const errorResponse = (error: ClaudeCloudService.ClaudeCloudError) =>
  Effect.succeed(
    json(
      { error: error.code, detail: error.message },
      ERROR_STATUS[error.code as ClaudeCloudErrorCode] ?? 500,
    ),
  );

const SESSIONS_PATH = "/api/mattr/claude-cloud/sessions";
const REMOTE_SESSIONS_PATH = "/api/mattr/claude-cloud/remote-sessions";
const TRANSCRIPT_SUFFIX = "/transcript";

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

    const eligibilityRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/eligibility",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const body = yield* readJson(decodeEligibility);
        if (!body) return INVALID_REQUEST;
        return yield* cloud.checkEligibility(body).pipe(
          Effect.map((eligibility) => json(eligibility)),
          Effect.catchTags({ ClaudeCloudError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const launchRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/launch",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeLaunch);
        if (!body) return INVALID_REQUEST;
        return yield* cloud.launchSession({ ...body, createdBy: "user" }).pipe(
          // `--model`/`--effort` may not carry into a new cloud session; the CLI's own model
          // picker switches a live one with these control requests, which are no-ops if they did.
          Effect.flatMap((result) =>
            sessionsApi
              .configureSession({
                sessionId: result.session.id,
                instanceId: result.session.instanceId,
                ...(body.model === undefined ? {} : { model: body.model }),
                ...(body.effort === undefined ? {} : { effort: body.effort }),
              })
              .pipe(
                Effect.as(result),
                Effect.catchTags({
                  ClaudeCloudError: (error) =>
                    Effect.succeed({
                      ...result,
                      warnings: [
                        ...result.warnings,
                        `The session may not use the chosen model or effort: ${error.message}`,
                      ],
                    }),
                }),
              ),
          ),
          Effect.map((result) => json(result)),
          Effect.catchTags({ ClaudeCloudError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const followUpRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/followup",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeFollowUp);
        if (!body) return INVALID_REQUEST;
        const resolvedInstanceId =
          body.instanceId ?? (yield* sessionsApi.knownInstanceId(body.sessionId));
        return yield* cloud
          .sendFollowUp({
            sessionId: body.sessionId,
            prompt: body.prompt,
            ...(resolvedInstanceId === undefined ? {} : { instanceId: resolvedInstanceId }),
          })
          .pipe(
            Effect.map((result) => json(result)),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    const teleportRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/teleport",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeTeleport);
        if (!body) return INVALID_REQUEST;
        return yield* cloud.teleportToWorktree(body).pipe(
          Effect.map((result) => json(result)),
          Effect.catchTags({ ClaudeCloudError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const sessionsRoute = HttpRouter.add(
      "GET",
      SESSIONS_PATH,
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const projectId = decodeProjectId((yield* readQuery).get("projectId") ?? undefined);
        return yield* cloud
          .getStatus(projectId._tag === "Some" ? { projectId: projectId.value } : {})
          .pipe(
            Effect.map((status) =>
              status.enabled
                ? json({ sessions: status.sessions })
                : json(
                    { error: "addon_disabled", detail: "The claude-cloud add-on is disabled." },
                    409,
                  ),
            ),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    const forgetRoute = HttpRouter.add(
      "DELETE",
      `${SESSIONS_PATH}/:id`,
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const pathname = request.url.split("?", 1)[0] ?? "";
        const id = decodePathSegment(pathname.slice(SESSIONS_PATH.length + 1));
        if (id === null) return INVALID_REQUEST;
        const status = yield* cloud.getStatus().pipe(Effect.orElseSucceed(() => null));
        if (status?.enabled !== true) {
          return json(
            { error: "addon_disabled", detail: "The claude-cloud add-on is disabled." },
            409,
          );
        }
        return yield* cloud.forgetSession(id).pipe(
          Effect.map((removed) =>
            removed ? json({ ok: true }) : json({ error: "not_found" }, 404),
          ),
          Effect.catchTags({ ClaudeCloudError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const remoteSessionsRoute = HttpRouter.add(
      "GET",
      REMOTE_SESSIONS_PATH,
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

    const transcriptRoute = HttpRouter.add(
      "GET",
      `${REMOTE_SESSIONS_PATH}/:sessionId${TRANSCRIPT_SUFFIX}`,
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const pathname = request.url.split("?", 1)[0] ?? "";
        const prefix = `${REMOTE_SESSIONS_PATH}/`;
        if (!pathname.startsWith(prefix) || !pathname.endsWith(TRANSCRIPT_SUFFIX)) {
          return INVALID_REQUEST;
        }
        const sessionId = decodePathSegment(
          pathname.slice(prefix.length, -TRANSCRIPT_SUFFIX.length),
        );
        if (sessionId === null) return INVALID_REQUEST;

        const query = yield* readQuery;
        const sinceRevParam = query.get("sinceRev");
        let sinceRev: number | undefined;
        if (sinceRevParam !== null && sinceRevParam !== "") {
          if (!/^\d+$/.test(sinceRevParam)) return INVALID_REQUEST;
          const parsed = Number(sinceRevParam);
          if (!Number.isSafeInteger(parsed)) return INVALID_REQUEST;
          sinceRev = parsed;
        }

        const instanceIdParam = query.get("instanceId");
        let instanceId: ProviderInstanceId | undefined;
        if (instanceIdParam !== null && instanceIdParam !== "") {
          const decoded = decodeInstanceId(instanceIdParam);
          if (Option.isNone(decoded)) return INVALID_REQUEST;
          instanceId = decoded.value;
        }

        return yield* sessionsApi
          .getTranscript({
            sessionId,
            ...(sinceRev === undefined ? {} : { sinceRev }),
            ...(instanceId === undefined ? {} : { instanceId }),
          })
          .pipe(
            Effect.map((response) => json(response)),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    const interruptRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/interrupt",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeInterrupt);
        if (!body) return INVALID_REQUEST;
        return yield* sessionsApi
          .interruptSession(body)
          .pipe(
            Effect.as(json({ ok: true })),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    // The user's answers and mode changes; agents reach the same writes through claude_cloud_respond.
    const respondRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/respond",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeRespond);
        if (!body) return INVALID_REQUEST;
        return yield* sessionsApi
          .respondToRequest(body)
          .pipe(
            Effect.as(json({ ok: true })),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    const permissionRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/permission-mode",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeSetPermission);
        if (!body) return INVALID_REQUEST;
        return yield* sessionsApi
          .setPermissionMode(body)
          .pipe(
            Effect.as(json({ ok: true })),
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

    const renameRoute = HttpRouter.add(
      "POST",
      "/api/mattr/claude-cloud/rename",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeRename);
        if (!body) return INVALID_REQUEST;
        return yield* sessionsApi
          .renameSession(body)
          .pipe(
            Effect.as(json({ ok: true })),
            Effect.catchTags({ ClaudeCloudError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    return Layer.mergeAll(
      openRoute,
      renameRoute,
      respondRoute,
      permissionRoute,
      archiveRoute,
      statusRoute,
      settingsRoute,
      eligibilityRoute,
      launchRoute,
      followUpRoute,
      teleportRoute,
      sessionsRoute,
      forgetRoute,
      remoteSessionsRoute,
      transcriptRoute,
      interruptRoute,
    );
  }),
);
