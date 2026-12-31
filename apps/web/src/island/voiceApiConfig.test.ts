import { RemoteEnvironmentAuthorization } from "@t3tools/client-runtime/authorization";
import { RelayConnectionTarget, type PreparedConnection } from "@t3tools/client-runtime/connection";
import { ManagedRelay } from "@t3tools/client-runtime/relay";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  isProofBoundMatterApiConfig,
  matterApiConfigFor,
  matterApiFetch,
} from "../addons/matterApi";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  buildVoiceApiConfig,
  fetchVoicePreviewAudio,
  fetchVoiceTtsInfo,
  postVoiceCredentials,
  transcribeVoiceWav,
} from "./voiceApiConfig";
import { syncVoiceTtsPreferencesToServer } from "./voiceAssistantStore";
import { createDeepgramFluxCapture, createVoiceTtsPlayer } from "./voiceModeAudio";
import { registerVoiceThreadRelay, voiceThreadRelay } from "./voiceThreadRelay";

const FIXED_DPOP_EXPIRES_AT_MS = 4_102_444_800_000;

const REMOTE_TARGET = new RelayConnectionTarget({
  environmentId: EnvironmentId.make("remote-mac"),
  label: "Remote Mac",
});

function makeDpopPrepared(
  httpBaseUrl = "https://relay.example.test/",
  accessToken = "dpop-access-token",
): PreparedConnection {
  return {
    environmentId: REMOTE_TARGET.environmentId,
    label: REMOTE_TARGET.label,
    target: REMOTE_TARGET,
    httpBaseUrl,
    socketUrl: "wss://relay.example.test/ws",
    httpAuthorization: {
      _tag: "Dpop",
      accessToken,
      expiresAtEpochMs: FIXED_DPOP_EXPIRES_AT_MS,
    },
  };
}

function makeConnection(
  httpBaseUrl: string,
  httpAuthorization: PreparedConnection["httpAuthorization"],
): PreparedConnection {
  return {
    environmentId: REMOTE_TARGET.environmentId,
    label: REMOTE_TARGET.label,
    target: REMOTE_TARGET,
    httpBaseUrl,
    socketUrl: "wss://example.test/ws",
    httpAuthorization,
  };
}

