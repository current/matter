import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  AuthSessionId,
  MatterBotArtifactDetail,
  MatterBotArtifactShareResult,
  type MatterBot,
} from "@t3tools/contracts";
import { artifactControls } from "@t3tools/shared/matterArtifactJsx";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import { defaultTreeAdapter as tree, parse, type DefaultTreeAdapterTypes } from "parse5";
import * as Auth from "../../../auth/EnvironmentAuth.ts";
import * as Addons from "../../../bots/AddonConfigService.ts";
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
            headers.authorization === "reader"
              ? ["orchestration:read"]
              : headers.authorization === "manager"
                ? ["orchestration:operate", "orchestration:read", "access:write"]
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
  const { handler, dispose } = HttpRouter.toWebHandler(
    Http.layer.pipe(
      Layer.provide([bots, addons, NodeCrypto.layer, Layer.succeed(SqlClient.SqlClient, sql)]),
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
  return { sql, request, open, addon, lifecycle };
});

const decode = Schema.decodeUnknownSync(Schema.Struct({ artifact: MatterBotArtifactDetail }));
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

const decodeLink = Schema.decodeUnknownSync(MatterBotArtifactShareResult);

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
    expect(link.followLatest).toBe(false);
    expect(link.path).toMatch(/^\/api\/mattr\/shared-artifact\?token=[\w-]{43}$/);
    const token = link.path.split("=")[1]!;
    const rows = yield* sql`SELECT * FROM matter_bot_artifact_shares`;
    expect(rows).toMatchObject([{ token_hash: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    expect(JSON.stringify(rows)).not.toContain(token);
    expect((yield* request("PUT", path, edit)).status).toBe(200);
    expect((yield* request("POST", share, input, "manager")).status).toBe(409);
    expect(yield* status()).toEqual({
      share: { version: 1, expiresAt: link.expiresAt, followLatest: false },
      canFollowLatest: true,
    });
    const page = yield* open(link.path);
    expect(page.status).toBe(200);
    const html = yield* Effect.promise(() => page.text());
    expect(html).toContain("Fixed snapshot");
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
    const replaced = yield* request("POST", share, { expectedVersion: 2 }, "manager");
    const next = decodeLink(yield* Effect.promise(() => replaced.json()));
    expect((yield* open(link.path)).status).toBe(404);
    const revised = yield* open(next.path);
    expect(revised.status).toBe(200);
    const revisedHtml = yield* Effect.promise(() => revised.text());
    expect(revisedHtml).toContain('data-sandbox=""');
    expect(revisedHtml).toContain("script-src 'none'");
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
    expect(html).toContain("Version 2");
    expect(html).toContain(edit.title);
    expect(html).toContain(edit.content);
    expect(html).toContain(Buffer.from(edit.content).toString("base64"));
    expect(html).toContain('data-sandbox=""');
    expect(html).not.toContain("throw 1");
    expect(html).not.toContain(Buffer.from(first.content).toString("base64"));
    expect(html).not.toContain(artifact.id);
    yield* TestClock.adjust("1 hour");
    expect((yield* open(link.path)).status).toBe(404);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("keeps existing snapshots and replacements issued by older hosts pinned", () =>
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
    expect(yield* Effect.promise(() => page.text())).toContain("Version 1");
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
  "keeps shared JSX inert until opt-in and authorizes only the fixed controls in srcdoc",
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
      expect((yield* request("PUT", path, edit)).status).toBe(200);
      const page = yield* open(link.path);
      const html = yield* Effect.promise(() => page.text());
      expect(html).not.toContain(edit.content);
      expect(html).toContain(
        `data:text/plain;charset=utf-8;base64,${Buffer.from(content).toString("base64")}`,
      );
      const policy = page.headers.get("content-security-policy")!;
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("sandbox allow-scripts allow-downloads;");
      expect(policy).not.toMatch(/allow-same-origin|unsafe-|data:|blob:|https?:/);
      const outer = elements(parse(html));
      expect(outer.some((node) => node.tagName === "iframe")).toBe(false);
      const stage = outer.find((node) => node.attrs.some((attr) => attr.name === "data-preview"))!;
      expect(stage.attrs).toContainEqual({ name: "data-sandbox", value: "allow-scripts" });
      const frame = stage.attrs.find((attr) => attr.name === "data-preview")!.value;
      expect(frame).toContain('data-read="count"');
      expect(frame).toContain("color:teal");
      expect(frame).not.toMatch(/example\.invalid|<iframe|unsafe-|onClick|setCount/);
      const inner = elements(parse(frame));
      const text = (node: DefaultTreeAdapterTypes.Element) =>
        node.childNodes.map((child) => (tree.isTextNode(child) ? child.value : "")).join("");
      expect(inner.filter((node) => node.tagName === "script").map(text)).toEqual([
        artifactControls,
      ]);
      for (const tag of ["script", "style"]) {
        const hashes = [];
        for (const node of [...outer, ...inner]) {
          if (node.tagName !== tag) continue;
          const bytes = new TextEncoder().encode(text(node));
          const digest = yield* Effect.promise(() => crypto.subtle.digest("SHA-256", bytes));
          hashes.push(`'sha256-${Buffer.from(digest).toString("base64")}'`);
        }
        expect(policy.split(`${tag}-src `)[1]!.split(";")[0]).toBe(hashes.join(" "));
        expect(frame).toContain(`${tag}-src ${hashes.at(-1)}`);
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
    expect(policy).not.toMatch(/allow-same-origin|unsafe-inline/);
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
