import { expect, it } from "@effect/vitest";
import { AuthSessionId, MatterBotArtifactDetail, type MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as SqlClient from "effect/sql/SqlClient";
import * as Auth from "../../../auth/EnvironmentAuth.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as Bots from "../MatterBotService.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import * as Http from "./matterBotArtifactsHttp.ts";

const auth = Layer.mock(Auth.EnvironmentAuth)({
  authenticateHttpRequest: ({ headers }) =>
    !headers.authorization
      ? Effect.fail(new Auth.ServerAuthMissingCredentialError())
      : Effect.succeed({
          sessionId: AuthSessionId.make("test"),
          subject: "test",
          method: "bearer-access-token" as const,
          scopes:
            headers.authorization === "reader" ? ["orchestration:read"] : ["orchestration:operate"],
        }),
});
const bots = Layer.mock(Bots.MatterBotService)({
  get: (id) =>
    id === "off" || id === "retired"
      ? Effect.fail(new MatterBotError({ reason: id === "off" ? "disabled" : "not_found" }))
      : Effect.succeed({ id, enabled: id !== "paused" } as MatterBot),
});
const decode = Schema.decodeUnknownSync(Schema.Struct({ artifact: MatterBotArtifactDetail }));
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { handler, dispose } = HttpRouter.toWebHandler(
    Http.layer.pipe(
      Layer.provide([bots, Layer.succeed(SqlClient.SqlClient, sql)]),
      Layer.provideMerge(auth),
    ),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  const request = (
    method: string,
    path: string,
    body?: unknown,
    authorization = method === "GET" ? "reader" : "writer",
  ) =>
    Effect.promise(() =>
      handler(
        new Request(`http://localhost/api/mattr/native-bots/${path}`, {
          method,
          headers: { authorization, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      ),
    );
  return { sql, request };
});

const base = "scout/artifacts";
const first = { kind: "html", title: "Report", content: "  <script>throw 1</script>\n" };
const edit = { title: "Report revised", content: "Revision 2", expectedVersion: 1 };

it.effect("keeps immutable revisions and only accepts one competing edit or a current delete", () =>
  Effect.gen(function* () {
    const { sql, request } = yield* setup;
    const created = yield* request("POST", base, first);
    expect(created.status).toBe(201);
    expect(created.headers.get("content-type")).toBe("application/json");
    expect(created.headers.get("x-content-type-options")).toBe("nosniff");
    const { artifact } = decode(yield* Effect.promise(() => created.json()));
    expect(artifact).toMatchObject({ ...first, botId: "scout", version: 1 });
    const path = `${base}/${artifact.id}`;
    const edits = yield* Effect.all(
      [
        request("PUT", path, edit),
        request("PUT", path, { ...edit, title: "Other", content: "Other edit" }),
      ],
      { concurrency: "unbounded" },
    );
    expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = edits.find((r) => r.status === 200)!;
    const { artifact: updated } = decode(yield* Effect.promise(() => winner.json()));
    expect(updated).toMatchObject({
      id: artifact.id,
      kind: "html",
      version: 2,
      createdAt: artifact.createdAt,
    });
    const { content: _, ...metadata } = updated;
    const list = yield* request("GET", base);
    expect(yield* Effect.promise(() => list.json())).toEqual({ artifacts: [metadata] });
    const previous = yield* request("GET", `${path}?version=1`);
    expect(yield* Effect.promise(() => previous.json())).toEqual({ artifact });
    expect((yield* request("GET", `${path}?version=3`)).status).toBe(404);
    expect((yield* request("DELETE", path)).status).toBe(400);
    expect((yield* request("DELETE", `${path}?version=1`)).status).toBe(409);
    // Simulate full history without allocating the entire bot's storage budget in the test.
    yield* sql`UPDATE matter_bot_artifacts SET history_bytes=67108864 WHERE id=${artifact.id}`;
    expect((yield* request("PUT", path, { ...edit, expectedVersion: 2 })).status).toBe(429);
    const current = yield* request("GET", path);
    expect(yield* Effect.promise(() => current.json())).toEqual({ artifact: updated });
    const deleted = yield* request("DELETE", `${path}?version=2`);
    expect(yield* Effect.promise(() => deleted.json())).toEqual({ ok: true });
    expect(yield* sql`SELECT artifact_id FROM matter_bot_artifact_versions`).toEqual([]);
    expect((yield* request("GET", path)).status).toBe(404);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("enforces user scopes, bot ownership and input bounds without crossing bots", () =>
  Effect.gen(function* () {
    const { request } = yield* setup;
    expect((yield* request("GET", base, undefined, "")).status).toBe(401);
    expect((yield* request("POST", base, first, "reader")).status).toBe(403);
    expect((yield* request("POST", "paused/artifacts", first, "reader")).status).toBe(403);
    const staged = yield* request("POST", "paused/artifacts", first);
    expect(staged.status).toBe(201);
    const { artifact: copy } = decode(yield* Effect.promise(() => staged.json()));
    const verify = yield* request("GET", `paused/artifacts/${copy.id}`);
    expect(yield* Effect.promise(() => verify.json())).toEqual({ artifact: copy });
    for (const id of ["off", "retired"]) {
      expect((yield* request("POST", `${id}/artifacts`, first)).status).toBe(404);
    }
    expect((yield* request("POST", base, { ...first, title: "   " })).status).toBe(400);
    expect((yield* request("POST", base, { ...first, content: "é".repeat(131073) })).status).toBe(
      400,
    );
    const created = yield* request("POST", base, { ...first, botId: "other" });
    const { artifact } = decode(yield* Effect.promise(() => created.json()));
    const path = `${base}/${artifact.id}`;
    const other = `other/artifacts/${artifact.id}`;
    expect((yield* request("GET", other)).status).toBe(404);
    expect((yield* request("PUT", other, edit)).status).toBe(404);
    expect((yield* request("DELETE", `${other}?version=1`)).status).toBe(404);
    expect((yield* request("DELETE", `${path}?version=1`, undefined, "reader")).status).toBe(403);
    expect((yield* request("DELETE", `${path}?version=1&version=2`)).status).toBe(400);
    expect((yield* request("GET", `${path}?version=0`)).status).toBe(400);
    expect((yield* request("PUT", path, { ...edit, expectedVersion: 1.5 })).status).toBe(400);
    const current = yield* request("GET", path);
    expect(yield* Effect.promise(() => current.json())).toEqual({ artifact });
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
