import {
  ServerNpmReleaseError,
  ServerNpmReleaseInput,
  type ServerNpmRelease,
} from "@t3tools/contracts/server";
import { cliReleaseChannelOf } from "@t3tools/shared/cliRelease";
import { compareSemverVersions } from "@t3tools/shared/semver";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { NpmRelease } from "../cloud/npmRelease.ts";

const RELEASES_URL = "https://api.github.com/repos/current/matter/releases";
const VERSION_TAG = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
/** Written into every release's notes by matter/release-helpers.mjs. */
const DATABASE_MIGRATION = /<!-- matter-database-migration: (\d+) -->/;

const Release = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.optionalKey(Schema.Boolean),
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const decodeReleases = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Union([Schema.Array(Release), Release])),
);
const decodeInput = Schema.decodeUnknownEffect(ServerNpmReleaseInput);

const failure = (reason: string) => new ServerNpmReleaseError({ reason });

/**
 * Answers "what is the newest Stable or Nightly" from Matter's own GitHub releases, where the app's
 * updater looks. npm's `t3` package holds T3 Code's versions, which this app cannot install.
 */
export const make = Effect.fn("MatterRelease.make")(function* () {
  const http = yield* HttpClient.HttpClient;

  const lookup = Effect.fn("MatterRelease.lookup")(function* (spec: string) {
    const path =
      spec === "latest" ? "/latest" : spec === "nightly" ? "?per_page=30" : `/tags/v${spec}`;
    const unreachable = failure("GitHub could not be reached.");
    const body = yield* Effect.gen(function* () {
      const response = yield* http.execute(
        HttpClientRequest.get(`${RELEASES_URL}${path}`).pipe(
          HttpClientRequest.setHeaders({
            accept: "application/vnd.github+json",
            "user-agent": "matter",
          }),
        ),
      );
      return { status: response.status, text: yield* response.text };
    }).pipe(
      Effect.timeout(Duration.seconds(15)),
      Effect.mapError(() => unreachable),
    );
    if (body.status === 404) return null;
    // GitHub answers 60 requests an hour for one address without a sign-in.
    if (body.status === 403 || body.status === 429) {
      return yield* failure("GitHub has had too many requests from here. Try again in an hour.");
    }
    if (body.status < 200 || body.status >= 300) return yield* unreachable;
    const decoded = Option.getOrUndefined(decodeReleases(body.text));
    if (decoded === undefined) return yield* failure("GitHub sent an answer Matter cannot read.");

    const channel = spec === "latest" ? "stable" : spec === "nightly" ? "nightly" : undefined;
    let newest: ServerNpmRelease | null = null;
    for (const release of [decoded].flat()) {
      const version = VERSION_TAG.exec(release.tag_name)?.[1];
      if (version === undefined || release.draft === true) continue;
      if (channel !== undefined && cliReleaseChannelOf(version) !== channel) continue;
      if (newest !== null && compareSemverVersions(version, newest.version) <= 0) continue;
      const migration = DATABASE_MIGRATION.exec(release.body ?? "")?.[1];
      newest = {
        version,
        ...(migration === undefined ? {} : { databaseMigration: Number(migration) }),
      };
    }
    return newest;
  });

  const cache = yield* Cache.makeWith(lookup, {
    capacity: 32,
    timeToLive: Exit.match({
      onSuccess: () => Duration.minutes(10),
      onFailure: () => Duration.minutes(1),
    }),
  });

  return NpmRelease.of({
    get: Effect.fn("MatterRelease.get")(function* (input) {
      const { spec } = yield* decodeInput(input).pipe(
        Effect.mapError(() => failure("Invalid release version or track.")),
      );
      return yield* Cache.get(cache, spec);
    }),
  });
});

export const layer = Layer.effect(NpmRelease, make());