function readHeader(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

const proofs: Array<{
  readonly method: string;
  readonly url: string;
  readonly accessToken?: string;
}> = [];
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  proofs.length = 0;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);

  const signer = ManagedRelay.ManagedRelayDpopSigner.of({
    thumbprint: Effect.succeed("test-thumbprint"),
    createProof: (input) =>
      Effect.sync(() => {
        proofs.push({
          method: input.method,
          url: input.url,
          ...(input.accessToken !== undefined ? { accessToken: input.accessToken } : {}),
        });
        return `dpop-proof-${proofs.length}`;
      }),
  });
  // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- supplies a relay HTTP token to executeMatterEnvironmentRequest without a live cloud relay
  const remoteAuthorization = RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization.of({
    authorizeBearer: () => Effect.die("Unexpected bearer connection preparation."),
    authorizeDpop: () => Effect.die("Unexpected websocket DPoP authorization."),
    authorizeDirectDpop: () => Effect.die("Unexpected direct websocket DPoP authorization."),
    authorizeDirectDpopHttp: () => Effect.die("Unexpected direct HTTP DPoP authorization."),
    authorizeDpopHttp: () =>
      Effect.succeed({
        environmentId: REMOTE_TARGET.environmentId,
        label: REMOTE_TARGET.label,
        httpBaseUrl: "https://relay.example.test",
        httpAuthorization: {
          _tag: "Dpop" as const,
          accessToken: "dpop-access-token",
          expiresAtEpochMs: FIXED_DPOP_EXPIRES_AT_MS,
        },
      }),
    rememberCheckedDescriptor: () => Effect.void,
    renewDpopBeforeExpiry: () => Effect.die("Unexpected websocket renewal."),
  });
  const testRuntime = Atom.runtime(
    Layer.mergeAll(
      FetchHttpClient.layer,
      Layer.succeed(ManagedRelay.ManagedRelayDpopSigner, signer),
      Layer.succeed(
        RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
        remoteAuthorization,
      ),
    ),
  );
  const originalGet = appAtomRegistry.get.bind(appAtomRegistry);
  const originalSubscribe = appAtomRegistry.subscribe.bind(appAtomRegistry);
  vi.spyOn(appAtomRegistry, "get").mockImplementation((atom) =>
    atom === connectionAtomRuntime ? (originalGet(testRuntime) as never) : originalGet(atom),
  );
  vi.spyOn(appAtomRegistry, "subscribe").mockImplementation((atom, listener, options) =>
    atom === connectionAtomRuntime
      ? originalSubscribe(testRuntime as never, listener, options)
      : originalSubscribe(atom, listener, options),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("buildVoiceApiConfig", () => {
  it("omits credentials when a bearer header authenticates, so the wildcard CORS preflight passes", async () => {
    fetchMock.mockResolvedValue(Response.json({ deepgramAvailable: true }));
    const config = buildVoiceApiConfig(
      makeConnection("http://127.0.0.1:3773/", { _tag: "Bearer", token: "desktop-token" }),
      "t3code://app",
    );
    expect(config).toEqual({
      baseUrl: "http://127.0.0.1:3773",
      headers: { authorization: "Bearer desktop-token" },
    });
    expect(isProofBoundMatterApiConfig(config)).toBe(false);

    await matterApiFetch(config, "/api/mattr/voice-assistant/tts-info");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://127.0.0.1:3773/api/mattr/voice-assistant/tts-info",
      {
        method: "GET",
        headers: { authorization: "Bearer desktop-token" },
        credentials: "omit",
      },
    );
  });

  it("sends cookies when the connection is cookie-authenticated on the page's own origin", async () => {
    fetchMock.mockResolvedValue(Response.json({ deepgramAvailable: false }));
    const config = buildVoiceApiConfig(makeConnection("", null), "https://mac.tailnet.ts.net/");
    expect(config).toEqual({
      baseUrl: "https://mac.tailnet.ts.net",
      headers: {},
    });
    expect(isProofBoundMatterApiConfig(config)).toBe(false);

    await matterApiFetch(config, "/api/mattr/voice-assistant/tts-info");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://mac.tailnet.ts.net/api/mattr/voice-assistant/tts-info",
      {
        method: "GET",
        headers: {},
        credentials: "include",
      },
    );
  });

  it("preserves DPoP proof binding instead of downgrading to bare Bearer", () => {
    const config = buildVoiceApiConfig(makeDpopPrepared(), "https://app.matter.test");
    expect(config).toEqual({
      baseUrl: "https://relay.example.test",
      headers: {},
    });
    expect(isProofBoundMatterApiConfig(config)).toBe(true);
  });

  it("sends DPoP-signed requests (never bare Bearer) for voice settings, preview, and transcribe", async () => {
    const api = buildVoiceApiConfig(makeDpopPrepared(), "https://app.matter.test");

    // 1. Voice settings: GET /tts-info
    fetchMock.mockResolvedValueOnce(
      Response.json({ deepgramAvailable: true, elevenlabsAvailable: true }),
    );
    await expect(fetchVoiceTtsInfo(api)).resolves.toEqual({
      deepgramAvailable: true,
      elevenlabsAvailable: true,
    });
    const [ttsInfoUrl, ttsInfoInit] = fetchMock.mock.calls[0]!;
    expect(ttsInfoUrl).toBe("https://relay.example.test/api/mattr/voice-assistant/tts-info");
    expect(readHeader(ttsInfoInit, "authorization")).toBe("DPoP dpop-access-token");
    expect(readHeader(ttsInfoInit, "dpop")).toBe("dpop-proof-1");

    // 2. Voice settings: POST /credentials
    fetchMock.mockResolvedValueOnce(
      Response.json({ deepgramAvailable: true, elevenlabsConfigured: true }),
    );
    await expect(postVoiceCredentials(api, { deepgramApiKey: "dg-secret" })).resolves.toEqual({
      ok: true,
      status: { deepgramAvailable: true, elevenlabsConfigured: true },
    });
    const [credUrl, credInit] = fetchMock.mock.calls[1]!;
    expect(credUrl).toBe("https://relay.example.test/api/mattr/voice-assistant/credentials");
    expect(credInit?.method).toBe("POST");
    expect(readHeader(credInit, "content-type")).toBe("application/json");
    expect(readHeader(credInit, "authorization")).toBe("DPoP dpop-access-token");
    expect(readHeader(credInit, "dpop")).toBe("dpop-proof-2");

    // 3. Voice settings: POST /config (TTS preference sync)
    fetchMock.mockResolvedValueOnce(Response.json({ ttsProvider: "elevenlabs" }));
    await expect(syncVoiceTtsPreferencesToServer(api)).resolves.toEqual({
      ttsProvider: "elevenlabs",
    });
    const [cfgUrl, cfgInit] = fetchMock.mock.calls[2]!;
    expect(cfgUrl).toBe("https://relay.example.test/api/mattr/voice-assistant/config");
    expect(cfgInit?.method).toBe("POST");
    expect(readHeader(cfgInit, "content-type")).toBe("application/json");
    expect(readHeader(cfgInit, "authorization")).toBe("DPoP dpop-access-token");
    expect(readHeader(cfgInit, "dpop")).toBe("dpop-proof-3");

    // 4. Voice preview: POST /speak
    fetchMock.mockResolvedValueOnce(
      new Response(new Uint8Array([9, 8, 7]), {
        status: 200,
        headers: { "Content-Type": "audio/mpeg" },
      }),
    );
    const previewBlob = await fetchVoicePreviewAudio(api, {
      text: "Preview clip",
      provider: "elevenlabs",
    });
    expect(previewBlob).toBeInstanceOf(Blob);
    const [speakUrl, speakInit] = fetchMock.mock.calls[3]!;
    expect(speakUrl).toBe("https://relay.example.test/api/mattr/voice-assistant/speak");
    expect(speakInit?.method).toBe("POST");
    expect(readHeader(speakInit, "content-type")).toBe("application/json");
    expect(readHeader(speakInit, "authorization")).toBe("DPoP dpop-access-token");
    expect(readHeader(speakInit, "dpop")).toBe("dpop-proof-4");

    // 5. Voice transcribe: POST /transcribe?language=en with Blob body
    const wavBlob = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: "audio/wav" });
    fetchMock.mockResolvedValueOnce(Response.json({ text: "  ship it  " }));
    await expect(transcribeVoiceWav(api, wavBlob, "en")).resolves.toBe("ship it");
    const [transcribeUrl, transcribeInit] = fetchMock.mock.calls[4]!;
    expect(transcribeUrl).toBe(
      "https://relay.example.test/api/mattr/voice-assistant/transcribe?language=en",
    );
    expect(transcribeInit?.method).toBe("POST");
    expect(transcribeInit?.body).toBe(wavBlob);
    expect(readHeader(transcribeInit, "content-type")).toBe("audio/wav");
    expect(readHeader(transcribeInit, "authorization")).toBe("DPoP dpop-access-token");
    expect(readHeader(transcribeInit, "dpop")).toBe("dpop-proof-5");

    expect(proofs).toEqual([
      {
        method: "GET",
        url: "https://relay.example.test/api/mattr/voice-assistant/tts-info",
        accessToken: "dpop-access-token",
      },
      {
        method: "POST",
        url: "https://relay.example.test/api/mattr/voice-assistant/credentials",
        accessToken: "dpop-access-token",
      },
      {
        method: "POST",
        url: "https://relay.example.test/api/mattr/voice-assistant/config",
        accessToken: "dpop-access-token",
      },
      {
        method: "POST",
        url: "https://relay.example.test/api/mattr/voice-assistant/speak",
        accessToken: "dpop-access-token",
      },
      {
        method: "POST",
        url: "https://relay.example.test/api/mattr/voice-assistant/transcribe?language=en",
        accessToken: "dpop-access-token",
      },
    ]);
  });

  it("signs Flux WebSocket ticket requests with DPoP on remote connections", async () => {
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    });
    const api = buildVoiceApiConfig(makeDpopPrepared(), "https://app.matter.test");
    fetchMock.mockResolvedValueOnce(Response.json({ ticket: "dpop-ws-ticket" }));
    const constructedUrls: string[] = [];

    class MockClosedWebSocket {
      binaryType = "arraybuffer";
      readyState = 0;
      onopen: (() => void) | null = null;
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: ((event: { code: number; reason: string }) => void) | null = null;

      constructor(url: string) {
        constructedUrls.push(url);
        queueMicrotask(() => {
          this.readyState = 3;
          this.onclose?.({ code: 4401, reason: "deepgram_not_configured" });
        });
      }

      send(): void {}
      close(): void {
        this.readyState = 3;
      }
    }

    const capture = createDeepgramFluxCapture({
      getApiConfig: () => api,
      webSocketImpl: MockClosedWebSocket as unknown as typeof WebSocket,
      onLevel: () => undefined,
      onSpeechStart: () => undefined,
      onLiveTranscript: () => undefined,
      onFinalTranscript: () => undefined,
      onFallbackToVad: () => undefined,
      onError: () => undefined,
    });
    await capture.start();

    expect(constructedUrls).toEqual([
      "wss://relay.example.test/api/mattr/voice-assistant/flux?endpointPreset=balanced&wsTicket=dpop-ws-ticket",
    ]);
    const [ticketUrl, ticketInit] = fetchMock.mock.calls[0]!;
    expect(ticketUrl).toBe("https://relay.example.test/api/auth/websocket-ticket/media");
    expect(ticketInit?.method).toBe("POST");
    expect(readHeader(ticketInit, "authorization")).toBe("DPoP dpop-access-token");
    expect(readHeader(ticketInit, "dpop")).toBe("dpop-proof-1");
  });

  it("signs MatterBotTalk TTS requests with DPoP when a remote MatterApiConfig is registered on the relay", async () => {
    const botHostConfig = matterApiConfigFor(makeDpopPrepared("https://relay.example.test/"));
    expect(botHostConfig.headers).toEqual({});
    expect(isProofBoundMatterApiConfig(botHostConfig)).toBe(true);

    const unregister = registerVoiceThreadRelay("remote-mac", "bot-main-thread", {
      name: "Scout",
      blocked: null,
      voice: "EXAVITQu4vr4xnSDxMaL",
      voiceNote: null,
      apiConfig: botHostConfig,
      waiting: () => null,
      waitingIds: () => [],
      watchWaiting: () => () => undefined,
      openChat: () => undefined,
      send: async () => ({ outcome: Promise.resolve(null) }),
    });
    try {
      const relay = voiceThreadRelay({
        environmentId: "remote-mac",
        threadId: "bot-main-thread",
      });
      expect(relay?.apiConfig).toBe(botHostConfig);

      fetchMock.mockResolvedValueOnce(
        new Response(new Uint8Array(), {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        }),
      );
      const tts = createVoiceTtsPlayer({
        getApiConfig: () => relay!.apiConfig!,
        onOutputLevel: () => undefined,
      });
      await tts.speak({
        text: "Hello from remote bot.",
        provider: "elevenlabs",
        voice: "EXAVITQu4vr4xnSDxMaL",
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [speakUrl, speakInit] = fetchMock.mock.calls[0]!;
      expect(speakUrl).toBe("https://relay.example.test/api/mattr/voice-assistant/speak");
      expect(speakInit?.method).toBe("POST");
      expect(readHeader(speakInit, "content-type")).toBe("application/json");
      expect(readHeader(speakInit, "authorization")).toBe("DPoP dpop-access-token");
      expect(readHeader(speakInit, "dpop")).toBe("dpop-proof-1");
      expect(speakInit?.credentials).toBeUndefined();
    } finally {
      unregister();
    }
  });
});
