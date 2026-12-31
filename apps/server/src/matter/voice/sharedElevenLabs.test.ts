import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { MATTER_READ_ALOUD_VOICE } from "@t3tools/contracts/readAloud";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { expect, vi } from "vite-plus/test";

import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as SecretResolverLayer from "../../secrets/SecretResolver.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as CloudSpeech from "../../speech/CloudSpeech.ts";
import * as VoiceTtsService from "../../voiceAssistant/VoiceTtsService.ts";
import * as SharedElevenLabs from "./sharedElevenLabs.ts";

const VOICE = "EXAVITQu4vr4xnSDxMaL";

const layerTest = CloudSpeech.layer.pipe(
  Layer.provide(SharedElevenLabs.layer),
  Layer.provideMerge(VoiceTtsService.layer),
  Layer.provide(SecretResolverLayer.layer),
  Layer.provide(ProcessRunner.layer),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "matter-shared-voice-" })),
  Layer.provide(NodeCrypto.layerSecureRandom),
  Layer.provideMerge(ServerSettings.ServerSettingsService.layerTest()),
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(NodeServices.layer),
);

it.effect("keeps two saved ElevenLabs keys working until one changes, then shares it", () => {
  const upstream = vi.fn<typeof fetch>(async () => new Response(""));
  return Effect.gen(function* () {
    const speech = yield* CloudSpeech.CloudSpeech;
    const voice = yield* VoiceTtsService.VoiceTtsService;
    const settings = yield* ServerSettings.ServerSettingsService;
    const readAloud = Effect.gen(function* () {
      yield* speech
        .stream("elevenlabs", {
          text: "Read this.",
          model: "",
          voice: MATTER_READ_ALOUD_VOICE,
          speed: 1,
          language: "en",
        })
        .pipe(Stream.runDrain, Effect.ignore);
      const [url, init] = upstream.mock.calls.at(-1)!;
      return { url: String(url), key: new Headers(init?.headers).get("xi-api-key") };
    });

    // Only Voice Mode has a key, so read aloud speaks with it, in the voice picked for both.
    yield* voice.saveCredentials({ elevenlabsApiKey: "voice-mode-key" });
    yield* voice.saveTtsPreferences({ elevenlabsVoice: VOICE });
    expect((yield* speech.configured()).elevenlabs).toBe(true);
    const spoken = yield* readAloud;
    expect(spoken.key).toBe("voice-mode-key");
    expect(spoken.url).toContain(`/text-to-speech/${VOICE}/`);

    yield* settings.updateSettings({ cloudSpeechCredentials: { elevenlabs: "speech-key" } });
    expect((yield* voice.getAvailableTtsInfo).elevenlabsKeysDiffer).toBe(true);
    expect((yield* readAloud).key).toBe("speech-key");
    expect(yield* voice.resolveElevenLabsApiKey()).toBe("voice-mode-key");

    yield* speech.setKey("elevenlabs", Redacted.make("new-key"));
    expect((yield* voice.getAvailableTtsInfo).elevenlabsKeysDiffer).toBe(false);
    expect((yield* readAloud).key).toBe("new-key");
    expect(yield* voice.resolveElevenLabsApiKey()).toBe("new-key");

    yield* speech.setKey("elevenlabs", null);
    expect((yield* speech.configured()).elevenlabs).toBe(false);
    expect(yield* voice.resolveElevenLabsApiKey()).toBe(null);
  }).pipe(Effect.provide(layerTest), Effect.provideService(FetchHttpClient.Fetch, upstream));
});
