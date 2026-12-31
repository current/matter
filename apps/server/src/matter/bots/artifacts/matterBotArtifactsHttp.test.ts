import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_BOT_MAX_ARTIFACTS,
  MatterBotArtifactDetail,
  MatterBotArtifactShareResult,
  MatterBotTrashedArtifact,
} from "@t3tools/contracts/matterBotArtifacts";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { artifactControls } from "@t3tools/shared/matterArtifactJsx";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { vi } from "vite-plus/test";
import { PreviewBrowser } from "../../../preview/PreviewBrowser.ts";
import * as Renderer from "./artifactPdf.ts";
import * as HttpRouter from "effect/http/HttpRouter";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { defaultTreeAdapter as tree, parse, type DefaultTreeAdapterTypes } from "parse5";
import * as Auth from "../../../auth/EnvironmentAuth.ts";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as Bots from "../MatterBotService.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import * as Artifacts from "./MatterBotArtifacts.ts";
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
            headers.authorization === "reader"
              ? ["orchestration:read"]
              : headers.authorization === "manager"
                ? ["orchestration:operate", "orchestration:read", "access:write"]
                : headers.authorization === "operator"
                  ? ["orchestration:operate", "orchestration:read"]
                  : ["orchestration:operate"],
        }),
});
const setup = Effect.gen(function* () {
  const lifecycle: { lastRestore?: MatterBot["lastRestore"] } = {};
  const bots = Layer.mock(Bots.MatterBotService)({
    get: (id) =>
      id === "off" || id === "retired"
        ? Effect.fail(new MatterBotError({ reason: id === "off" ? "disabled" : "not_found" }))
        : Effect.succeed({ id, enabled: id !== "paused", ...lifecycle } as MatterBot),
  });

  const sql = yield* SqlClient.SqlClient;
  const addon = { enabled: true, updatedAt: "2026-12-01T00:00:00Z" };
  const addons = Layer.mock(Addons.AddonConfigService)({
    manifests: [],
    getEnablement: (id) => Effect.sync(() => ({ id, enablementSource: "user" as const, ...addon })),
  });
  const engine = { installed: false };
  const browser = Layer.mock(PreviewBrowser)({
    installed: Effect.sync(() =>
      engine.installed ? Option.some("/synthetic/headless") : Option.none(),
    ),
    executable: Effect.die("Export must never install a browser."),
  });
  const { handler, dispose } = HttpRouter.toWebHandler(
    Http.layer.pipe(
      Layer.provide([
        browser,
        bots,
        addons,
        NodeCrypto.layer,
        Layer.succeed(SqlClient.SqlClient, sql),
      ]),
      Layer.provideMerge(Layer.succeed(Clock.Clock, yield* Clock.Clock)),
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
  const open = (path: string) =>
    Effect.promise(() => handler(new Request(`http://localhost${path}`)));
  const operate = (method: string, path: string, body?: unknown) =>
    request(method, path, body, "operator");
  return { sql, request, operate, open, addon, lifecycle, engine };
});

const decode = Schema.decodeUnknownSync(Schema.Struct({ artifact: MatterBotArtifactDetail }));
const base = "scout/artifacts";
const first = { kind: "html", title: "Report", content: "  <script>throw 1</script>\n" } as const;
const edit = { title: "Report revised", content: "Revision 2", expectedVersion: 1 };

it.effect(
  "exports the exact private document revision without fetching a browser or granting share access",
  () =>
    Effect.gen(function* () {
      const { request, operate, engine } = yield* setup;
      const renderer = vi
        .spyOn(Renderer, "renderArtifactPdf")
        .mockResolvedValue(new TextEncoder().encode("%PDF-1.7\n%%EOF"));
      yield* Effect.addFinalizer(() => Effect.sync(() => renderer.mockRestore()));
      const original = { kind: "doc", title: "Résumé.pdf", content: "# First" };
      const created = yield* request("POST", base, original);
      const { artifact } = decode(yield* Effect.promise(() => created.json()));
      expect(artifact.canExportPdf).toBeUndefined();
      const path = `${base}/${artifact.id}`;
      const pdf = `${path}/pdf`;
      expect((yield* request("GET", pdf + "?version=1")).status).toBe(503);
      engine.installed = true;
      const updated = yield* request("PUT", path, edit);
      expect(decode(yield* Effect.promise(() => updated.json())).artifact.canExportPdf).toBe(true);
      for (const suffix of [
        "",
        "?version=0",
        "?version=1&version=2",
        "?version=-1",
        "?version=1&link=on",
      ]) {
        expect((yield* request("GET", pdf + suffix)).status).toBe(400);
      }
      const get = () => request("GET", pdf + "?version=1");
      expect((yield* request("GET", pdf + "?version=1", undefined, "writer")).status).toBe(403);
      expect((yield* request("GET", pdf.replace("scout", "finch") + "?version=1")).status).toBe(
        404,
      );
      expect((yield* request("GET", pdf + "?version=3")).status).toBe(404);
      expect(renderer).not.toHaveBeenCalled();
      const response = yield* get();
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("application/pdf");
      expect(response.headers.get("content-disposition")).toContain("R%C3%A9sum%C3%A9%20v1.pdf");
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(yield* Effect.promise(() => response.text())).toBe("%PDF-1.7\n%%EOF");
      expect(renderer).toHaveBeenCalledWith(
        "/synthetic/headless",
        original.title,
        original.content,
        expect.any(AbortSignal),
      );
      renderer.mockRejectedValueOnce(new Error("private cause"));
      const failed = yield* get();
      expect(failed.status).toBe(503);
      expect(yield* Effect.promise(() => failed.text())).not.toContain("private cause");
      const release = Promise.withResolvers<Uint8Array>();
      const entered = Promise.withResolvers<void>();
      renderer.mockImplementationOnce(() => {
        entered.resolve();
        return release.promise;
      });
      const waiting = yield* Effect.forkChild(get());
      yield* Effect.promise(() => entered.promise);
      expect((yield* get()).status).toBe(429);
      expect((yield* operate("POST", path + "/trash", { expectedVersion: 2 })).status).toBe(200);
      release.resolve(new TextEncoder().encode("%PDF-1.7\n%%EOF"));
      expect((yield* Fiber.join(waiting)).status).toBe(404);
      expect((yield* get()).status).toBe(404);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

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
    expect(yield* Effect.promise(() => list.json())).toEqual({
      artifacts: [metadata],
      canTrash: true,
      canProtect: true,
    });
    const previous = yield* request("GET", `${path}?version=1`);
    expect(yield* Effect.promise(() => previous.json())).toEqual({ artifact, canTrash: true });
    expect((yield* request("GET", `${path}?version=3`)).status).toBe(404);
    expect((yield* request("DELETE", path)).status).toBe(400);
    expect((yield* request("DELETE", `${path}?version=1`)).status).toBe(409);
    // Simulate full history without allocating the entire bot's storage budget in the test.
    yield* sql`UPDATE matter_bot_artifacts SET history_bytes=67108864 WHERE id=${artifact.id}`;
    expect((yield* request("PUT", path, { ...edit, expectedVersion: 2 })).status).toBe(429);
    const current = yield* request("GET", path);
    expect(yield* Effect.promise(() => current.json())).toEqual({
      artifact: updated,
      canTrash: true,
    });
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
    expect(yield* Effect.promise(() => verify.json())).toEqual({ artifact: copy, canTrash: true });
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
    expect(yield* Effect.promise(() => current.json())).toEqual({ artifact, canTrash: true });
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

const decodeLink = Schema.decodeUnknownSync(MatterBotArtifactShareResult);

const decodeTrash = Schema.decodeUnknownSync(
  Schema.Struct({ items: Schema.Array(MatterBotTrashedArtifact) }),
  { onExcessProperty: "error" },
);
const body = (response: Response) => Effect.promise(() => response.json());

it.effect("checks both revisions and applies current bot access across saved versions", () =>
  Effect.gen(function* () {
    const artifacts = yield* Artifacts.MatterBotArtifacts;
    const created = yield* artifacts.write("scout", first);
    expect(created).toMatchObject({ botReadOnly: false, botAccessVersion: 0 });
    const path = `${base}/${created.id}`;
    // Simulate opening an existing library from before access metadata was supported.
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE matter_bot_artifact_access`;
    const { request, operate, open } = yield* setup;
    expect(decode(yield* body(yield* request("GET", path))).artifact).toEqual({
      ...created,
      content: first.content,
    });
    const access = `${path}/bot-access`;
    const update = { ...edit, artifactId: created.id };
    const lock = { expectedVersion: 1, expectedAccessVersion: 0, botReadOnly: true };
    const link = decodeLink(
      yield* body(yield* request("POST", `${path}/share`, { expectedVersion: 1 }, "manager")),
    );
    const locked = { ...created, content: first.content, botReadOnly: true, botAccessVersion: 1 };
    yield* TestClock.adjust("1 minute");
    const competing = yield* Effect.all(
      [operate("PUT", access, lock), operate("PUT", access, lock)],
      { concurrency: "unbounded" },
    );
    expect(competing.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(yield* body(competing.find((r) => r.status === 200)!)).toEqual({ artifact: locked });
    expect(
      yield* body(yield* operate("PUT", access, { ...lock, expectedAccessVersion: 1 })),
    ).toEqual({ artifact: locked });
    expect((yield* open(link.path)).status).toBe(200);
    expect((yield* Effect.flip(artifacts.write("scout", update))).reason).toBe("forbidden");
    expect((yield* Effect.flip(artifacts.write("scout", update, "run"))).reason).toBe("forbidden");
    expect((yield* Effect.flip(artifacts.write("other", update))).reason).toBe("not_found");
    expect(yield* sql`SELECT version FROM matter_bot_artifact_versions`).toEqual([{ version: 1 }]);
    expect(yield* sql`SELECT * FROM matter_bot_artifact_turns`).toEqual([]);
    expect((yield* request("PUT", path, { ...edit, botReadOnly: false })).status).toBe(400);
    expect((yield* request("PUT", path, { ...edit, expectedVersion: 2 })).status).toBe(409);
    expect((yield* request("PUT", path, { ...edit, expectedAccessVersion: 0 })).status).toBe(409);
    expect((yield* request("PUT", path, { ...edit, expectedAccessVersion: -1 })).status).toBe(400);
    const saved = decode(
      yield* body(yield* request("PUT", path, { ...edit, expectedAccessVersion: 1 })),
    ).artifact;
    expect(saved).toMatchObject({
      title: edit.title,
      version: 2,
      botReadOnly: true,
      botAccessVersion: 1,
    });
    expect(yield* artifacts.read("scout", created.id, 1)).toEqual(locked);
    const unlock = { expectedVersion: 2, expectedAccessVersion: 1, botReadOnly: false };
    expect((yield* operate("PUT", access, { ...unlock, expectedVersion: 1 })).status).toBe(409);
    expect((yield* operate("PUT", access, { ...unlock, expectedAccessVersion: 0 })).status).toBe(
      409,
    );
    expect(yield* body(yield* operate("PUT", access, unlock))).toEqual({
      artifact: { ...saved, botReadOnly: false, botAccessVersion: 2 },
    });
    expect(yield* artifacts.read("scout", created.id, 1)).toEqual({
      ...locked,
      botReadOnly: false,
      botAccessVersion: 2,
    });
    expect(yield* artifacts.write("scout", { ...update, expectedVersion: 2 })).toMatchObject({
      version: 3,
      botReadOnly: false,
      botAccessVersion: 2,
    });
  }).pipe(Effect.provide(Artifacts.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
);

it.effect("reserves protected creation and access changes for operators of the owning bot", () =>
  Effect.gen(function* () {
    const { request, operate, sql } = yield* setup;
    const paused = "paused/artifacts";
    const create = `${paused}/protected`;
    const unlock = { expectedVersion: 1, expectedAccessVersion: 0, botReadOnly: false };
    expect((yield* operate("POST", paused, { ...first, botReadOnly: true })).status).toBe(400);
    const response = yield* operate("POST", create, first);
    expect(response.status).toBe(201);
    const { artifact } = decode(yield* body(response));
    expect(artifact).toMatchObject({
      ...first,
      version: 1,
      botReadOnly: true,
      botAccessVersion: 0,
    });
    const path = `${paused}/${artifact.id}`;
    const access = `${path}/bot-access`;
    const artifacts = yield* Artifacts.MatterBotArtifacts;
    expect(
      (yield* Effect.flip(artifacts.write("paused", { ...edit, artifactId: artifact.id }))).reason,
    ).toBe("forbidden");
    for (const scope of ["reader", "writer"]) {
      expect((yield* request("POST", create, first, scope)).status).toBe(403);
      expect((yield* request("PUT", access, unlock, scope)).status).toBe(403);
    }
    for (const id of ["off", "retired"]) {
      expect((yield* operate("POST", `${id}/artifacts/protected`, first)).status).toBe(404);
      expect(
        (yield* operate("PUT", `${id}/artifacts/${artifact.id}/bot-access`, unlock)).status,
      ).toBe(404);
    }
    expect((yield* operate("PUT", `${base}/${artifact.id}/bot-access`, unlock)).status).toBe(404);
    expect((yield* operate("PUT", access, { ...unlock, expectedAccessVersion: -1 })).status).toBe(
      400,
    );
    expect((yield* operate("PUT", access, { ...unlock, botReadOnly: "false" })).status).toBe(400);
    const restarted = yield* setup;
    expect(yield* body(yield* restarted.request("GET", paused))).toMatchObject({
      artifacts: [{ botReadOnly: true, botAccessVersion: 0 }],
      canProtect: true,
    });
    // Older servers advance the content head without recording operator authorization.
    const legacyEdit = sql`UPDATE matter_bot_artifacts SET version=version+1, history_bytes=history_bytes+1
      WHERE bot_id='paused' AND id=${artifact.id} AND version=1 RETURNING version`;
    expect((yield* Effect.flip(legacyEdit))._tag).toBe("SqlError");
    expect(decode(yield* body(yield* restarted.request("GET", path))).artifact).toEqual(artifact);
    expect((yield* restarted.operate("PUT", access, unlock)).status).toBe(200);
    expect(yield* legacyEdit).toEqual([{ version: 2 }]);
    expect((yield* request("DELETE", `${path}?version=2`)).status).toBe(200);
    expect(yield* sql`SELECT * FROM matter_bot_artifact_access`).toEqual([]);
  }).pipe(Effect.provide(Artifacts.layer.pipe(Layer.provideMerge(Sqlite.layerMemory)))),
);

it.effect(
  "moves all revisions and turns out of the active library and restores them without links",
  () =>
    Effect.gen(function* () {
      const { sql, request, operate, open } = yield* setup;
      const { artifact } = decode(
        yield* body(yield* operate("POST", `${base}/protected`, { ...first, kind: "doc" })),
      );
      const path = `${base}/${artifact.id}`;
      const share = `${path}/share`;
      const link = decodeLink(
        yield* body(yield* request("POST", share, { expectedVersion: 1 }, "manager")),
      );
      yield* TestClock.adjust("1 hour");
      const { artifact: current } = decode(yield* body(yield* request("PUT", path, edit)));
      const { content: _, ...metadata } = current;
      yield* sql`INSERT INTO matter_bot_artifact_turns(artifact_id,run_id,version)
        VALUES(${artifact.id},'run1',1),(${artifact.id},'run2',2)`;
      const original = yield* body(yield* request("GET", base));
      expect((yield* operate("POST", `${path}/trash`, { expectedVersion: 1 })).status).toBe(409);
      expect((yield* open(link.path)).status).toBe(200);
      const input = { expectedVersion: 2 };
      expect(yield* body(yield* operate("POST", `${path}/trash`, input))).toEqual({ ok: true });
      expect(yield* body(yield* request("GET", base))).toEqual({
        artifacts: [],
        canTrash: true,
        canProtect: true,
      });
      expect(yield* sql`SELECT * FROM matter_bot_artifact_versions`).toEqual([]);
      expect(yield* sql`SELECT * FROM matter_bot_artifact_turns`).toEqual([]);
      expect((yield* request("GET", path)).status).toBe(404);
      expect((yield* request("GET", `${path}?version=1`)).status).toBe(404);
      expect((yield* request("PUT", path, { ...edit, ...input })).status).toBe(404);
      expect(
        (yield* operate("PUT", `${path}/bot-access`, {
          ...input,
          expectedAccessVersion: 0,
          botReadOnly: false,
        })).status,
      ).toBe(404);
      expect((yield* request("DELETE", `${path}?version=2`)).status).toBe(404);
      expect((yield* request("POST", share, input, "manager")).status).toBe(404);
      expect((yield* open(link.path)).status).toBe(404);

      const list = `${base}/trash/items`;
      const { items } = decodeTrash(yield* body(yield* operate("GET", list)));
      expect(items[0]).toMatchObject({ botReadOnly: true, botAccessVersion: 0 });
      expect(items).toEqual([
        { ...metadata, trashId: expect.any(String), trashedAt: "1970-01-01T01:00:00.000Z" },
      ]);
      const trashId = items[0]!.trashId;
      const restored = yield* operate("POST", `${path}/restore`, { trashId });
      expect(yield* body(restored)).toEqual({ artifact: metadata });
      expect(yield* body(yield* operate("GET", list))).toEqual({ items: [] });
      expect(yield* body(yield* request("GET", base))).toEqual(original);
      expect(decode(yield* body(yield* request("GET", `${path}?version=1`))).artifact).toEqual(
        artifact,
      );
      expect(decode(yield* body(yield* request("GET", path))).artifact).toEqual(current);
      expect((yield* open(link.path)).status).toBe(404);
      expect(yield* body(yield* operate("GET", share))).toMatchObject({ share: null });
      const follow = decodeLink(
        yield* body(yield* request("POST", share, { ...input, followLatest: true }, "manager")),
      );
      yield* operate("POST", `${path}/trash`, input);
      const next = decodeTrash(yield* body(yield* operate("GET", list))).items[0]!;
      expect(next.trashId).not.toBe(trashId);
      expect((yield* operate("POST", `${path}/restore`, { trashId })).status).toBe(404);
      expect((yield* operate("DELETE", `${path}/trash?trashId=${trashId}`)).status).toBe(404);
      expect((yield* operate("POST", `${path}/restore`, { trashId: next.trashId })).status).toBe(
        200,
      );
      expect((yield* open(follow.path)).status).toBe(404);
      expect((yield* request("PUT", path, { ...edit, ...input })).status).toBe(200);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "requires read and operate access and binds each trash operation to its bot and occurrence",
  () =>
    Effect.gen(function* () {
      const { request, operate } = yield* setup;
      const paused = "paused/artifacts";
      const { artifact } = decode(yield* body(yield* request("POST", paused, first)));
      const path = `${paused}/${artifact.id}`;
      const other = `${base}/${artifact.id}`;
      const trash = `${path}/trash`;
      const list = `${paused}/trash/items`;
      const input = { expectedVersion: 1 };
      for (const scope of ["reader", "writer"]) {
        expect((yield* request("GET", list, undefined, scope)).status).toBe(403);
        expect((yield* request("POST", trash, input, scope)).status).toBe(403);
      }
      expect((yield* operate("POST", trash, { expectedVersion: 0 })).status).toBe(400);
      expect((yield* operate("POST", `${other}/trash`, input)).status).toBe(404);
      expect((yield* operate("POST", trash, input)).status).toBe(200);
      expect((yield* operate("POST", trash, input)).status).toBe(404);
      expect(yield* body(yield* operate("GET", `${base}/trash/items`))).toEqual({ items: [] });
      const { trashId } = decodeTrash(yield* body(yield* operate("GET", list))).items[0]!;
      const purge = `${trash}?trashId=${trashId}`;
      for (const scope of ["reader", "writer"]) {
        expect((yield* request("POST", `${path}/restore`, { trashId }, scope)).status).toBe(403);
        expect((yield* request("DELETE", purge, undefined, scope)).status).toBe(403);
      }
      expect((yield* operate("POST", `${path}/restore`, { trashId: "invalid" })).status).toBe(400);
      expect((yield* operate("DELETE", trash)).status).toBe(400);
      expect((yield* operate("DELETE", `${purge}&trashId=${trashId}`)).status).toBe(400);
      expect((yield* operate("POST", `${other}/restore`, { trashId })).status).toBe(404);
      expect((yield* operate("DELETE", `${other}/trash?trashId=${trashId}`)).status).toBe(404);
      expect(yield* body(yield* operate("DELETE", purge))).toEqual({ ok: true });
      expect((yield* operate("DELETE", purge)).status).toBe(404);
      expect((yield* operate("POST", `${path}/restore`, { trashId })).status).toBe(404);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "rolls back interrupted moves and restores turns even after their row IDs are reused",
  () =>
    Effect.gen(function* () {
      const { sql, request, operate } = yield* setup;
      const { artifact } = decode(yield* body(yield* request("POST", base, first)));
      const path = `${base}/${artifact.id}`;
      const trash = () => operate("POST", `${path}/trash`, { expectedVersion: 1 });
      const list = () =>
        operate("GET", `${base}/trash/items`).pipe(Effect.flatMap(body), Effect.map(decodeTrash));
      yield* sql`INSERT INTO matter_bot_artifact_turns VALUES(${artifact.id},'original',1)`;
      yield* sql`CREATE TEMP TRIGGER fail_trash BEFORE DELETE ON matter_bot_artifacts
      BEGIN SELECT RAISE(ABORT,'private error'); END`;
      expect(yield* body(yield* trash())).toEqual({ error: "storage" });
      expect(yield* list()).toEqual({ items: [] });
      expect(decode(yield* body(yield* request("GET", path))).artifact).toEqual(artifact);
      yield* sql`DROP TRIGGER fail_trash`;
      expect((yield* trash()).status).toBe(200);
      const archived = yield* list();
      const restore = () =>
        operate("POST", `${path}/restore`, { trashId: archived.items[0]!.trashId });
      const { artifact: other } = decode(yield* body(yield* request("POST", base, first)));
      yield* sql`INSERT INTO matter_bot_artifact_turns VALUES(${other.id},'new',1)`;
      yield* sql`CREATE TEMP TRIGGER fail_restore BEFORE DELETE ON matter_bot_artifact_trash
      BEGIN SELECT RAISE(ABORT,'private error'); END`;
      expect(yield* body(yield* restore())).toEqual({ error: "storage" });
      expect(yield* list()).toEqual(archived);
      expect((yield* request("GET", path)).status).toBe(404);
      yield* sql`DROP TRIGGER fail_restore`;
      expect((yield* restore()).status).toBe(200);
      expect(yield* sql`SELECT * FROM matter_bot_artifact_turns ORDER BY run_id`).toEqual([
        { artifact_id: other.id, run_id: "new", version: 1 },
        { artifact_id: artifact.id, run_id: "original", version: 1 },
      ]);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("charges trash against count and history limits until permanent deletion", () =>
  Effect.gen(function* () {
    const { sql, request, operate } = yield* setup;
    const add = () => request("POST", base, first);
    const { artifact } = decode(yield* body(yield* operate("POST", `${base}/protected`, first)));
    const { artifact: second } = decode(yield* body(yield* add()));
    const trash = (id: string) => operate("POST", `${base}/${id}/trash`, { expectedVersion: 1 });
    yield* sql`UPDATE matter_bot_artifacts SET history_bytes=67108864 WHERE id=${artifact.id}`;
    yield* sql`INSERT INTO matter_bot_artifact_turns VALUES(${artifact.id},'run',1)`;
    yield* trash(artifact.id);
    expect((yield* add()).status).toBe(429);
    expect((yield* operate("POST", `${base}/protected`, first)).status).toBe(429);
    expect((yield* request("PUT", `${base}/${second.id}`, edit)).status).toBe(429);
    expect((yield* request("POST", "other/artifacts", first)).status).toBe(201);
    yield* TestClock.adjust("365 days");
    yield* trash(second.id);
    const restarted = yield* setup;
    const { items } = decodeTrash(
      yield* body(yield* restarted.operate("GET", `${base}/trash/items`)),
    );
    expect(items.map((item) => item.id)).toEqual([second.id, artifact.id]);
    const purge = `${base}/${artifact.id}/trash?trashId=${items[1]!.trashId}`;
    expect((yield* restarted.operate("DELETE", purge)).status).toBe(200);
    expect(yield* sql`SELECT * FROM matter_bot_artifact_access`).toEqual([]);
    expect(
      yield* sql`SELECT * FROM matter_bot_trashed_versions WHERE artifact_id=${artifact.id}`,
    ).toEqual([]);
    expect(yield* sql`SELECT * FROM matter_bot_trashed_turns`).toEqual([]);
    expect((yield* add()).status).toBe(201);
    // Fill the remaining slots without round-tripping through HTTP for each one.
    yield* sql`WITH RECURSIVE slots(n) AS (
        VALUES(1) UNION ALL SELECT n+1 FROM slots WHERE n < ${MATTER_BOT_MAX_ARTIFACTS - 2}
      ) INSERT INTO matter_bot_artifacts(id,bot_id,kind,version,created_at,history_bytes)
        SELECT n,'scout','doc',1,'',1 FROM slots`;
    expect((yield* add()).status).toBe(429);
    const restore = `${base}/${second.id}/restore`;
    expect((yield* operate("POST", restore, { trashId: items[0]!.trashId })).status).toBe(200);
    expect((yield* add()).status).toBe(429);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("only an operator with delegation and read access can publish a saved revision", () =>
  Effect.gen(function* () {
    const { request, open, sql } = yield* setup;
    const created = yield* request("POST", base, first);
    const { artifact } = decode(yield* Effect.promise(() => created.json()));
    const path = `${base}/${artifact.id}`;
    const share = `${path}/share`;
    const input = { expectedVersion: 1 };
    const status = () =>
      request("GET", share, undefined, "writer").pipe(
        Effect.flatMap((res) => Effect.promise(() => res.json())),
      );
    expect(yield* status()).toEqual({ share: null, canFollowLatest: true });
    for (const method of ["GET", "POST", "DELETE"]) {
      expect((yield* request(method, share, undefined, "")).status).toBe(401);
      expect((yield* request(method, share, undefined, "reader")).status).toBe(403);
      expect(
        (yield* request(
          method,
          `other/artifacts/${artifact.id}/share`,
          method === "POST" ? input : undefined,
          "manager",
        )).status,
      ).toBe(404);
    }
    expect((yield* request("POST", share, input, "writer")).status).toBe(403);
    expect((yield* request("POST", share, {}, "manager")).status).toBe(400);
    expect(
      (yield* request("POST", share, { ...input, followLatest: "true" }, "manager")).status,
    ).toBe(400);
    const issued = yield* request("POST", share, input, "manager");
    expect(issued.headers.get("cache-control")).toBe("no-store");
    const link = decodeLink(yield* Effect.promise(() => issued.json()));
    expect(link.followLatest).toBe(true);
    expect(link.path).toMatch(/^\/api\/mattr\/shared-artifact\?token=[\w-]{43}$/);
    const token = link.path.split("=")[1]!;
    const rows = yield* sql`SELECT * FROM matter_bot_artifact_shares`;
    expect(rows).toMatchObject([{ token_hash: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    expect(JSON.stringify(rows)).not.toContain(token);
    const page = yield* open(link.path);
    expect(page.status).toBe(200);
    const html = yield* Effect.promise(() => page.text());
    expect(html).toContain("Follows latest");
    expect(html).toContain("&lt;script&gt;throw 1&lt;/script&gt;");
    expect(html).toContain("Preview unavailable");
    expect(html).not.toContain("data-preview=");
    expect(html).not.toContain(edit.content);
    expect(html).not.toContain(token);
    expect(html).not.toContain(artifact.id);
    for (const invalid of [
      link.path + "&version=2",
      link.path + "&token=" + token,
      link.path.slice(0, -1) + "%2F",
      link.path.replace(token, "../history"),
      link.path.replace(token, "a".repeat(43)),
    ]) {
      expect((yield* open(invalid)).status).toBe(404);
    }
    expect((yield* request("PUT", path, edit)).status).toBe(200);
    expect((yield* request("POST", share, input, "manager")).status).toBe(409);
    expect(yield* status()).toEqual({
      share: { version: 2, expiresAt: link.expiresAt, followLatest: true },
      canFollowLatest: true,
    });
    expect((yield* request("PATCH", share, { expectedVersion: 2 }, "operator")).status).toBe(403);
    expect((yield* request("PATCH", share, { expectedVersion: 2 }, "manager")).status).toBe(200);
    const live = yield* open(link.path);
    expect(yield* Effect.promise(() => live.text())).toContain(edit.content);
    const replaced = yield* request("POST", share, { expectedVersion: 2 }, "manager");
    const next = decodeLink(yield* Effect.promise(() => replaced.json()));
    expect((yield* open(link.path)).status).toBe(404);
    const revised = yield* open(next.path);
    expect(revised.status).toBe(200);
    const revisedHtml = yield* Effect.promise(() => revised.text());
    expect(revisedHtml).toContain('class="is-preview"');
    expect(revisedHtml).toContain('sandbox="allow-scripts"');
    expect(revisedHtml).not.toContain("throw 1");
    yield* request("DELETE", `${path}?version=2`);
    expect((yield* open(next.path)).status).toBe(404);
    expect(yield* sql`SELECT * FROM matter_bot_artifact_shares`).toEqual([]);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("serves only the latest revision on request without extending link expiry", () =>
  Effect.gen(function* () {
    const { request, open } = yield* setup;
    const created = yield* request("POST", "paused/artifacts", first);
    const { artifact } = decode(yield* Effect.promise(() => created.json()));
    const path = `paused/artifacts/${artifact.id}`;
    const share = `${path}/share`;
    const input = { expectedVersion: 1, followLatest: true };
    expect((yield* request("POST", share, input, "writer")).status).toBe(403);
    const issued = yield* request("POST", share, input, "manager");
    const link = decodeLink(yield* Effect.promise(() => issued.json()));
    expect(link).toMatchObject({ version: 1, followLatest: true });
    yield* TestClock.adjust("167 hours");
    expect((yield* request("PUT", path, edit)).status).toBe(200);
    expect((yield* request("POST", share, input, "manager")).status).toBe(409);
    const status = yield* request("GET", share, undefined, "writer");
    expect(yield* Effect.promise(() => status.json())).toEqual({
      share: { version: 2, expiresAt: link.expiresAt, followLatest: true },
      canFollowLatest: true,
    });
    expect((yield* open(link.path + "&version=1")).status).toBe(404);
    const page = yield* open(link.path);
    const html = yield* Effect.promise(() => page.text());
    expect(html).toContain("Follows latest");
    expect(html).toContain("v2");
    expect(html).toContain(edit.title);
    expect(html).toContain(edit.content);
    expect(html).toContain(Buffer.from(edit.content).toString("base64"));
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).not.toContain("throw 1");
    expect(html).not.toContain(Buffer.from(first.content).toString("base64"));
    expect(html).not.toContain(artifact.id);
    yield* TestClock.adjust("1 hour");
    expect((yield* open(link.path)).status).toBe(404);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("refreshes legacy shares without reusing replaced credentials from older hosts", () =>
  Effect.gen(function* () {
    const { request, sql } = yield* setup;
    const created = yield* request("POST", base, first);
    const { artifact } = decode(yield* Effect.promise(() => created.json()));
    const path = `${base}/${artifact.id}`;
    const share = `${path}/share`;
    const issued = yield* request("POST", share, { expectedVersion: 1 }, "manager");
    const snapshot = decodeLink(yield* Effect.promise(() => issued.json()));
    yield* sql`ALTER TABLE matter_bot_artifact_shares DROP COLUMN follow_latest_hash`;
    const upgraded = yield* setup;
    expect((yield* upgraded.request("PUT", path, edit)).status).toBe(200);
    const page = yield* upgraded.open(snapshot.path);
    expect(yield* Effect.promise(() => page.text())).toContain(edit.content);
    const following = yield* upgraded.request(
      "POST",
      share,
      { expectedVersion: 2, followLatest: true },
      "manager",
    );
    const link = decodeLink(yield* Effect.promise(() => following.json()));
    expect((yield* upgraded.open(snapshot.path)).status).toBe(404);
    // An older host replaces only the original fields, leaving the opt-in column untouched.
    yield* sql`UPDATE matter_bot_artifact_shares SET token_hash='replacement' WHERE artifact_id=${artifact.id}`;
    expect((yield* upgraded.open(link.path)).status).toBe(404);
    expect((yield* upgraded.request("PUT", path, { ...edit, expectedVersion: 2 })).status).toBe(
      200,
    );
    const status = yield* upgraded.request("GET", share, undefined, "writer");
    expect(yield* Effect.promise(() => status.json())).toMatchObject({
      share: { version: 2, followLatest: false },
    });
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

function elements(node: DefaultTreeAdapterTypes.ParentNode): DefaultTreeAdapterTypes.Element[] {
  return node.childNodes.flatMap((child) =>
    tree.isElementNode(child) ? [child, ...elements(child)] : [],
  );
}

it.effect(
  "opens shared JSX in a full-viewport sandbox and authorizes only fixed scripts in srcdoc",
  () =>
    Effect.gen(function* () {
      const { request, open } = yield* setup;
      const content = `export default function Counter() {
        const [count, setCount] = useState(3);
        return <main>
          <button style={{color:"teal"}} onClick={() => setCount(n => n + 1)}>{count}</button>
          <script>untrusted()</script><iframe src="https://example.invalid"></iframe>
          <div style="&lt;/style&gt;&lt;script&gt;untrusted()&lt;/script&gt;"></div>
          <a href="https://example.invalid">Other</a>
        </main>;
      }`;
      const created = yield* request("POST", base, { kind: "react", title: "Counter", content });
      const { artifact } = decode(yield* Effect.promise(() => created.json()));
      const path = `${base}/${artifact.id}`;
      const issued = yield* request("POST", `${path}/share`, { expectedVersion: 1 }, "manager");
      const link = decodeLink(yield* Effect.promise(() => issued.json()));
      const page = yield* open(link.path);
      const html = yield* Effect.promise(() => page.text());
      expect(html).toContain(
        `data:text/plain;charset=utf-8;base64,${Buffer.from(content).toString("base64")}`,
      );
      const policy = page.headers.get("content-security-policy")!;
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("sandbox allow-scripts allow-downloads;");
      expect(policy).toContain("; img-src data:; media-src data:;");
      expect(policy.replace("img-src data:; media-src data:", "")).not.toMatch(
        /allow-same-origin|unsafe-|data:|blob:|https?:/,
      );
      const outer = elements(parse(html));
      const iframe = outer.find((node) => node.tagName === "iframe")!;
      expect(iframe.attrs).toContainEqual({ name: "sandbox", value: "allow-scripts" });
      expect(iframe.attrs).toContainEqual({ name: "referrerpolicy", value: "no-referrer" });
      const frame = iframe.attrs.find((attr) => attr.name === "srcdoc")!.value;
      expect(frame).toContain('data-read="count"');
      expect(frame).toContain("color:teal");
      expect(frame).not.toMatch(/example\.invalid|<iframe|unsafe-|onClick|setCount/);
      const inner = elements(parse(frame));
      const text = (node: DefaultTreeAdapterTypes.Element) =>
        node.childNodes.map((child) => (tree.isTextNode(child) ? child.value : "")).join("");
      const innerScripts = inner.filter((node) => node.tagName === "script").map(text);
      expect(innerScripts).toHaveLength(2);
      expect(innerScripts[0]).toBe(artifactControls);
      expect(innerScripts[1]).toContain("matter:s");
      expect(innerScripts[1]).not.toContain("untrusted");
      for (const tag of ["script", "style"]) {
        const hashNodes = (nodes: ReadonlyArray<DefaultTreeAdapterTypes.Element>) =>
          Effect.forEach(
            nodes.filter((node) => node.tagName === tag),
            (node) =>
              Effect.promise(() =>
                crypto.subtle.digest("SHA-256", new TextEncoder().encode(text(node))),
              ).pipe(Effect.map((d) => `'sha256-${Buffer.from(d).toString("base64")}'`)),
          );
        const outerHashes = yield* hashNodes(outer);
        const innerHashes = yield* hashNodes(inner);
        expect(policy.split(`${tag}-src `)[1]!.split(";")[0]).toBe(
          [...outerHashes, ...innerHashes].join(" "),
        );
        expect(frame).toContain(`${tag}-src ${innerHashes.join(" ")}`);
      }
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("revokes on replacement, explicit removal, add-on disablement and seven-day expiry", () =>
  Effect.gen(function* () {
    const { request, open, addon, lifecycle } = yield* setup;
    const created = yield* request("POST", base, first);
    const { artifact } = decode(yield* Effect.promise(() => created.json()));
    const share = `${base}/${artifact.id}/share`;
    const publish = (followLatest = false) =>
      request("POST", share, { expectedVersion: 1, followLatest }, "manager").pipe(
        Effect.flatMap((res) => Effect.promise(() => res.json())),
        Effect.map(decodeLink),
      );
    const original = yield* publish(true);
    const replacement = yield* publish();
    expect((yield* open(original.path)).status).toBe(404);
    expect((yield* open(replacement.path)).status).toBe(200);
    const deleted = yield* request("DELETE", share);
    expect(yield* Effect.promise(() => deleted.json())).toEqual({ ok: true });
    expect((yield* open(replacement.path)).status).toBe(404);
    const disabled = yield* publish(true);
    addon.enabled = false;
    expect((yield* open(disabled.path)).status).toBe(404);
    addon.enabled = true;
    addon.updatedAt = "2026-12-02T00:00:00Z";
    expect((yield* open(disabled.path)).status).toBe(404);
    const beforeRestore = yield* publish();
    lifecycle.lastRestore = { archivedAt: "2026-12-03T00:00:00Z", awaitingResume: true };
    expect((yield* open(beforeRestore.path)).status).toBe(404);
    const restored = yield* request("GET", share, undefined, "writer");
    expect(yield* Effect.promise(() => restored.json())).toEqual({
      share: null,
      canFollowLatest: true,
    });
    const expiring = yield* publish();
    yield* TestClock.adjust("167 hours");
    expect((yield* open(expiring.path)).status).toBe(200);
    yield* TestClock.adjust("1 hour");
    expect((yield* open(expiring.path)).status).toBe(404);
    const status = yield* request("GET", share, undefined, "writer");
    expect(yield* Effect.promise(() => status.json())).toEqual({
      share: null,
      canFollowLatest: true,
    });
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("renders only inert Markdown formatting and preserves the exact download", () =>
  Effect.gen(function* () {
    const { request, open } = yield* setup;
    const content =
      "## Notes\r\n\r\n**Ready**\n\n| Status |\n|---|\n| ✓ |\n\n![photo](https://example.org/track) [link](javascript:bad)\n\n<script>alert(1)</script>\n";
    const created = yield* request("POST", base, {
      kind: "doc",
      title: "</title><img src=x>",
      content,
    });
    const { artifact } = decode(yield* Effect.promise(() => created.json()));
    const issued = yield* request(
      "POST",
      `${base}/${artifact.id}/share`,
      { expectedVersion: 1 },
      "manager",
    );
    const link = decodeLink(yield* Effect.promise(() => issued.json()));
    const page = yield* open(link.path);
    expect(page.headers.get("cache-control")).toContain("no-store");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    const policy = page.headers.get("content-security-policy");
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'sha256-");
    expect(policy).not.toMatch(/allow-same-origin|unsafe-inline|img-src/);
    const html = yield* Effect.promise(() => page.text());
    expect(html).toContain("<h3>Notes</h3>");
    expect(html).toContain("<strong>Ready</strong>");
    expect(html).toContain("<th>Status</th>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toMatch(/<img|javascript:|example.org|<script>alert/);
    expect(html).toContain(
      `data:text/plain;charset=utf-8;base64,${Buffer.from(content).toString("base64")}`,
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
