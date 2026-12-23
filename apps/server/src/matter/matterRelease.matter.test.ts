import { expect, it } from "@effect/vitest";
import { ServerNpmReleaseError } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Result from "effect/Result";

import * as MatterRelease from "./matterRelease.ts";

const makeService = (handler: (url: string) => Response, repository?: string) => {
  const base = MatterRelease.make().pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, handler(request.url))),
      ),
    ),
  );
  return repository === undefined
    ? base
    : base.pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { T3CODE_DESKTOP_UPDATE_REPOSITORY: repository } }),
          ),
        ),
      );
};

it.effect("resolves stable, nightly, and tagged Matter releases from GitHub", () =>
  Effect.gen(function* () {
    const urls: string[] = [];
    const service = yield* makeService((url) => {
      urls.push(url);
      if (url.endsWith("/releases/latest")) {
        return new Response(
          JSON.stringify({
            tag_name: "v1.0.0",
            draft: false,
            prerelease: false,
            body: "## What's new in Matter\n\n<!-- matter-database-migration: 172 -->\n",
          }),
        );
      }
      if (url.includes("/releases?per_page=30")) {
        return new Response(
          JSON.stringify([
            { tag_name: "v1.0.0", draft: false, prerelease: false, body: "" },
            {
              tag_name: "v0.1.18-nightly.20261220.653303",
              draft: false,
              prerelease: true,
              body: "<!-- matter-database-migration: 173 -->",
            },
          ]),
        );
      }
      if (url.endsWith("/releases/tags/v0.9.0")) {
        return new Response(
          JSON.stringify({
            tag_name: "v0.9.0",
            draft: false,
            prerelease: false,
            body: "<!-- matter-database-migration: 170 -->",
          }),
        );
      }
      return new Response("{}", { status: 404 });
    });

    expect(yield* service.get({ spec: "latest" })).toEqual({
      version: "1.0.0",
      databaseMigration: 172,
    });
    expect(yield* service.get({ spec: "nightly" })).toEqual({
      version: "0.1.18-nightly.20261220.653303",
      databaseMigration: 173,
    });
    expect(yield* service.get({ spec: "0.9.0" })).toEqual({
      version: "0.9.0",
      databaseMigration: 170,
    });
    expect(yield* service.get({ spec: "9.9.9" })).toBeNull();
    expect(urls).toEqual([
      "https://api.github.com/repos/current/matter/releases/latest",
      "https://api.github.com/repos/current/matter/releases?per_page=30",
      "https://api.github.com/repos/current/matter/releases/tags/v0.9.0",
      "https://api.github.com/repos/current/matter/releases/tags/v9.9.9",
    ]);
  }),
);

it.effect("returns null when no stable release exists yet and rejects invalid specs", () =>
  Effect.gen(function* () {
    const service = yield* makeService(() => new Response("{}", { status: 404 }), "acme/matter");
    expect(yield* service.get({ spec: "latest" })).toBeNull();
    const invalid = yield* service.get({ spec: "../bad" }).pipe(Effect.result);
    expect(Result.isFailure(invalid)).toBe(true);
    if (Result.isFailure(invalid)) {
      expect(invalid.failure).toBeInstanceOf(ServerNpmReleaseError);
    }
  }),
);
