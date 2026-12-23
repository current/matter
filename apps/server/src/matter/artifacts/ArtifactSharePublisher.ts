import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as FileSystem from "effect/FileSystem";
import { identity } from "effect/Function";
import * as Path from "effect/Path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import * as ServerConfig from "../../config.ts";
import { MatterBotError } from "../bots/MatterBotStore.ts";
import { renderReaderPage, type Revision } from "../bots/artifacts/artifactReader.ts";
import { makeShareOrigin } from "./shareUrls.ts";

type Snapshot = {
  keys: ReadonlyArray<string>;
  revision: Revision;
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
    readonly serialize: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  }
>()("t3/matter/artifacts/ArtifactSharePublisher") {}

const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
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
  const render = yield* renderReaderPage;
  // Share mutations span HTTP and SQLite. Serialize them across both slug owners without holding a transaction.
  const lock = yield* Semaphore.make(1);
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
      ? { keys, ...render(snapshot.revision), expiresAt: snapshot.expiresAt }
      : { keys };
    const request = yield* FetchHttpClient.Fetch;
    const response = yield* Effect.tryPromise({
      try: () => sendRequest(request, destination, method, body),
      catch: storage,
    });
    if (!response.ok) return yield* storage({ method, status: response.status });
    return true;
  });
  const publish = Effect.fn("ArtifactSharePublisher.publish")((snapshot: Snapshot) =>
    send("POST", snapshot.keys, snapshot),
  );
  const unpublish = Effect.fn("ArtifactSharePublisher.unpublish")(function* (
    keys: ReadonlyArray<string>,
  ) {
    const unique = [...new Set(keys.filter((key) => key.trim()))];
    if (unique.length) yield* send("DELETE", unique);
  });
  return ArtifactSharePublisher.of({
    publish,
    unpublish,
    configured: Effect.map(target, (destination) => destination !== null),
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
      serialize: identity,
    }),
  ),
);

export const replace = Effect.fn("ArtifactSharePublisher.replace")(function* <A, E, R>(
  publisher: ArtifactSharePublisher["Service"],
  previous: string | null,
  key: string,
  revision: Revision,
  expiresAt: string | null,
  commit: (published: boolean) => Effect.Effect<A, E, R>,
) {
  const published = yield* publisher.publish({ keys: [key], revision, expiresAt });
  const cleanup = (obsolete: string) =>
    publisher
      .unpublish([obsolete])
      .pipe(Effect.catch(() => Effect.logWarning("Failed to remove an obsolete artifact share")));
  const result = yield* commit(published).pipe(
    Effect.onError(() => (published && previous !== key ? cleanup(key) : Effect.void)),
  );
  if (published && previous && previous !== key) yield* cleanup(previous);
  return result;
});
