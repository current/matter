import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import {
  ASIDE_HTTP_ROUTES,
  AsideLaunchRequest,
  AsideSendRequest,
  AsideSessionActionRequest,
  AsideSettingsPatch,
  type AsideErrorCode,
} from "@t3tools/contracts/matterAside";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { authenticate, catchAuthErrors, json, readJson, readQuery } from "../../bots/matterHttp.ts";
import * as AsideService from "./AsideService.ts";

const decodeLaunch = Schema.decodeUnknownEffect(AsideLaunchRequest);
const decodeSend = Schema.decodeUnknownEffect(AsideSendRequest);
const decodeAction = Schema.decodeUnknownEffect(AsideSessionActionRequest);
const decodeSettings = Schema.decodeUnknownEffect(AsideSettingsPatch);

const ERROR_STATUS: Record<AsideErrorCode, number> = {
  addon_disabled: 409,
  cli_missing: 412,
  saving_disabled: 409,
  cli_failed: 502,
  transcripts_unavailable: 503,
  not_found: 404,
  invalid_request: 400,
};

const errorResponse = (error: AsideService.AsideError) =>
  Effect.succeed(
    json(
      { error: error.code, detail: error.message },
      ERROR_STATUS[error.code as AsideErrorCode] ?? 500,
    ),
  );

const invalid = (detail: string) => json({ error: "invalid_request", detail }, 400);
const INVALID_BODY = invalid("The request body is missing or malformed.");

/** The path of a route in `ASIDE_HTTP_ROUTES` ("GET /api/…?query" → "/api/…"). */
const pathOf = (route: string) => route.split(" ", 2)[1]!.split("?", 1)[0]! as `/${string}`;

const SESSIONS_PATH = pathOf(ASIDE_HTTP_ROUTES.sessions);
const TRANSCRIPT_SUFFIX = "/transcript";
const MEDIA_PATH = new RegExp(`^${SESSIONS_PATH}/([^/]+)/media/([0-9a-f]{64})$`);
const FILE_PATH = new RegExp(`^${SESSIONS_PATH}/([^/]+)/files/([0-9a-f]{64})/[^/]+$`);

