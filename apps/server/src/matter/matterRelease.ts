import {
  ServerNpmReleaseError,
  ServerNpmReleaseInput,
  type ServerNpmRelease,
} from "@t3tools/contracts";
import { cliReleaseChannelOf } from "@t3tools/shared/cliRelease";
import * as Cache from "effect/Cache";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import { NpmRelease } from "../cloud/npmRelease.ts";

const DEFAULT_MATTER_RELEASE_REPOSITORY = "current/matter";
const VALID_REPOSITORY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const RELEASE_TAG_VERSION = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const DATABASE_MIGRATION_MARKER = /<!--\s*matter-database-migration:\s*(\d+)\s*-->/;

const GitHubReleaseSchema = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.optionalKey(Schema.Boolean),
  prerelease: Schema.optionalKey(Schema.Boolean),
  body: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
type GitHubRelease = typeof GitHubReleaseSchema.Type;

const decodeRelease = Schema.decodeUnknownOption(Schema.fromJsonString(GitHubReleaseSchema));
const decodeReleaseList = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(GitHubReleaseSchema)),
);
const decodeInput = Schema.decodeUnknownEffect(ServerNpmReleaseInput);

export function parseMatterReleaseMigration(body: string | null | undefined): number | undefined {
  if (!body) return undefined;
  const match = DATABASE_MIGRATION_MARKER.exec(body);
  if (!match?.[1]) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

function toMatterRelease(release: GitHubRelease): ServerNpmRelease | null {
  if (release.draft === true) return null;
  const version = RELEASE_TAG_VERSION.exec(release.tag_name)?.[1];
  if (version === undefined) return null;
  const databaseMigration = parseMatterReleaseMigration(release.body);
  return {
    version,
    ...(databaseMigration === undefined ? {} : { databaseMigration }),
  };
}

function resolveReleaseRepository(configured: Option.Option<string>): string {
  const candidate = Option.getOrUndefined(configured)?.trim() ?? "";
  return VALID_REPOSITORY.test(candidate) ? candidate : DEFAULT_MATTER_RELEASE_REPOSITORY;
}

export const make = Effect.fn("MatterRelease.make")(function* () {
  const http = yield* HttpClient.HttpClient;
  const configuredRepo = yield* Config.String("T3CODE_DESKTOP_UPDATE_REPOSITORY").pipe(
    Config.option,
  );
  const repository = resolveReleaseRepository(configuredRepo);

  const fetchJson = Effect.fn("MatterRelease.fetchJson")(function* (url: string) {
    const unreachable = new ServerNpmReleaseError({
      reason: "Could not reach Matter releases on GitHub.",
    });
    const request = HttpClientRequest.get(url).pipe(
      HttpClientRequest.setHeader("accept", "application/vnd.github+json"),
      HttpClientRequest.setHeader("user-agent", "matter"),
    );
    return yield* Effect.gen(function* () {
      const response = yield* http.execute(request);
      if (response.status === 404) return Option.none<string>();
      if (response.status < 200 || response.status >= 300) return yield* unreachable;
      return Option.some(yield* response.text);
    }).pipe(
      Effect.timeout(Duration.seconds(15)),
      Effect.mapError(() => unreachable),
    );
  });

  const lookupRelease = Effect.fn("MatterRelease.lookup")(function* (spec: string) {
    if (spec === "latest") {
      const raw = yield* fetchJson(`https://api.github.com/repos/${repository}/releases/latest`);
      if (Option.isNone(raw)) return null;
      const decoded = Option.getOrUndefined(decodeRelease(raw.value));
      if (!decoded || decoded.prerelease === true) {
        return yield* new ServerNpmReleaseError({
          reason: "GitHub returned invalid release metadata.",
        });
      }
      const release = toMatterRelease(decoded);
      if (!release || cliReleaseChannelOf(release.version) !== "stable") {
        return null;
      }
      return release;
    }

    if (spec === "nightly") {
      const raw = yield* fetchJson(
        `https://api.github.com/repos/${repository}/releases?per_page=30`,
      );
      if (Option.isNone(raw)) return null;
      const decoded = Option.getOrUndefined(decodeReleaseList(raw.value));
      if (!decoded) {
        return yield* new ServerNpmReleaseError({
          reason: "GitHub returned invalid release metadata.",
        });
      }
      for (const entry of decoded) {
        const release = toMatterRelease(entry);
        if (release && cliReleaseChannelOf(release.version) === "nightly") {
          return release;
        }
      }
      return null;
    }

    const raw = yield* fetchJson(
      `https://api.github.com/repos/${repository}/releases/tags/v${encodeURIComponent(spec)}`,
    );
    if (Option.isNone(raw)) return null;
    const decoded = Option.getOrUndefined(decodeRelease(raw.value));
    if (!decoded) {
      return yield* new ServerNpmReleaseError({
        reason: "GitHub returned invalid release metadata.",
      });
    }
    const release = toMatterRelease(decoded);
    if (!release || release.version !== spec) {
      return yield* new ServerNpmReleaseError({
        reason: "GitHub returned invalid release metadata.",
      });
    }
    return release;
  });

  const cache = yield* Cache.make({
    capacity: 32,
    timeToLive: Duration.minutes(1),
    lookup: lookupRelease,
  });

  return NpmRelease.of({
    get: Effect.fn("MatterRelease.get")(function* (input) {
      const { spec } = yield* decodeInput(input).pipe(
        Effect.mapError(
          // oxlint-disable-next-line t3code/require-error-cause -- RPC wire error with no cause field; the reason already names the invalid input
          () => new ServerNpmReleaseError({ reason: "Invalid release version or track." }),
        ),
      );
      return yield* Cache.get(cache, spec);
    }),
  });
});

export const layer = Layer.effect(NpmRelease, make());
