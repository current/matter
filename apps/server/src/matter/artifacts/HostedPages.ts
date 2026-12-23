import { type ArtifactRevision, prepareSourcePage } from "@t3tools/shared/matterArtifactReader";
import { encodeHostedPage, HOSTED_PAGE_MAX_BYTES } from "@t3tools/shared/matterHostedPage";
import {
  type HostedPage,
  type HostedPageRefusal,
  hostedPagePath,
  makeHostedPageId,
  SHARE_PAGE_KEY_HEADER,
  SHARE_PROOF_HEADER,
  SHARE_PROOF_SECONDS,
  SHARE_PROOF_TYP,
} from "@t3tools/shared/matterShareHost";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { base64UrlEncode } from "../../auth/utils.ts";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import {
  CLOUD_LINK_REVOKED,
  CLOUD_LINKED_USER_ID,
  readRelayConnection,
} from "../../cloud/config.ts";
import * as EnvironmentKeys from "../../cloud/environmentKeys.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { makeRelayEnvironmentClient } from "../../relay/relayEnvironmentClient.ts";
import { MatterBotError } from "../bots/MatterBotStore.ts";
import * as StateFile from "../stateFile.ts";
import { prepareWithin } from "./readerPage.ts";
import { shareHostOrigin } from "./shareHostOrigin.ts";

/**
 * A page on Matter's page host (infra/share), as a share row keeps it in `publish_key`: enough to
 * show its address and to end it later, signed in or not.
 */
export interface HostedKey {
  readonly origin: string;
  readonly account: string;
  readonly id: string;
  readonly secret: string;
  readonly name: string | null;
}
const PREFIX = "hosted|";
export const isHostedKey = (key: string | null | undefined): key is string =>
  key?.startsWith(PREFIX) === true;
const encodeKey = ({ origin, account, id, secret, name }: HostedKey) =>
  `${PREFIX}${[origin, account, id, secret, name ?? ""].join("|")}`;
export function decodeHostedKey(key: string | null | undefined): HostedKey | null {
  if (!isHostedKey(key)) return null;
  const [origin = "", account = "", id = "", secret = "", name = ""] = key
    .slice(PREFIX.length)
    .split("|");
  return { origin, account, id, secret, name: name || null };
}
export const hostedUrl = ({ origin, id, name }: HostedKey) => origin + hostedPagePath(id, name);

const TIMEOUT = "20 seconds";
// A page with sound or video is several megabytes, and home connections send slowly.
const UPLOAD_TIMEOUT = "1 minute";
// A publish that timed out may still arrive. Its page is only taken down once that is over.
const UNSURE = { minutes: 5 } as const;

const Upload = Schema.Struct({
  key: Schema.String,
  /** When a first upload began; gone once the host confirmed it. */
  since: Schema.NullOr(Schema.String),
});
const decodeUpload = Schema.decodeUnknownSync(Upload);
const decodeUploads = Schema.decodeUnknownSync(Schema.Array(Upload));
const Refused = Schema.Struct({ error: Schema.String });
const Pages = Schema.Struct({
  pages: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.NullOr(Schema.String),
      title: Schema.String,
      environmentId: Schema.String,
      version: Schema.Number,
      updatedAt: Schema.String,
      expiresAt: Schema.NullOr(Schema.String),
    }),
  ),
});

const refusals: Partial<Record<HostedPageRefusal, MatterBotError["reason"]>> = {
  sign_in: "share_sign_in",
  not_yours: "share_sign_in",
  full: "share_full",
  too_often: "share_too_often",
  too_large: "limit",
  stale: "conflict",
  ended: "share_ended",
  disabled: "share_disabled",
};
const refusedAs = (error: string) =>
  Object.hasOwn(refusals, error) ? refusals[error as HostedPageRefusal] : undefined;
const failure = (reason: MatterBotError["reason"], cause?: unknown) =>
  new MatterBotError({ reason, cause });
const storage = (cause: unknown) => failure("storage", cause);
// Whoever has a page's address can open it, and a failed request carries it. Traces and logs keep
// what a failure was caused by, so that only ever says what kind it was.
const unreachable = (kind: string) => failure("share_unreachable", kind);

/** Replaced in tests, which run a page host of their own. */
export const ShareHostOrigin = Context.Reference<string | null>("t3/matter/ShareHostOrigin", {
  defaultValue: () => shareHostOrigin,
});