const decodePathSegment = (value: string): string | null => {
  try {
    const decoded = decodeURIComponent(value);
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
};

/** `/api/mattr/aside/*`. Everything but status answers 409 while the add-on is off. */
export const layerAsideRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const aside = yield* AsideService.AsideService;

    const statusRoute = HttpRouter.add(
      "GET",
      pathOf(ASIDE_HTTP_ROUTES.status),
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        return json(yield* aside.getStatus());
      }).pipe(catchAuthErrors),
    );

    const settingsRoute = HttpRouter.add(
      "POST",
      pathOf(ASIDE_HTTP_ROUTES.settings),
      Effect.gen(function* () {
        yield* authenticate(AuthSettingsWriteScope);
        const body = yield* readJson(decodeSettings);
        if (!body) return INVALID_BODY;
        return yield* aside.updateSettings(body).pipe(
          Effect.map((status) => json(status)),
          Effect.catchTags({ AsideError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const sessionsRoute = HttpRouter.add(
      "GET",
      SESSIONS_PATH,
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        return yield* aside.listSessions().pipe(
          Effect.map((sessions) => json({ sessions })),
          Effect.catchTags({ AsideError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const transcriptRoute = HttpRouter.add(
      "GET",
      pathOf(ASIDE_HTTP_ROUTES.transcript),
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const pathname = request.url.split("?", 1)[0] ?? "";
        const prefix = `${SESSIONS_PATH}/`;
        if (!pathname.startsWith(prefix) || !pathname.endsWith(TRANSCRIPT_SUFFIX)) {
          return invalid("Unknown path.");
        }
        const sessionId = decodePathSegment(
          pathname.slice(prefix.length, -TRANSCRIPT_SUFFIX.length),
        );
        if (sessionId === null) return invalid("The chat id is missing.");
        const sinceRevParam = (yield* readQuery).get("sinceRev");
        let sinceRev: number | undefined;
        if (sinceRevParam !== null && sinceRevParam !== "") {
          const parsed = Number(sinceRevParam);
          if (!/^\d+$/.test(sinceRevParam) || !Number.isSafeInteger(parsed)) {
            return invalid("sinceRev must be a whole number.");
          }
          sinceRev = parsed;
        }
        return yield* aside
          .getTranscript({ sessionId, ...(sinceRev === undefined ? {} : { sinceRev }) })
          .pipe(
            Effect.map((response) => json(response)),
            Effect.catchTags({ AsideError: errorResponse }),
          );
      }).pipe(catchAuthErrors),
    );

    const launchRoute = HttpRouter.add(
      "POST",
      pathOf(ASIDE_HTTP_ROUTES.launch),
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeLaunch);
        if (!body) return INVALID_BODY;
        return yield* aside.launch(body).pipe(
          Effect.map((response) => json(response)),
          Effect.catchTags({ AsideError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const sendRoute = HttpRouter.add(
      "POST",
      pathOf(ASIDE_HTTP_ROUTES.send),
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeSend);
        if (!body) return INVALID_BODY;
        return yield* aside
          .send(body)
          .pipe(Effect.as(json({ ok: true })), Effect.catchTags({ AsideError: errorResponse }));
      }).pipe(catchAuthErrors),
    );

    const actionRoute = HttpRouter.add(
      "POST",
      pathOf(ASIDE_HTTP_ROUTES.action),
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeAction);
        if (!body) return INVALID_BODY;
        return yield* aside
          .act(body)
          .pipe(Effect.as(json({ ok: true })), Effect.catchTags({ AsideError: errorResponse }));
      }).pipe(catchAuthErrors),
    );

    const mediaRoute = HttpRouter.add(
      "GET",
      pathOf(ASIDE_HTTP_ROUTES.media),
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const match = MEDIA_PATH.exec(request.url.split("?", 1)[0] ?? "");
        const sessionId = match === null ? null : decodePathSegment(match[1]!);
        if (match === null || sessionId === null) return invalid("Unknown path.");
        return yield* aside.getMedia({ sessionId, hash: match[2]! }).pipe(
          Effect.map(({ bytes, mimeType }) =>
            HttpServerResponse.uint8Array(bytes, {
              contentType: mimeType,
              // Content-addressed: the hash names these bytes for good.
              headers: {
                "cache-control": "private, max-age=31536000, immutable",
                "x-content-type-options": "nosniff",
              },
            }),
          ),
          Effect.catchTags({ AsideError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const fileRoute = HttpRouter.add(
      "GET",
      pathOf(ASIDE_HTTP_ROUTES.files),
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const request = yield* HttpServerRequest.HttpServerRequest;
        const match = FILE_PATH.exec(request.url.split("?", 1)[0] ?? "");
        const sessionId = match === null ? null : decodePathSegment(match[1]!);
        if (match === null || sessionId === null) return invalid("Unknown path.");
        return yield* aside.getFile({ sessionId, hash: match[2]! }).pipe(
          Effect.map(({ bytes, mimeType, name, image }) =>
            HttpServerResponse.uint8Array(bytes, {
              contentType: mimeType,
              headers: {
                // Content-addressed, as screenshots are.
                "cache-control": "private, max-age=31536000, immutable",
                "x-content-type-options": "nosniff",
                // Only images show inline; anything else is a download, never a page.
                ...(image
                  ? {}
                  : {
                      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
                      "content-security-policy": "sandbox",
                    }),
              },
            }),
          ),
          Effect.catchTags({ AsideError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const optionsRoute = HttpRouter.add(
      "GET",
      pathOf(ASIDE_HTTP_ROUTES.options),
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        return yield* aside.getOptions().pipe(
          Effect.map((options) => json(options)),
          Effect.catchTags({ AsideError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    return Layer.mergeAll(
      mediaRoute,
      fileRoute,
      optionsRoute,
      statusRoute,
      settingsRoute,
      sessionsRoute,
      transcriptRoute,
      launchRoute,
      sendRoute,
      actionRoute,
    );
  }),
);
