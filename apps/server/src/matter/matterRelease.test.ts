import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as MatterRelease from "./matterRelease.ts";

const nightly = (build: number, migration?: number) => ({
  tag_name: `v0.1.18-nightly.20261220.${build}`,
  body: migration === undefined ? "" : `<!-- matter-database-migration: ${migration} -->`,
});

const releasesOn = (answer: (path: string) => Response) => {
  const paths: string[] = [];
  const http = HttpClient.make((request) => {
    const path = request.url.split("/releases")[1] ?? "";
    paths.push(path);
    return Effect.succeed(HttpClientResponse.fromWeb(request, answer(path)));
  });
  return MatterRelease.make().pipe(
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.map((releases) => ({ releases, paths })),
  );
};

it.effect("offers the highest nightly, whatever order GitHub lists them in", () =>
  Effect.gen(function* () {
    const { releases, paths } = yield* releasesOn(() =>
      Response.json([nightly(653301), { tag_name: "v1.0.0" }, nightly(653302, 172)]),
    );
    const found = { version: "0.1.18-nightly.20261220.653302", databaseMigration: 172 };
    expect(yield* releases.get({ spec: "nightly" })).toEqual(found);
    expect(yield* releases.get({ spec: "nightly" })).toEqual(found);
    expect(paths).toHaveLength(1);
  }),
);

it.effect("tells no stable release apart from a GitHub that refuses to answer", () =>
  Effect.gen(function* () {
    const none = yield* releasesOn(() => new Response("{}", { status: 404 }));
    expect(yield* none.releases.get({ spec: "latest" })).toBeNull();
    const limited = yield* releasesOn(() => new Response("{}", { status: 403 }));
    const error = yield* Effect.flip(limited.releases.get({ spec: "latest" }));
    expect(error.reason).toContain("too many requests");
  }),
);
