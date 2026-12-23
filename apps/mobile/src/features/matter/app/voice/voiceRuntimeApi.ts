import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import {
  VOICE_TRANSCRIPT_PATH,
  type VoiceTranscriptMessage,
} from "@t3tools/client-runtime/matter/voice-transcript";
import {
  MATTER_VOICE_CONFIG_PATH,
  MATTER_VOICE_LIBRARY_PATH,
  MATTER_VOICE_VOICES_PATH,
  type MatterVoiceLibraryPage,
  type MatterVoiceLibraryQuery,
  type MatterVoiceList,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Schema from "effect/Schema";
import { AtomRegistry } from "effect/reactivity";
import { fetch as expoFetch } from "expo/fetch";

import { connectionAtomRuntime } from "../../../../connection/runtime";
import { appAtomRegistry } from "../../../../state/atom-registry";

const RUNTIME_PATH = "/api/mattr/voice-assistant/runtime";
const MEDIA_TICKET_PATH = "/api/auth/websocket-ticket/media";
const TIMEOUT_MS = 15_000;

class VoiceRuntimeRequestError extends Schema.TaggedError<VoiceRuntimeRequestError>()(
  "VoiceRuntimeRequestError",
  { message: Schema.String },
) {}

/** One request on a machine's fork-only routes, through the shared authorized path. */
function request<T>(
  prepared: PreparedConnection,
  input: {
    readonly method: "GET" | "POST";
    readonly path: string;
    readonly body?: string;
    readonly read: (response: Response, url: string) => Promise<T>;
  },
  signal?: AbortSignal,
): Promise<T> {
  let requestUrl = "";
  const effect = executeMatterEnvironmentRequest<Response, VoiceRuntimeRequestError>({
    prepared,
    method: input.method,
    path: input.path,
    timeoutMs: TIMEOUT_MS,
    isUnauthorizedResponse: (response) => response.status === 401,
    send: ({ url, headers }) =>
      Effect.tryPromise({
        try: (abort) => {
          requestUrl = url;
          return expoFetch(url, {
            method: input.method,
            redirect: "error",
            ...(prepared.httpAuthorization === null ? { credentials: "include" as const } : {}),
            headers: {
              ...(headers.authorization ? { authorization: headers.authorization } : {}),
              ...(headers.dpop ? { dpop: headers.dpop } : {}),
              ...(input.body === undefined ? {} : { "content-type": "application/json" }),
              accept: "application/json",
            },
            signal: abort,
            ...(input.body === undefined ? {} : { body: input.body }),
          }) as unknown as Promise<Response>;
        },
        catch: (cause) => new VoiceRuntimeRequestError({ message: String(cause) }),
      }),
  }).pipe(
    Effect.flatMap((response) =>
      Effect.tryPromise({
        try: async () => {
          if (!response.ok) throw new Error(`${input.path} failed (${response.status}).`);
          return input.read(response, requestUrl);
        },
        catch: (cause) =>
          new VoiceRuntimeRequestError({
            message: cause instanceof Error ? cause.message : String(cause),
          }),
      }),
    ),
  );
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
      Effect.flatMap((context) =>
        effect.pipe(
          Effect.provideService(FetchHttpClient.Fetch, (url, options) =>
            expoFetch(url, { ...options, redirect: "error" }),
          ),
          Effect.provide(context),
        ),
      ),
    ),
    signal ? { signal } : undefined,
  );
}

/**
 * The Voice Mode runtime socket, the desktop's own, authorized by a one-use media ticket because a
 * WebSocket can't carry the machine's request headers.
 */
export function voiceRuntimeSocketUrl(prepared: PreparedConnection, signal?: AbortSignal) {
  return request(
    prepared,
    {
      method: "POST",
      path: MEDIA_TICKET_PATH,
      read: async (response, url) => {
        const body: unknown = await response.json();
        const ticket =
          typeof body === "object" && body !== null && "ticket" in body
            ? (body as { readonly ticket: unknown }).ticket
            : null;
        if (typeof ticket !== "string" || ticket.trim().length === 0) {
          throw new Error("The server didn't issue a Voice Mode ticket.");
        }
        const socketUrl = new URL(RUNTIME_PATH, url);
        socketUrl.protocol = socketUrl.protocol === "https:" ? "wss:" : "ws:";
        socketUrl.searchParams.set("wsTicket", ticket.trim());
        return socketUrl.toString();
      },
    },
    signal,
  );
}

/** Keeps a voice turn with its chat on the server, so every device's timeline shows it. */
export function saveVoiceTranscript(
  prepared: PreparedConnection,
  threadId: string,
  message: VoiceTranscriptMessage,
) {
  return request(prepared, {
    method: "POST",
    path: VOICE_TRANSCRIPT_PATH,
    body: JSON.stringify({ threadId, message }),
    read: async () => undefined,
  });
}

/** The voice turns said in a chat, on this device or any other. */
export function readVoiceTranscript(prepared: PreparedConnection, threadId: string) {
  return request(prepared, {
    method: "GET",
    path: `${VOICE_TRANSCRIPT_PATH}?threadId=${encodeURIComponent(threadId)}`,
    read: async (response) => {
      const body = (await response.json()) as {
        readonly messages?: ReadonlyArray<VoiceTranscriptMessage>;
      };
      return body.messages ?? [];
    },
  });
}

/** The voices the machine's Voice Mode can speak in, and which one it uses now. */
export function readVoiceList(prepared: PreparedConnection, signal?: AbortSignal) {
  return request(
    prepared,
    {
      method: "GET",
      path: MATTER_VOICE_VOICES_PATH,
      read: async (response) => (await response.json()) as MatterVoiceList,
    },
    signal,
  );
}

/**
 * Saves the machine's Voice Mode voice; a preset replaces any custom voice set on the Mac. A voice
 * from the account or the Voice Library keeps its name, which the machine can't look up offline.
 */
export function saveVoice(
  prepared: PreparedConnection,
  voice: { readonly id: string; readonly name: string; readonly preset: boolean },
) {
  return request(prepared, {
    method: "POST",
    path: MATTER_VOICE_CONFIG_PATH,
    body: JSON.stringify(
      voice.preset
        ? { elevenlabsVoice: voice.id, customVoiceId: "" }
        : { customVoiceId: voice.id, customVoiceName: voice.name },
    ),
    read: async () => undefined,
  });
}

/** One page of ElevenLabs' public Voice Library, searched with the machine's key. */
export function readVoiceLibrary(
  prepared: PreparedConnection,
  query: MatterVoiceLibraryQuery,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  return request(
    prepared,
    {
      method: "GET",
      path: `${MATTER_VOICE_LIBRARY_PATH}?${params.toString()}`,
      read: async (response) => (await response.json()) as MatterVoiceLibraryPage,
    },
    signal,
  );
}
