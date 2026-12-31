import type { ArtifactRevision } from "@t3tools/shared/matterArtifactReader";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as FileSystem from "effect/FileSystem";
import * as Function from "effect/Function";
import * as Path from "effect/Path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as ServerConfig from "../../config.ts";
import { MatterBotError } from "../bots/MatterBotStore.ts";
import * as HostedPages from "./HostedPages.ts";
import { renderReaderPage } from "./readerPage.ts";
import { makeShareOrigin } from "./shareUrls.ts";

type Snapshot = {
  keys: ReadonlyArray<string>;
  revision: ArtifactRevision;
  expiresAt: string | null;
};

export const chatKey = ({ slug, token }: { slug: string | null; token: string }) =>
  slug ? `slug/${slug}` : `t/${token}`;
export const botKey = (slug: string | undefined, token: string) =>
  slug ? `slug/${slug}` : `bot/${token}`;

export class ArtifactSharePublisher extends Context.Service<
  ArtifactSharePublisher,
  {
    readonly publish: (snapshot: Snapshot) => Effect.Effect<boolean, MatterBotError>;
    readonly unpublish: (keys: ReadonlyArray<string>) => Effect.Effect<void, MatterBotError>;
    /** Whether links are copied to a share domain now. */
    readonly configured: Effect.Effect<boolean, MatterBotError>;
    /** Matter's page host, in a build that has one. Its keys go through `publish` and `unpublish` too. */
    readonly hosted: HostedPages.HostedPages["Service"] | null;
    /** The key of a page on Matter's page host: the previous one while name and account stay. */
    readonly claimHosted: (
      name: string | null,
      previous: string | null,
    ) => Effect.Effect<string, MatterBotError>;
    readonly serialize: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  }
>()("t3/matter/artifacts/ArtifactSharePublisher") {}

const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const noHost = Effect.fail(new MatterBotError({ reason: "share_unreachable" }));
const environmentSecret = () => process.env.MATTER_ARTIFACT_PUBLISH_SECRET?.trim();

async function sendRequest(
  request: typeof globalThis.fetch,
  destination: { url: string; secret: string },
  method: string,
  body: unknown,
) {
  const response = await request(destination.url, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${destination.secret}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  await response.body?.cancel().catch(() => undefined);
  return response;
}
const make = Effect.gen(function* () {
  const origin = yield* makeShareOrigin;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Share mutations span HTTP and SQLite. Serialize them across both slug owners without holding a transaction.
  const lock = yield* Semaphore.make(1);
  const pages = Option.getOrNull(yield* Effect.serviceOption(HostedPages.HostedPages));
  const hosted = pages?.origin ? pages : null;
  const target = Effect.gen(function* () {
    const domain = yield* origin;
    if (!domain) return null;
    const secret =
      environmentSecret() ||
      (yield* fs
        .readFileString(path.join(config.stateDir, "secrets", "artifact-publish-secret"))
        .pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "NotFound",
            () => Effect.succeed(""),
          ),
          Effect.mapError(storage),
        )).trim();
    return secret ? { url: `${domain}/_matter/publish`, secret } : null;
  });
  const send = Effect.fn("ArtifactSharePublisher.send")(function* (
    method: "POST" | "DELETE",
    keys: ReadonlyArray<string>,
    snapshot?: Snapshot,
  ) {
    const destination = yield* target;
    if (!destination) return false;
    const body = snapshot
      ? { keys, ...(yield* renderReaderPage(snapshot.revision)), expiresAt: snapshot.expiresAt }
      : { keys };
    const request = yield* FetchHttpClient.Fetch;
    const response = yield* Effect.tryPromise({
      try: () => sendRequest(request, destination, method, body),
      catch: storage,
    });
    if (!response.ok) return yield* storage({ method, status: response.status });
    return true;
  });
  const publish = Effect.fn("ArtifactSharePublisher.publish")(function* (snapshot: Snapshot) {
    const [key] = snapshot.keys;
    if (!HostedPages.isHostedKey(key)) return yield* send("POST", snapshot.keys, snapshot);
    if (!hosted) return yield* noHost;
    yield* hosted.publish(key, snapshot.revision, snapshot.expiresAt);
    return true;
  });
  const unpublish = Effect.fn("ArtifactSharePublisher.unpublish")(function* (
    keys: ReadonlyArray<string>,
  ) {
    const unique = [...new Set(keys.filter((key) => key.trim()))];
    const own = unique.filter((key) => !HostedPages.isHostedKey(key));
    if (own.length) yield* send("DELETE", own);
    for (const key of unique.filter(HostedPages.isHostedKey)) {
      if (!pages) return yield* noHost;
      yield* pages.end(key);
    }
  });
  return ArtifactSharePublisher.of({
    publish,
    unpublish,
    configured: Effect.map(target, (destination) => destination !== null),
    hosted,
    claimHosted: hosted?.claim ?? Effect.fn("ArtifactSharePublisher.claimHosted")(() => noHost),
    serialize: lock.withPermit,
  });
});
export const layer = Layer.effect(ArtifactSharePublisher, make);

export const optional = Effect.map(
  Effect.serviceOption(ArtifactSharePublisher),
  Option.getOrElse(() =>
    ArtifactSharePublisher.of({
      publish: Effect.fn("ArtifactSharePublisher.publish")(() => Effect.succeed(false)),
      unpublish: Effect.fn("ArtifactSharePublisher.unpublish")(() => Effect.void),
      configured: Effect.succeed(false),
      hosted: null,
      claimHosted: Effect.fn("ArtifactSharePublisher.claimHosted")(() => noHost),
      serialize: Function.identity,
    }),
  ),
);

export const replace = Effect.fn("ArtifactSharePublisher.replace")(function* <A, E, R>(
  publisher: ArtifactSharePublisher["Service"],
  previous: string | null,
  claimed: string,
  revision: ArtifactRevision,
  expiresAt: string | null,
  commit: (key: string, published: boolean) => Effect.Effect<A, E, R>,
) {
  const put = (key: string) =>
    Effect.map(publisher.publish({ keys: [key], revision, expiresAt }), (published) => ({
      key,
      published,
    }));
  const { key, published } = yield* put(claimed).pipe(
    // The address was ended from another computer and is spent, so the link moves to a new one.
    Effect.catchIf(
      ({ reason }) => reason === "share_ended",
      () => {
        const name = HostedPages.decodeHostedKey(claimed)?.name ?? null;
        return Effect.flatMap(publisher.claimHosted(name, null), put);
      },
    ),
  );
  const cleanup = (obsolete: string) =>
    publisher
      .unpublish([obsolete])
      .pipe(Effect.catch(() => Effect.logWarning("Failed to remove an obsolete artifact share")));
  const result = yield* commit(key, published).pipe(
    Effect.onError(() => (published && previous !== key ? cleanup(key) : Effect.void)),
  );
  if (previous && previous !== key && (published || HostedPages.isHostedKey(previous)))
    yield* cleanup(previous);
  return { key, result };
});

/** Uploads an edit. False when the page was ended from elsewhere, so there is no link any more. */
export const republish = (publisher: ArtifactSharePublisher["Service"], snapshot: Snapshot) =>
  publisher.publish(snapshot).pipe(
    Effect.as(true),
    Effect.catchIf(
      ({ reason }) => reason === "share_ended",
      () => Effect.succeed(false),
    ),
  );
