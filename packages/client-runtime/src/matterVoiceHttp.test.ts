import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import * as RemoteEnvironmentAuthorization from "./authorization/service.ts";
import { RelayConnectionTarget, type PreparedConnection } from "./connection/model.ts";
import { executeMatterEnvironmentRequest } from "./matterVoiceHttp.ts";
import * as ManagedRelay from "./relay/managedRelay.ts";
import * as RpcHttp from "./rpc/http.ts";

const TARGET = new RelayConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Remote Mac",
});
const PREPARED: PreparedConnection = {
  environmentId: TARGET.environmentId,
  label: TARGET.label,
  httpBaseUrl: "https://previous.example.test",
  socketUrl: "wss://previous.example.test/ws",
  httpAuthorization: { _tag: "Dpop", accessToken: "expired-token", expiresAtEpochMs: 0 },
  target: TARGET,
};
const PATH = "/api/mattr/phone/calls/call-1/recording";

/** A relay that hands out a current token, then a renewed one once that is rejected. */
function harness() {
  const proofs: Array<ManagedRelay.ManagedRelayDpopProofInput> = [];
  const sent: Array<{
    readonly url: string;
    readonly authorization?: string;
    readonly dpop?: string;
  }> = [];
  const remoteAuthorization = RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization.of({
    authorizeBearer: () => Effect.die("Unexpected bearer connection preparation."),
    authorizeDpop: () => Effect.die("HTTP requests must not prepare a WebSocket connection."),
    authorizeDirectDpop: () => Effect.die("HTTP requests must not prepare a WebSocket connection."),
    authorizeDirectDpopHttp: () => Effect.die("Unexpected direct DPoP authorization."),
    authorizeDpopHttp: (input) =>
      Effect.succeed({
        environmentId: TARGET.environmentId,
        label: TARGET.label,
        httpBaseUrl: "https://current.example.test",
        httpAuthorization: {
          _tag: "Dpop" as const,
          accessToken: input.rejectedAccessToken === undefined ? "current-token" : "renewed-token",
          expiresAtEpochMs: 3_600_000,
        },
      }),
    rememberCheckedDescriptor: () => Effect.void,
    renewDpopBeforeExpiry: () => Effect.die("HTTP requests must not renew a socket's token."),
  });
  const signer = ManagedRelay.ManagedRelayDpopSigner.of({
    thumbprint: Effect.succeed("test-thumbprint"),
    createProof: (input) =>
      Effect.sync(() => {
        proofs.push(input);
        return `proof-${proofs.length}`;
      }),
  });
  const run = (reply: (attempt: number) => Response) =>
    executeMatterEnvironmentRequest<Response, never>({
      prepared: PREPARED,
      method: "GET",
      path: PATH,
      timeoutMs: 5_000,
      isUnauthorizedResponse: (response) => response.status === 401,
      send: ({ url, headers }) =>
        Effect.sync(() => {
          sent.push({ url, ...headers });
          return reply(sent.length);
        }),
    }).pipe(
      Effect.provideService(ManagedRelay.ManagedRelayDpopSigner, signer),
      Effect.provideService(
        RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
        remoteAuthorization,
      ),
      Effect.provide(RpcHttp.layerRemoteHttpClient(fetch)),
    );
  return { proofs, sent, run };
}

describe("executeMatterEnvironmentRequest", () => {
  it.effect("signs a proof-bound token for the Matter route it asks, never as a Bearer", () =>
    Effect.gen(function* () {
      const { proofs, sent, run } = harness();
      const response = yield* run(() => new Response("RIFF", { status: 200 }));
      expect(response.status).toBe(200);
      // The relay's current origin and token, and a proof for exactly this method and URL.
      const url = `https://current.example.test${PATH}`;
      expect(sent).toEqual([{ url, authorization: "DPoP current-token", dpop: "proof-1" }]);
      expect(proofs).toEqual([{ method: "GET", url, accessToken: "current-token" }]);
    }),
  );

  it.effect("renews a token the machine rejects once, and asks again", () =>
    Effect.gen(function* () {
      const { sent, run } = harness();
      const response = yield* run((attempt) =>
        attempt === 1 ? new Response(null, { status: 401 }) : new Response("RIFF"),
      );
      expect(response.status).toBe(200);
      expect(sent.map((request) => request.authorization)).toEqual([
        "DPoP current-token",
        "DPoP renewed-token",
      ]);
    }),
  );
});
