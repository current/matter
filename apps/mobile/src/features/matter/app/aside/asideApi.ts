import {
  asideFileNameOfPath,
  asideLaunchOptions,
  isAsideFilePath,
  isAsideMediaPath,
  type AsideLaunchOptions,
} from "@t3tools/client-runtime/matter/aside";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ASIDE_HTTP_ROUTES,
  AsideOptionsResponse,
  AsideTranscriptResponse,
  type AsideLaunchRequest,
  type AsideLaunchResponse,
  type AsideSendRequest,
  type AsideSessionActionRequest,
  type AsideSessionsResponse,
} from "@t3tools/contracts/matterAside";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { File, Paths } from "expo-file-system";
import { fetch as expoFetch } from "expo/fetch";

import { connectionAtomRuntime } from "../../../../connection/runtime";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentSession } from "../../../../state/session";
import { isMatterBotsRequestError, matterBotsRequest } from "../api/matterBots";

/** The path of a contract route, `"GET /api/x/:id?q=<v>"` → `/api/x/<id>`. */
function routePath(route: keyof typeof ASIDE_HTTP_ROUTES, id?: string): string {
  const path = ASIDE_HTTP_ROUTES[route].split(" ")[1]!.split("?")[0]!;
  return id === undefined ? path : path.replace(":id", encodeURIComponent(id));
}

export const fetchAsideSessions = (environmentId: EnvironmentId) =>
  matterBotsRequest<AsideSessionsResponse>(environmentId, {
    method: "GET",
    path: routePath("sessions"),
  });

const decodeTranscript = Schema.decodeUnknownSync(Schema.toCodecJson(AsideTranscriptResponse));

/** Turn items carry DateTimes, so the response is decoded rather than cast. */
export async function fetchAsideTranscript(
  environmentId: EnvironmentId,
  sessionId: string,
  sinceRev: number | null,
): Promise<AsideTranscriptResponse> {
  const search = sinceRev === null ? "" : `?sinceRev=${sinceRev}`;
  const raw = await matterBotsRequest<unknown>(environmentId, {
    method: "GET",
    path: `${routePath("transcript", sessionId)}${search}`,
  });
  return decodeTranscript(raw);
}

const decodeOptions = Schema.decodeUnknownSync(AsideOptionsResponse);

/** What a new chat can start with. A machine without the route answers Aside's defaults. */
export async function fetchAsideLaunchOptions(
  environmentId: EnvironmentId,
): Promise<AsideLaunchOptions> {
  const raw = await matterBotsRequest<unknown>(environmentId, {
    method: "GET",
    path: routePath("options"),
  }).catch((cause: unknown) => {
    if (isMatterBotsRequestError(cause) && cause.status === 404) return null;
    throw cause;
  });
  return asideLaunchOptions(raw === null ? null : decodeOptions(raw));
}

export const postAsideLaunch = (environmentId: EnvironmentId, request: AsideLaunchRequest) =>
  matterBotsRequest<AsideLaunchResponse>(environmentId, {
    method: "POST",
    path: routePath("launch"),
    body: request,
    // Launching starts Aside's own process before it answers.
    timeoutMs: 45_000,
  });

export const postAsideSend = (environmentId: EnvironmentId, request: AsideSendRequest) =>
  matterBotsRequest<unknown>(environmentId, {
    method: "POST",
    path: routePath("send"),
    body: request,
    timeoutMs: 45_000,
  });

export const postAsideAction = (environmentId: EnvironmentId, request: AsideSessionActionRequest) =>
  matterBotsRequest<unknown>(environmentId, {
    method: "POST",
    path: routePath("action"),
    body: request,
  });

// ── Tool screenshots ───────────────────────────────────────────────────────────────────────

const MEDIA_TIMEOUT_MS = 20_000;
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Files already on disk, by machine and path: a screenshot never changes under its hash. */
const mediaFiles = new Map<string, Promise<string>>();

/**
 * A tool screenshot behind the Aside routes as a local file, read with the connection's own
 * credentials (Bearer, cookie or DPoP) rather than handed to the image view, which can't sign.
 */
export function asideMediaFile(
  environmentId: EnvironmentId,
  path: string,
  mimeType: string,
): Promise<string> {
  if (!isAsideMediaPath(path)) return Promise.reject(new Error("Not an Aside screenshot"));
  const key = `${environmentId}\u0000${path}`;
  const known = mediaFiles.get(key);
  if (known) return known;
  // A file an answer links keeps its own extension, so the system viewer knows its type.
  const extension = isAsideFilePath(path)
    ? (/\.([A-Za-z0-9]{1,8})$/.exec(asideFileNameOfPath(path))?.[1] ?? "bin")
    : (EXTENSIONS[mimeType] ?? "png");
  const name = `${encodeURIComponent(`${environmentId}${path}`).replace(/%/g, "_")}.${extension}`;
  const file = new File(Paths.cache, "aside-media", name);
  const loading = file.exists
    ? Promise.resolve(file.uri)
    : fetchMediaBytes(environmentId, path).then((bytes) => {
        file.create({ intermediates: true, overwrite: true });
        file.write(bytes);
        return file.uri;
      });
  mediaFiles.set(key, loading);
  loading.catch(() => mediaFiles.delete(key));
  return loading;
}

class AsideMediaFetchError extends Schema.TaggedError<AsideMediaFetchError>()(
  "AsideMediaFetchError",
  { message: Schema.String },
) {}

async function fetchMediaBytes(environmentId: EnvironmentId, path: string): Promise<Uint8Array> {
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (prepared === null) throw new Error("not-connected");
  const response = await Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
      Effect.flatMap((context) =>
        executeMatterEnvironmentRequest<Response, AsideMediaFetchError>({
          prepared,
          method: "GET",
          path,
          timeoutMs: MEDIA_TIMEOUT_MS,
          isUnauthorizedResponse: (reply) => reply.status === 401,
          send: ({ url, headers }) =>
            Effect.tryPromise({
              try: (signal) =>
                expoFetch(url, {
                  method: "GET",
                  redirect: "error",
                  ...(prepared.httpAuthorization === null
                    ? { credentials: "include" as const }
                    : {}),
                  headers: {
                    ...(headers.authorization ? { authorization: headers.authorization } : {}),
                    ...(headers.dpop ? { dpop: headers.dpop } : {}),
                  },
                  signal,
                }) as unknown as Promise<Response>,
              catch: (cause) => new AsideMediaFetchError({ message: String(cause) }),
            }),
        }).pipe(
          Effect.provideService(FetchHttpClient.Fetch, (url, options) =>
            expoFetch(url, { ...options, redirect: "error" }),
          ),
          Effect.provide(context),
        ),
      ),
    ),
  );
  if (!response.ok) throw new Error(`Screenshot unavailable (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}