const make = Effect.gen(function* () {
  const origin = yield* ShareHostOrigin;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const signingKey = yield* EnvironmentKeys.EnvironmentSigningKey;
  const httpClient = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;

  // Every page this computer put up and hasn't seen end, so none is forgotten when a request fails
  // halfway, a chat's rows go, or the computer stops. Callers hold the share lock.
  const file = yield* StateFile.make<ReadonlyArray<typeof Upload.Type>>({
    filePath: path.join(stateDir, "matter-hosted-pages.json"),
    empty: [],
    decode: ({ pages }) => decodeUploads(pages),
    entries: { key: "pages", decode: decodeUpload },
  });
  const uploads = file.read.pipe(Effect.mapError(storage));
  const saveUploads = (pages: ReadonlyArray<typeof Upload.Type>) =>
    file
      .write(`${JSON.stringify({ version: 1, pages }, null, 2)}\n`)
      .pipe(Effect.mapError(storage));
  const forget = Effect.fnUntraced(function* (key: string) {
    const saved = yield* uploads;
    if (saved.some((upload) => upload.key === key))
      yield* saveUploads(saved.filter((upload) => upload.key !== key));
  });

  /** The Matter account this computer is linked to; null when signed out. */
  const account = Effect.gen(function* () {
    const connection = yield* readRelayConnection.pipe(
      Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
    );
    const [user, revoked] = yield* Effect.all([
      secrets.get(CLOUD_LINKED_USER_ID),
      secrets.get(CLOUD_LINK_REVOKED),
    ]).pipe(Effect.mapError(storage));
    if (!connection || Option.isNone(user) || Option.isSome(revoked)) return null;
    return { id: new TextDecoder().decode(user.value), connection };
  });

  let token: { value: string; until: number; account: string; credential: string } | null = null;
  const currentToken = Effect.gen(function* () {
    const linked = yield* account;
    if (!linked) return yield* failure("share_sign_in");
    const { id, connection } = linked;
    const now = (yield* DateTime.now).epochMilliseconds;
    if (
      token?.account === id &&
      token.credential === connection.environmentCredential &&
      token.until > now
    )
      return token;
    const client = yield* makeRelayEnvironmentClient(connection).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
    );
    const minted = yield* client.server
      .shareToken({
        params: { environmentId: yield* environment.getEnvironmentId },
        payload: { cloudUserId: id },
      })
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.timeout(TIMEOUT),
        Effect.mapError((cause) =>
          "_tag" in cause && cause._tag === "RelayAuthInvalidError"
            ? failure("share_sign_in", cause)
            : unreachable("no token from the relay"),
        ),
      );
    token = {
      value: minted.token,
      until: Date.parse(minted.expiresAt) - 60_000,
      account: id,
      credential: connection.environmentCredential,
    };
    return token;
  });

  const send = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
    const isUpload = request.method === "PUT";
    const response = yield* httpClient.execute(request).pipe(
      Effect.filterOrElse(
        ({ status }) => status < 300,
        (response) =>
          HttpClientResponse.schemaBodyJson(Refused)(response).pipe(
            Effect.flatMap(({ error }) => Effect.fail({ refusal: error })),
          ),
      ),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout(isUpload ? UPLOAD_TIMEOUT : TIMEOUT),
      Effect.withTracerEnabled(false),
      Effect.catch((cause) => {
        if (!("refusal" in cause)) return Effect.fail(unreachable(cause._tag));
        if (cause.refusal === "sign_in") token = null;
        const reason = refusedAs(cause.refusal);
        return Effect.fail(reason ? failure(reason) : unreachable("refused"));
      }),
    );
    return response;
  });

  /** One request as this computer's account, signed for exactly this method, path and body. */
  const signed = Effect.fnUntraced(function* (
    method: "GET" | "PUT" | "DELETE",
    target: string,
    owner: string | null,
    body = new Uint8Array(),
  ) {
    const caller = yield* currentToken;
    if (!origin || (owner !== null && caller.account !== owner))
      return yield* failure("share_sign_in");
    const hash = (value: Uint8Array) =>
      digest
        .digest(Digest.sha256, value)
        .pipe(Effect.map(base64UrlEncode), Effect.mapError(storage));
    const iat = Math.floor((yield* DateTime.now).epochMilliseconds / 1_000);
    const proof = yield* signingKey
      .sign({
        typ: SHARE_PROOF_TYP,
        payload: {
          iss: yield* environment.getEnvironmentId,
          aud: origin,
          htm: method,
          htu: target,
          ath: yield* hash(Buffer.from(caller.value)),
          bdh: yield* hash(body),
          iat,
          exp: iat + SHARE_PROOF_SECONDS,
          jti: base64UrlEncode(yield* random.randomBytes(16)),
        },
      })
      .pipe(Effect.mapError(storage));
    const request = HttpClientRequest.make(method)(origin + target).pipe(
      HttpClientRequest.bearerToken(caller.value),
      HttpClientRequest.setHeader(SHARE_PROOF_HEADER, proof),
      body.length ? HttpClientRequest.bodyUint8Array(body) : (same) => same,
    );
    return yield* send(request);
  }, Effect.scoped);

  /** The address a share gets. One that keeps its account and name keeps its address. */
  const claim = Effect.fn("HostedPages.claim")(function* (
    name: string | null,
    previous: string | null,
  ) {
    const linked = origin ? yield* account : null;
    if (!origin || !linked) return yield* failure("share_sign_in");
    const kept = decodeHostedKey(previous);
    // Replacing a link without a name retires its address, as it does for a link from here.
    if (name && kept?.origin === origin && kept.account === linked.id && kept.name === name)
      return encodeKey(kept);
    return encodeKey({
      origin,
      account: linked.id,
      id: makeHostedPageId(),
      secret: base64UrlEncode(yield* random.randomBytes(32)),
      name,
    });
  });

  const publish = Effect.fn("HostedPages.publish")(function* (
    encoded: string,
    revision: ArtifactRevision,
    expiresAt: string | null,
  ) {
    const key = decodeHostedKey(encoded);
    if (!key || key.origin !== origin) return yield* unreachable("another page host");
    const { id, account: owner, secret, name } = key;
    const saved = yield* uploads;
    const isNew = !saved.some((upload) => upload.key === encoded);
    if (isNew) {
      // Signed out is known before anything is noted or sent.
      yield* currentToken;
      const since = DateTime.formatIso(yield* DateTime.now);
      yield* saveUploads([...saved, { key: encoded, since }]);
    }
    const meta = { name, expiresAt, key: secret };
    const whole = encodeHostedPage(yield* Effect.promise(() => prepareWithin(revision)), meta);
    const body =
      whole.length > HOSTED_PAGE_MAX_BYTES
        ? encodeHostedPage(prepareSourcePage(revision), meta)
        : whole;
    yield* signed("PUT", `/v1/pages/${id}`, owner, body).pipe(
      // Only an answer from the host says that no page is up.
      Effect.tapError(({ reason }) =>
        reason === "share_ended" || (isNew && reason !== "share_unreachable")
          ? forget(encoded)
          : Effect.void,
      ),
    );
    if (isNew) yield* saveUploads([...saved, { key: encoded, since: null }]);
  });

  const takeDown = ({ origin, id, secret }: HostedKey) =>
    HttpClientRequest.delete(`${origin}/v1/pages/${id}`).pipe(
      HttpClientRequest.setHeader(SHARE_PAGE_KEY_HEADER, secret),
      send,
      Effect.scoped,
    );
  /** Ends a page for good. Works signed out, and again on one that is already gone. */
  const end = Effect.fn("HostedPages.end")(function* (encoded: string) {
    const key = decodeHostedKey(encoded);
    if (!key) return;
    yield* takeDown(key);
    yield* forget(encoded);
  });

  /** Ends every page no live link names any more. Fails when any is left, and is asked again. */
  const endUnlinked = Effect.fn("HostedPages.endUnlinked")(function* (linked: ReadonlySet<string>) {
    const settled = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, UNSURE));
    const saved = yield* uploads;
    const due = saved.filter(
      ({ key, since }) => !linked.has(key) && (since === null || since < settled),
    );
    if (!due.length) return;
    const [ended, failures] = yield* Effect.partition(
      due,
      (upload) => {
        const key = decodeHostedKey(upload.key);
        return Effect.as(key ? takeDown(key) : Effect.void, upload);
      },
      { concurrency: 8 },
    );
    const gone = new Set(ended);
    if (gone.size) yield* saveUploads(saved.filter((upload) => !gone.has(upload)));
    if (failures[0]) return yield* failures[0];
  });

  const isSignedIn = Effect.map(account, (linked) => linked !== null);

  /** Everything the account shares from any computer, or null when signed out. */
  const list = Effect.fn("HostedPages.list")(function* () {
    if (!origin || !(yield* account)) return null;
    const response = yield* signed("GET", "/v1/pages", null);
    const { pages } = yield* HttpClientResponse.schemaBodyJson(Pages)(response).pipe(
      Effect.mapError(() => unreachable("not a list of pages")),
    );
    const here = yield* environment.getEnvironmentId;
    return pages.map((page: HostedPage) => ({
      ...page,
      url: origin + hostedPagePath(page.id, page.name),
      isHere: page.environmentId === here,
    }));
  });
  const endById = Effect.fn("HostedPages.endById")((id: string) =>
    signed("DELETE", `/v1/pages/${id}`, null).pipe(Effect.asVoid),
  );
  const endAll = Effect.fn("HostedPages.endAll")(() =>
    signed("DELETE", "/v1/pages", null).pipe(Effect.asVoid),
  );
  return { origin, isSignedIn, claim, publish, end, endUnlinked, list, endById, endAll };
});

export class HostedPages extends Context.Service<HostedPages, Effect.Success<typeof make>>()(
  "t3/matter/artifacts/HostedPages",
) {}
export const layer = Layer.effect(HostedPages, make).pipe(
  Layer.provide(EnvironmentKeys.layer),
  Layer.provide(ServerSecretStore.layer),
);
