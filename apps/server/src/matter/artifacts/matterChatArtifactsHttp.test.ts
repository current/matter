import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { MatterArtifactShareOrigin } from "@t3tools/contracts/matterArtifactLinks";
import {
  MatterChatArtifactShare,
  MatterChatArtifactDetail,
} from "@t3tools/contracts/matterChatArtifacts";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Clock from "effect/Clock";
import * as TestClock from "effect/testing/TestClock";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { vi } from "vite-plus/test";
import * as Auth from "../../auth/EnvironmentAuth.ts";
import * as Addons from "../../bots/AddonConfigService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Settings from "../../serverSettings.ts";
import { PreviewBrowser } from "../../preview/PreviewBrowser.ts";
import { MatterBotService } from "../bots/MatterBotService.ts";
import * as BotHttp from "../bots/artifacts/matterBotArtifactsHttp.ts";
import * as Pdf from "../bots/artifacts/artifactPdf.ts";
import * as Shares from "./MatterChatArtifactShares.ts";
import * as Http from "./matterChatArtifactsHttp.ts";

const domain = "https://share.example.com";
const setup = Effect.gen(function* () {
  const root = Layer.unwrap(
    Effect.map(Http.rootReader, (reader) =>
      HttpRouter.add(
        "GET",
        "*",
        reader.pipe(Effect.map((r) => r ?? HttpServerResponse.text("app"))),
      ),
    ),
  ).pipe(Layer.provide(Shares.layer));
  const { handler, dispose } = HttpRouter.toWebHandler(
    Layer.mergeAll(Http.layer, BotHttp.layer, root).pipe(
      Layer.provide([
        Layer.succeed(PreviewBrowser, {
          installed: Effect.succeedSome("/test/browser"),
          executable: Effect.die("PDF export must not install a browser"),
        }),
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the cross-owner collision needs a bot identity without a running bot provider
        Layer.mock(MatterBotService)({ get: (id) => Effect.succeed({ id } as MatterBot) }),
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- pin the bot enablement stamp independently of host add-on settings
        Layer.mock(Addons.AddonConfigService)({
          manifests: [],
          getEnablement: (id) =>
            Effect.succeed({
              id,
              enabled: true,
              enablementSource: "user" as const,
              updatedAt: null,
            }),
        }),
        Sqlite.layerMemory,
        NodeCrypto.layer,
        Settings.layerTest({ customShareDomain: domain }),
      ]),
      Layer.provideMerge(Layer.succeed(Clock.Clock, yield* Clock.Clock)),
      Layer.provideMerge(
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- exercise scoped principals and anonymous reads without an auth server
        Layer.mock(Auth.EnvironmentAuth)({
          authenticateHttpRequest: ({ headers }) =>
            headers.authorization
              ? Effect.succeed({
                  sessionId: AuthSessionId.make("test"),
                  subject: "test",
                  method: "bearer-access-token" as const,
                  scopes: [
                    ...(headers.authorization === "reader"
                      ? []
                      : ["orchestration:operate" as const]),
                    "orchestration:read",
                    ...(headers.authorization === "manager" ? ["access:write" as const] : []),
                  ],
                })
              : Effect.fail(new Auth.ServerAuthMissingCredentialError()),
        }),
      ),
    ),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  return (
    path: string,
    method = "GET",
    body?: unknown,
    auth = "manager",
    host = "app.example.com",
    extraHeaders?: Record<string, string>,
  ) =>
    Effect.promise(() =>
      handler(
        new Request("https://" + host + path, {
          method,
          headers: {
            host,
            "content-type": "application/json",
            ...(auth ? { authorization: auth } : {}),
            ...extraHeaders,
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      ),
    );
});
const base = "/api/mattr/threads/alpha/artifacts";
const first = { kind: "doc", title: "Original", content: "Private text" };
const edit = { expectedVersion: 1, title: "Updated", content: "New text" };
const decodeArtifact = Schema.decodeUnknownEffect(
  Schema.Struct({ artifact: MatterChatArtifactDetail }),
);
const decodeBot = Schema.decodeUnknownEffect(
  Schema.Struct({ artifact: Schema.Struct({ id: Schema.String }) }),
);
const decodeLink = Schema.decodeUnknownEffect(MatterChatArtifactShare);
const artifact = Effect.fnUntraced(function* (res: Response) {
  return (yield* decodeArtifact(yield* Effect.promise(() => res.json()))).artifact;
});
const link = Effect.fnUntraced(function* (res: Response) {
  expect(res.status).toBe(200);
  return yield* decodeLink(yield* Effect.promise(() => res.json()));
});
it("accepts only HTTPS origins", () => {
  const valid = Schema.is(MatterArtifactShareOrigin);
  expect(valid(domain)).toBe(true);
  expect(valid(domain + ":8443")).toBe(true);
  for (const value of [
    "http://example.com",
    "https://user@host",
    domain + ":0",
    domain + ":0443",
    domain + ":443",
    domain + ":99999",
    domain + "/path",
    domain + "?q",
    domain + "#x",
    domain + "/",
    domain + "\\x",
  ])
    expect(valid(value)).toBe(false);
});
it.effect("isolates threads and PDF revisions while updating active links until trash", () =>
  Effect.gen(function* () {
    const request = yield* setup;
    expect((yield* request(base, "GET", undefined, "")).status).toBe(401);
    const doc = yield* artifact(yield* request(base, "POST", first));
    const path = base + "/" + doc.id;
    expect((yield* request(path.replace("alpha", "beta"))).status).toBe(404);
    expect(
      (yield* request(path + "/share", "POST", { expectedVersion: 1 }, "operator")).status,
    ).toBe(403);
    const asReader = (url: string, method?: string) =>
      Effect.map(request(url, method, undefined, "reader"), ({ status }) => status);
    expect(yield* asReader(base)).toBe(200);
    expect(yield* asReader(path)).toBe(200);
    expect(yield* asReader(path + "/versions")).toBe(200);
    expect(yield* asReader(base + "?trash=true")).toBe(403);
    expect(yield* asReader(path + "/share")).toBe(403);
    expect(yield* asReader(path, "DELETE")).toBe(403);
    const share = yield* link(yield* request(path + "/share", "POST", { expectedVersion: 1 }));
    expect(share.url).toBe(domain + "/a/t/" + share.token);
    const status = yield* request(path + "/share");
    expect(yield* Effect.promise(() => status.json())).toEqual({
      share: { ...share, token: "", url: "", fallbackUrl: "" },
    });
    expect((yield* artifact(yield* request(path, "PATCH", edit))).version).toBe(2);
    expect((yield* request(path, "PATCH", edit)).status).toBe(409);
    expect((yield* artifact(yield* request(path + "?version=1"))).content).toBe(first.content);
    const history = yield* request(path + "/versions");
    expect(yield* Effect.promise(() => history.json())).toMatchObject({
      versions: [{ version: 2 }, { version: 1 }],
    });
    const open = () => request(new URL(share.url).pathname, "GET", undefined, "");
    const page = yield* open();
    expect(yield* Effect.promise(() => page.text())).toContain(edit.content);
    const updated = yield* request(path + "/share");
    expect(yield* Effect.promise(() => updated.json())).toEqual({
      share: { ...share, version: 2, token: "", url: "", fallbackUrl: "" },
    });
    const retry = (expectedVersion: number, auth = "manager") =>
      request(path + "/share", "PATCH", { expectedVersion }, auth);
    expect((yield* retry(2, "operator")).status).toBe(403);
    expect((yield* retry(1)).status).toBe(409);
    expect((yield* retry(2)).status).toBe(200);
    const printer = vi.spyOn(Pdf, "renderArtifactPdf").mockResolvedValue(Buffer.from("%PDF-1.7"));
    try {
      const pdf = yield* request(path + "/pdf?version=1");
      expect(pdf.headers.get("content-type")).toContain("application/pdf");
      expect(printer.mock.calls[0]?.slice(1, 3)).toEqual([first.title, first.content]);
    } finally {
      printer.mockRestore();
    }
    expect((yield* request(path, "DELETE")).status).toBe(200);
    expect((yield* request(path)).status).toBe(404);
    const trash = yield* request(base + "?trash=true");
    expect(yield* Effect.promise(() => trash.json())).toMatchObject({
      artifacts: [{ id: doc.id, version: 2 }],
    });
    expect((yield* request(path + "?purge=true&version=1", "DELETE")).status).toBe(409);
    expect((yield* artifact(yield* request(path + "/restore", "POST"))).version).toBe(2);
    expect((yield* artifact(yield* request(path + "?version=1"))).content).toBe(first.content);
    expect((yield* open()).status).toBe(404);
    yield* request(path, "DELETE");
    expect((yield* request(path + "?purge=true", "DELETE")).status).toBe(200);
    expect((yield* request(path + "/restore", "POST")).status).toBe(404);
  }),
);
it.effect(
  "shares a single slug namespace across chats and bots and honors expiry, host and revocation",
  () =>
    Effect.gen(function* () {
      const request = yield* setup;
      const path =
        base + "/" + (yield* artifact(yield* request(base, "POST", { ...first, kind: "html" }))).id;
      const publish = (slug: string) =>
        request(path + "/share", "POST", {
          expectedVersion: 1,
          slug,
          followLatest: true,
          expiresInDays: null,
        });
      for (const slug of ["api", "OAuth", "settings", "assets", "-abc", "a", "a/b", "a".repeat(65)])
        expect((yield* publish(slug)).status).toBe(400);
      const s = yield* link(yield* publish("RoadMap"));
      expect(s.url).toBe(domain + "/roadmap");
      expect(s.fallbackUrl).toBe("https://app.example.com/a/roadmap");
      expect(s.expiresAt).toBeNull();
      const second = yield* artifact(yield* request(base, "POST", first));
      expect(
        (yield* request(base + "/" + second.id + "/share", "POST", {
          expectedVersion: 1,
          slug: "roadmap",
        })).status,
      ).toBe(409);
      const open = (p: string, host = "share.example.com", extraHeaders?: Record<string, string>) =>
        request(p, "GET", undefined, "", host, extraHeaders);
      const app = yield* open("/roadmap", "app.example.com");
      expect(yield* Effect.promise(() => app.text())).toBe("app");
      // Mismatched port or spoofed forwarded host from non-loopback must not serve artifacts.
      const wrongPort = yield* open("/roadmap", "share.example.com:8443");
      expect(yield* Effect.promise(() => wrongPort.text())).toBe("app");
      const spoofed = yield* open("/roadmap", "app.example.com", {
        "x-forwarded-host": "share.example.com",
      });
      expect(yield* Effect.promise(() => spoofed.text())).toBe("app");
      expect((yield* open("/roadmap", "SHARE.EXAMPLE.COM:443")).status).toBe(200);
      for (const path of [
        "/api",
        "/ws",
        "/oauth",
        "/.well-known/openid-configuration",
        "/settings",
      ]) {
        const reserved = yield* open(path);
        expect(yield* Effect.promise(() => reserved.text())).toBe("app");
      }
      const bot = "/api/mattr/native-bots/scout/artifacts";
      const response = yield* request(bot, "POST", first);
      const botId = (yield* decodeBot(yield* Effect.promise(() => response.json()))).artifact.id;
      const botShare = bot + "/" + botId + "/share";
      const claim = () => request(botShare, "POST", { expectedVersion: 1, slug: "roadmap" });
      expect((yield* claim()).status).toBe(409);
      yield* request(path, "PATCH", edit);
      for (const p of ["/roadmap", "/a/roadmap", "/a/t/" + s.token]) {
        const page = yield* open(p);
        expect(page.status).toBe(200);
        expect(page.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
        expect(page.headers.get("referrer-policy")).toBe("no-referrer");
        expect(page.headers.get("x-content-type-options")).toBe("nosniff");
        const html = yield* Effect.promise(() => page.text());
        expect(html).toContain("v2");
        expect(html).toContain(edit.content);
      }
      const rotated = yield* link(
        yield* request(path + "/share", "POST", {
          expectedVersion: 2,
          slug: "revised",
          expiresInDays: 1,
        }),
      );
      expect(rotated.slug).toBe("revised");
      expect((yield* open("/a/t/" + s.token)).status).toBe(404);
      const claimed = yield* claim();
      expect(yield* Effect.promise(() => claimed.json())).toMatchObject({
        url: domain + "/roadmap",
      });
      expect((yield* open("/roadmap")).status).toBe(200);
      expect(
        (yield* request(path + "/share", "POST", { expectedVersion: 2, slug: "roadmap" })).status,
      ).toBe(409);
      yield* request(botShare, "DELETE");
      expect((yield* open("/roadmap")).status).toBe(404);
      yield* TestClock.adjust("2 days");
      expect((yield* open("/revised")).status).toBe(404);
      yield* request(path + "/share", "POST", { expectedVersion: 2, slug: "revised" });
      yield* request(path + "/share", "DELETE");
      expect((yield* open("/revised")).status).toBe(404);
      // Competing claims on the same slug must yield one winner and one conflict without silent overwrite.
      const raced = yield* Effect.all(
        [
          request(path + "/share", "POST", { expectedVersion: 2, slug: "race-slug" }),
          request(base + "/" + second.id + "/share", "POST", {
            expectedVersion: 1,
            slug: "race-slug",
          }),
        ],
        { concurrency: "unbounded" },
      );
      expect(raced.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((yield* open("/race-slug")).status).toBe(200);
    }),
);
