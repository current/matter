import { SHARE_ERASE_TYP, SHARE_TOKEN_TYP } from "@t3tools/shared/matterShareHost";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

import * as CloudMintSigner from "../auth/CloudMintSigner.ts";
import * as RelayConfiguration from "../Config.ts";

const TOKEN_LIFETIME = { minutes: 5 } as const;

class SharePagesNotConfigured extends Schema.TaggedError<SharePagesNotConfigured>()(
  "SharePagesNotConfigured",
  {},
) {}

const sign = Effect.fn("relay.share_pages.sign")(function* (
  typ: string,
  audience: string,
  claims: Readonly<Record<string, string>>,
) {
  const signer = yield* CloudMintSigner.CloudMintSigner;
  const { relayIssuer } = yield* RelayConfiguration.RelayConfiguration;
  const now = yield* DateTime.now;
  const expiresAt = DateTime.add(now, TOKEN_LIFETIME);
  const seconds = (at: DateTime.DateTime) => Math.floor(at.epochMilliseconds / 1_000);
  const token = yield* signer.sign({
    typ,
    payload: {
      iss: relayIssuer,
      aud: audience,
      iat: seconds(now),
      exp: seconds(expiresAt),
      ...claims,
    },
  });
  return { token, expiresAt: DateTime.formatIso(expiresAt) };
});

/** Vouches to the page host for one computer of one account. It names the key that must sign each request. */
export const mintToken = Effect.fn("relay.share_pages.mint_token")(function* (input: {
  readonly userId: string;
  readonly environmentId: string;
  readonly environmentPublicKey: string;
}) {
  const { shareOrigin } = yield* RelayConfiguration.RelayConfiguration;
  if (!shareOrigin) return yield* new SharePagesNotConfigured();
  return yield* sign(SHARE_TOKEN_TYP, shareOrigin, {
    sub: input.userId,
    env: input.environmentId,
    key: input.environmentPublicKey,
  });
});

/** Deletes every page a deleted account shared. Safe to repeat. */
export const erase = Effect.fn("relay.share_pages.erase")(function* (userId: string) {
  const { shareOrigin } = yield* RelayConfiguration.RelayConfiguration;
  if (!shareOrigin) return;
  const { token } = yield* sign(SHARE_ERASE_TYP, shareOrigin, { sub: userId });
  yield* HttpClientRequest.delete(`${shareOrigin}/v1/account`).pipe(
    HttpClientRequest.bearerToken(token),
    HttpClient.execute,
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.scoped,
    Effect.timeout("20 seconds"),
  );
});
