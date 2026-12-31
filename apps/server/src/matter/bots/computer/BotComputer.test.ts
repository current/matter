// oxlint-disable effecttsgo/node-builtin-import -- Random step ids for the route checks.
import * as NodeCrypto from "node:crypto";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { AuthClientSession } from "@t3tools/contracts/auth";
import { AuthSessionId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MatterDesktopDocuments, matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type { PeerLink } from "@t3tools/contracts/peerLink";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { readDocumentArchiveResponse } from "@t3tools/shared/matterDocumentArchive";
import * as Schema from "effect/Schema";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import type { BrowserContext, Page } from "playwright-core";
import { vi } from "vite-plus/test";
import * as Auth from "../../../auth/EnvironmentAuth.ts";
import { ServerEnvironmentIdentity } from "../../../environment/ServerEnvironment.ts";
import { runMigrations } from "../../../persistence/Migrations.ts";
import { SessionStore } from "../../../auth/SessionStore.ts";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Config from "../../../config.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as Launch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import { PeerLinks } from "../../../peer/PeerLinks.ts";
import * as Folders from "../../../project/ManagedProjectFolders.ts";
import * as Bots from "../MatterBotService.ts";
import * as Store from "../MatterBotStore.ts";
import * as Computer from "./BotComputer.ts";
import * as Http from "./botComputerHttp.ts";
import * as Documents from "./desktopDocuments.ts";
import * as Desktop from "./BotDesktop.ts";
import * as Workspace from "./BotWorkspace.ts";
import * as Egress from "./egress.ts";
import * as Login from "./login.ts";
import * as StepFrames from "./botStepFrames.ts";

const owner = AuthSessionId.make("owner");

const setup = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const session: AuthClientSession = {
    sessionId: owner,
    subject: "owner",
    method: "bearer-access-token",
    client: { deviceType: "desktop" },
    scopes: ["orchestration:read", "orchestration:operate", "access:write"],
    issuedAt: now,
    expiresAt: DateTime.add(now, { hours: 1 }),
    lastConnectedAt: null,
    connected: false,
    current: false,
  };
  let active = true;
  let peer: PeerLink = {
    environmentId: EnvironmentId.make("mac"),
    label: "Mac",
    urls: ["https://mac.invalid"],
    access: "full-access",
    linkedAt: now,
    expiresAt: session.expiresAt,
    lastReachedAt: null,
    lastError: null,
  };
  const services = yield* Layer.build(
    Bots.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Addons.layer,
          Store.layer,
          Layer.mock(Launch.ThreadLaunchService)({}),
          Layer.mock(Threads.ThreadManagementService)({}),
          Layer.mock(EventSink.EventSinkV2)({}),
          Layer.mock(Folders.ManagedProjectFolders)({ namedProjectsRoot: "/projects" }),
          Layer.mock(PeerLinks)({
            disabled: undefined,
            get: () => Effect.succeedSome(peer),
            resolve: () =>
              Effect.succeed({
                link: peer,
                url: "https://mac.invalid",
                token: "",
                capabilities: { repositoryIdentity: false },
              }),
          }),
          Layer.mock(ServerEnvironmentIdentity)({
            getEnvironmentId: Effect.succeed(EnvironmentId.make("linux-host")),
          }),
          Layer.mock(SessionStore)({
            cookieName: "test-session",
            legacyCookieName: undefined,
            listActive: () =>
              Effect.succeed(
                active ? [session, { ...session, sessionId: AuthSessionId.make("second") }] : [],
              ),
          }),
        ),
      ),
      Layer.provideMerge(Config.layerTest(process.cwd(), { prefix: "bot-computer-" })),
      Layer.provideMerge(FetchHttpClient.layer),
      Layer.provide(NodeServices.layer),
      Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
    ),
  );
  const store = Context.get(services, Store.MatterBotStore);
  const create = (name: string) =>
    store.create(
      {
        name,
        rolePrompt: "Read releases",
        grants: { delegate: false, createBots: false, browser: false, messageBots: false },
        model: "test",
        avatar: { kind: "mascot", shape: 2, color: "cyan" },
        providerInstanceId: ProviderInstanceId.make("test"),
      },
      "user",
    );
  const enable = Context.get(services, Addons.AddonConfigService).setEnabled({
    id: "matter-bots",
    enabled: true,
  });
  const withBrowser = Effect.fnUntraced(function* (name: string) {
    yield* enable;
    const bot = yield* create(name);
    return yield* store.update(bot.id, { grants: { ...bot.grants, browser: true } });
  });
  return {
    session,
    sessions: Context.get(services, SessionStore),
    start: Layer.build(Computer.layer).pipe(
      Effect.provide(services),
      Effect.map(Context.get(Computer.BotComputer)),
    ),
    bots: Context.get(services, Bots.MatterBotService),
    store,
    enable,
    create,
    withBrowser,
    sql: Context.get(services, SqlClient.SqlClient),
    downgrade: () => {
      peer = { ...peer, access: "read-only" };
    },
    revoke: () => {
      active = false;
    },
  };
});

const desktop = () => {
  let connected = true;
  return {
    context: {
      browser: () => ({ isConnected: () => connected }),
      isClosed: () => !connected,
      once: vi.fn(),
      pages: () => [{}],
    } as unknown as BrowserContext,
    watch: "watch",
    control: "control",
    disconnect: () => {
      connected = false;
    },
    close: vi.fn(async () => {
      connected = false;
    }),
  };
};

it.effect("parks sign-in and browser actions until the controlling session gives back", () =>
  Effect.gen(function* () {
    const { start, create, bots, store, enable, revoke } = yield* setup;
    const computer = yield* start;
    const bot = yield* create("Scout");
    expect((yield* Effect.flip(computer.allowed(bot.id))).reason).toBe("disabled");
    yield* enable;
    expect((yield* Effect.flip(computer.allowed(bot.id))).reason).toBe("forbidden");
    const enabled = yield* store.update(bot.id, { grants: { ...bot.grants, browser: true } });
    yield* computer.signIn(bot.id, "example.org");
    expect(yield* bots.withActivity(enabled)).toMatchObject({
      activity: "needs-you",
      signInSite: "example.org",
    });
    expect(yield* Effect.flip(computer.run(enabled, Effect.succeed("done")))).toMatchObject({
      reason: "humanControl",
    });
    const parked = yield* bots
      .awaitComputer(bot.id)
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* computer.changeControl(bot.id, owner, true);
    expect(parked.pollUnsafe()).toBeUndefined();
    for (const take of [true, false]) {
      expect(
        (yield* Effect.flip(computer.changeControl(bot.id, "another-device", take))).reason,
      ).toBe("conflict");
    }
    yield* computer.changeControl(bot.id, owner, false);
    yield* Fiber.join(parked);
    expect(yield* computer.state(bot.id)).toEqual({ controller: null, site: null, egress: null });
    expect(yield* computer.run(enabled, Effect.succeed("done"))).toBe("done");
    yield* computer.changeControl(bot.id, owner, true);
    revoke();
    yield* bots.awaitComputer(bot.id);
    expect((yield* computer.state(bot.id)).controller).toBeNull();
  }),
);

it.effect(
  "restores the held profile after a lost viewer and restart, draining input before resume",
  () =>
    Effect.gen(function* () {
      const { start, withBrowser, bots } = yield* setup;
      const bot = yield* withBrowser("Scout");
      const first = desktop();
      const next = desktop();
      using launch = vi
        .spyOn(Desktop, "launchBotDesktop")
        .mockResolvedValueOnce(first)
        .mockResolvedValue(next);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const computer = yield* start;
          yield* computer.signIn(bot.id, "example.org");
          yield* computer.changeControl(bot.id, owner, true);
          expect((yield* Effect.scoped(computer.attach(bot.id, owner, true))).url).toBe("control");
          expect((yield* computer.state(bot.id)).controller).toBe(owner);
        }),
      );
      expect(first.close).toHaveBeenCalledOnce();
      const computer = yield* start;
      expect((yield* Effect.scoped(computer.attach(bot.id, "other", true))).url).toBe("watch");
      expect((yield* Effect.scoped(computer.attach(bot.id, owner, false))).url).toBe("watch");
      expect(launch.mock.calls[1]?.slice(0, 3)).toEqual([
        launch.mock.calls[0]![0],
        undefined,
        "example.org",
      ]);
      expect((yield* Effect.flip(computer.run(bot, Effect.void))).reason).toBe("humanControl");
      expect((yield* Effect.flip(computer.desktop(bot))).reason).toBe("conflict");
      const parked = yield* bots
        .awaitComputer(bot.id)
        .pipe(Effect.forkChild({ startImmediately: true }));
      const giveBack = yield* Effect.scoped(
        Effect.gen(function* () {
          const viewer = yield* computer.attach(bot.id, owner, true);
          expect(viewer.url).toBe("control");
          const returning = yield* computer
            .changeControl(bot.id, owner, false)
            .pipe(Effect.forkChild());
          yield* viewer.stopped;
          expect((yield* computer.state(bot.id)).controller).toBe(owner);
          expect(parked.pollUnsafe()).toBeUndefined();
          return returning;
        }),
      );
      yield* Fiber.join(giveBack);
      yield* Fiber.join(parked);
      expect((yield* computer.state(bot.id)).site).toBeNull();
    }),
);

it.effect("discards a sign-in callback that arrives while its bot is paused", () =>
  Effect.gen(function* () {
    const { start, withBrowser, store } = yield* setup;
    const bot = yield* withBrowser("Scout");
    const computer = yield* start;
    yield* store.update(bot.id, { enabled: false });
    yield* computer.signIn(bot.id, "example.org");
    yield* store.update(bot.id, { enabled: true });
    expect((yield* computer.state(bot.id)).site).toBeNull();
  }),
);

it.effect("detects a sign-in even on a failed action and leaves it cleared after Give back", () =>
  Effect.gen(function* () {
    const { start, withBrowser, bots } = yield* setup;
    const bot = yield* withBrowser("Scout");
    using _launch = vi.spyOn(Desktop, "launchBotDesktop").mockResolvedValue(desktop());
    using _signIn = vi.spyOn(Login, "signInSite").mockResolvedValue("example.org");
    const computer = yield* start;
    const action = computer.desktop(bot).pipe(Effect.andThen(Effect.fail("navigation failed")));
    expect(yield* Effect.flip(computer.run(bot, action))).toBe("navigation failed");
    expect((yield* computer.state(bot.id)).site).toBe("example.org");
    const first = (yield* bots.withActivity(bot)).signInAt;
    expect(first).toBeDefined();
    yield* computer.changeControl(bot.id, owner, true);
    yield* computer.changeControl(bot.id, owner, false);
    yield* computer.signIn(bot.id, "example.org");
    yield* TestClock.adjust("10 seconds");
    expect((yield* computer.state(bot.id)).site).toBeNull();
    yield* computer.run(bot, Effect.void);
    expect((yield* computer.state(bot.id)).site).toBe("example.org");
    // A new hold is a new item: a snooze of the first must not quiet it.
    const second = (yield* bots.withActivity(bot)).signInAt;
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
  }),
);

it.effect(
  "does not hand control to a viewer while a cancelled browser action is still running",
  () =>
    Effect.gen(function* () {
      const { start, withBrowser } = yield* setup;
      const bot = yield* withBrowser("Scout");
      const computer = yield* start;
      const started = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      const acting = yield* computer
        .run(
          bot,
          Effect.promise(() => {
            started.resolve();
            return finish.promise;
          }),
        )
        .pipe(Effect.forkChild());
      yield* Effect.promise(() => started.promise);
      yield* Fiber.interrupt(acting).pipe(Effect.forkChild({ startImmediately: true }));
      const takeover = yield* computer
        .changeControl(bot.id, owner, true)
        .pipe(Effect.forkChild({ startImmediately: true }));
      yield* TestClock.adjust(0);
      const controller = (yield* computer.state(bot.id)).controller;
      finish.resolve();
      expect(controller).toBeNull();
      yield* Fiber.join(takeover);
      expect((yield* computer.state(bot.id)).controller).toBe(owner);
    }),
);

it.effect("drains an expired controller's stream before the bot can act again", () =>
  Effect.gen(function* () {
    const { start, withBrowser, revoke } = yield* setup;
    const bot = yield* withBrowser("Scout");
    using _launch = vi.spyOn(Desktop, "launchBotDesktop").mockResolvedValue(desktop());
    using _signIn = vi.spyOn(Login, "signInSite").mockResolvedValue(null);
    const computer = yield* start;
    yield* computer.changeControl(bot.id, owner, true);
    let acted = false;
    const resume = yield* Effect.scoped(
      Effect.gen(function* () {
        const viewer = yield* computer.attach(bot.id, owner, true);
        revoke();
        const pending = yield* computer
          .run(
            bot,
            Effect.sync(() => {
              acted = true;
            }),
          )
          .pipe(Effect.forkChild());
        yield* viewer.stopped;
        expect(acted).toBe(false);
        return pending;
      }),
    );
    yield* Fiber.join(resume);
    expect(acted).toBe(true);
  }),
);

it.effect("retires a disconnected desktop and keeps sweeping after a close failure", () =>
  Effect.gen(function* () {
    const { start, withBrowser } = yield* setup;
    const bot = yield* withBrowser("Scout");
    const first = desktop();
    const second = desktop();
    const third = desktop();
    using launch = vi
      .spyOn(Desktop, "launchBotDesktop")
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
      .mockResolvedValue(third);
    const computer = yield* start;
    yield* computer.desktop(bot);
    first.disconnect();
    yield* computer.desktop(bot);
    expect(first.close).toHaveBeenCalledOnce();
    second.close.mockRejectedValueOnce(new Error("already gone"));
    yield* TestClock.adjust("6 minutes");
    expect(second.close).toHaveBeenCalledOnce();
    yield* computer.desktop(bot);
    expect(launch).toHaveBeenCalledTimes(3);
    yield* TestClock.adjust("6 minutes");
    expect(third.close).toHaveBeenCalledOnce();
  }),
);

it.effect(
  "protects a second viewer and a sign-in from sleep, and invalidates stale control recovery",
  () =>
    Effect.gen(function* () {
      const { start, withBrowser } = yield* setup;
      const bot = yield* withBrowser("River");
      const live = desktop();
      using _launch = vi.spyOn(Desktop, "launchBotDesktop").mockResolvedValue(live);
      const computer = yield* start;
      expect(computer.status(bot.id)).toMatchObject({ awake: false, viewers: 0 });
      yield* computer.power(bot.id, owner, true);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* computer.attach(bot.id, "second", true);
          expect(computer.status(bot.id)).toMatchObject({ awake: true, viewers: 1 });
          expect((yield* Effect.flip(computer.power(bot.id, owner, false))).reason).toBe(
            "conflict",
          );
        }),
      );
      yield* computer.run(bot, computer.signIn(bot.id, "example.org"));
      yield* computer.changeControl(bot.id, owner, true);
      expect(yield* computer.recovery(bot.id, owner)).toBeUndefined();
      yield* TestClock.adjust("31 seconds");
      const stale = yield* computer.recovery(bot.id, owner);
      expect(stale).toBeTruthy();
      yield* Effect.scoped(computer.attach(bot.id, owner, true));
      expect(
        (yield* Effect.flip(computer.changeControl(bot.id, "second", true, stale))).reason,
      ).toBe("conflict");
      yield* TestClock.adjust("31 seconds");
      const current = yield* computer.recovery(bot.id, owner);
      expect(current).not.toBe(stale);
      yield* computer.changeControl(bot.id, "second", true, current);
      expect(yield* computer.state(bot.id)).toMatchObject({
        controller: "second",
        site: "example.org",
      });
      expect((yield* Effect.flip(computer.power(bot.id, "second", false))).reason).toBe("conflict");
      yield* computer.changeControl(bot.id, "second", false);
      yield* computer.power(bot.id, "second", false);
      expect(live.close).toHaveBeenCalledOnce();
      expect(computer.status(bot.id).awake).toBe(false);
    }),
);
it.effect("keeps apps under the human lease and requires explicit sleep confirmation", () =>
  Effect.gen(function* () {
    const { start, withBrowser, store } = yield* setup;
    using _host = vi.spyOn(store, "hostStatus").mockReturnValue(
      Effect.succeed({
        desktop: "installed",
        desktopApps: true,
        writable: true,
        newBotsCheckInDaily: false,
      }),
    );
    const browser = yield* withBrowser("Paper");
    const live = desktop();
    using _launch = vi.spyOn(Desktop, "launchBotDesktop").mockResolvedValue(live);
    const close = vi.fn(async () => undefined);
    const act = vi.fn(async () => ({
      programs: ["files" as const],
      screenshot: { width: 1280, height: 800, mimeType: "image/png" as const, data: "ok" },
    }));
    using apps = vi.spyOn(Workspace, "launchWorkspace").mockResolvedValue({
      control: "apps-control",
      watch: "apps-watch",
      ended: () => false,
      act,
      close,
    });
    const computer = yield* start;
    expect((yield* Effect.flip(computer.desktopAction(browser, { type: "view" }))).reason).toBe(
      "forbidden",
    );
    expect(apps).not.toHaveBeenCalled();
    const bot = yield* store.update(browser.id, {
      grants: { ...browser.grants, desktopApps: true },
    });
    expect(yield* computer.desktopAction(bot, { type: "view" })).toMatchObject({
      programs: ["files"],
    });
    yield* computer.changeControl(bot.id, owner, true);
    yield* Effect.scoped(
      Effect.gen(function* () {
        expect(yield* computer.attach(bot.id, owner, true, true)).toMatchObject({
          url: "apps-control",
        });
        expect(yield* computer.attach(bot.id, "guest", true, true)).toMatchObject({
          url: "apps-watch",
        });
        expect(
          yield* Effect.flip(computer.desktopAction(bot, { type: "key", key: "ctrl+s" })),
        ).toMatchObject({ reason: "humanControl" });
      }),
    );
    expect(act).toHaveBeenCalledOnce();
    yield* computer.changeControl(bot.id, owner, false);
    yield* TestClock.adjust("6 minutes");
    expect(computer.status(bot.id).appsOpen).toBe(true);
    expect((yield* Effect.flip(computer.power(bot.id, owner, false))).reason).toBe("conflict");
    expect(close).not.toHaveBeenCalled();
    yield* computer.power(bot.id, owner, false, true);
    expect(close).toHaveBeenCalledOnce();
    const revoked = yield* store.update(bot.id, { grants: { ...bot.grants, browser: false } });
    expect(revoked.grants.desktopApps).toBe(false);
    expect((yield* Effect.flip(computer.desktopAction(bot, { type: "view" }))).reason).toBe(
      "forbidden",
    );
  }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

it.effect(
  "transfers only the selected bot’s regular documents and never overwrites an existing file",
  () =>
    Effect.gen(function* () {
      const { start, withBrowser, store } = yield* setup;
      using _host = vi.spyOn(store, "hostStatus").mockReturnValue(
        Effect.succeed({
          desktop: "installed",
          desktopApps: true,
          writable: true,
          newBotsCheckInDaily: false,
        }),
      );
      const computer = yield* start;
      const first = yield* withBrowser("Fern");
      const other = yield* withBrowser("Reed");
      const file = { name: "Q1 notes – Zürich.txt", data: "SGVsbG8=" };
      const put = (id: string) => computer.uploadDocument(id, owner, file);
      expect((yield* Effect.flip(put(first.id))).reason).toBe("forbidden");
      for (const bot of [first, other])
        yield* store.update(bot.id, { grants: { ...bot.grants, desktopApps: true } });
      expect((yield* put(first.id)).bytes).toBe(5);
      expect((yield* Effect.flip(put(first.id))).reason).toBe("conflict");
      expect(yield* computer.downloadDocument(first.id, file.name)).toEqual(file);
      expect((yield* computer.listDocuments(first.id)).files).toMatchObject([
        { name: file.name, bytes: 5 },
      ]);
      expect((yield* computer.listDocuments(other.id)).files).toHaveLength(0);
      expect((yield* Effect.flip(computer.downloadDocument(other.id, file.name))).reason).toBe(
        "not_found",
      );
      for (const name of [
        "../copy.txt",
        ".hidden.csv",
        "folder/doc.pdf",
        "run.desktop",
        "notes\n.txt",
      ]) {
        expect(
          (yield* Effect.flip(computer.uploadDocument(first.id, owner, { ...file, name }))).reason,
        ).toBe("invalid_path");
      }
      // Browser downloads land here too, so without desktop apps they are still seen and deleted.
      yield* store.update(first.id, { grants: { ...first.grants, desktopApps: false } });
      const { files, canExportArchive } = yield* computer.listDocuments(first.id, true);
      expect(canExportArchive).toBe(false);
      const listed = { name: file.name, revision: files[0]!.revision! };
      const remove = (id: string, revision = listed.revision, session = owner) =>
        computer.deleteDocument(id, session, { ...listed, revision });
      expect((yield* Effect.flip(remove(first.id, "0".repeat(64)))).reason).toBe("conflict");
      expect((yield* Effect.flip(remove(other.id))).reason).toBe("not_found");
      yield* computer.changeControl(first.id, owner, true);
      expect(
        (yield* Effect.flip(remove(first.id, undefined, AuthSessionId.make("phone")))).reason,
      ).toBe("conflict");
      yield* remove(first.id);
      expect((yield* computer.listDocuments(first.id)).files).toHaveLength(0);
      expect(computer.status(first.id).awake).toBe(false);
    }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

const moveSetup = Effect.gen(function* () {
  const fixture = yield* setup;
  const { sql, store, session, sessions } = fixture;
  yield* runMigrations().pipe(Effect.provideService(SqlClient.SqlClient, sql));
  const computer = yield* fixture.start;
  const { handler, dispose } = HttpRouter.toWebHandler(
    Http.layer.pipe(
      Layer.provideMerge([
        Layer.succeed(Computer.BotComputer, computer),
        Layer.succeed(SessionStore, sessions),
        Layer.succeed(Clock.Clock, yield* Clock.Clock),
        NodeServices.layer,
        Layer.mock(Auth.EnvironmentAuth)({
          authenticateHttpRequest: ({ headers }) =>
            !headers.authorization
              ? Effect.fail(new Auth.ServerAuthMissingCredentialError())
              : Effect.succeed({
                  ...session,
                  subject: headers.authorization === "mcp-client" ? "mcp-client" : session.subject,
                  scopes: session.scopes.filter((scope) => scope !== headers.authorization),
                }),
        }),
      ]),
    ),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  const raw = (path: string, body?: unknown, authorization = "operator") =>
    Effect.promise(() =>
      handler(
        new Request("http://localhost/api/mattr/native-bots/" + path, {
          method: body === undefined ? "GET" : "POST",
          headers: { authorization, "content-type": "application/json" },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      ),
    );
  const request = (path: string, body?: unknown, authorization = "operator") =>
    Effect.gen(function* () {
      const result = yield* raw(path, body, authorization);
      return { status: result.status, body: yield* Effect.promise(() => result.json()) };
    });
  const prepare = Effect.fnUntraced(function* (name: string) {
    const bot = yield* fixture.create(name);
    const id = matterBotMainThreadId(bot.id);
    yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id, project_id, title, default_provider, runtime_mode, interaction_mode, created_at, updated_at, payload_json)
      VALUES(${id}, 'project', ${name}, 'test', 'approval-required', 'default', 'now', 'now',
        ${JSON.stringify({ id, lineage: { rootThreadId: id } })})`;
    return yield* store.update(bot.id, { mainThreadId: id, enabled: false });
  });
  return { ...fixture, request, raw, prepare, computer };
});

const capability = "computer/document-transfer";
const movePath = (id: string) => id + "/computer/documents/move";
const decodeDocuments = Schema.decodeUnknownSync(MatterDesktopDocuments);
const report = { name: "report.txt", data: "SGVsbG8=" };

it.effect(
  "returns only the reviewed Documents in a private archive and refuses an outdated selection",
  () =>
    Effect.gen(function* () {
      const { request, raw, prepare, store, enable, computer, revoke } = yield* moveSetup;
      using _host = vi.spyOn(store, "hostStatus").mockReturnValue(
        Effect.succeed({
          desktop: "installed",
          desktopApps: true,
          writable: true,
          newBotsCheckInDaily: false,
        }),
      );
      yield* enable;
      const bot = yield* prepare("Coast");
      yield* store.update(bot.id, {
        enabled: true,
        grants: { ...bot.grants, browser: true, desktopApps: true },
      });
      const root = bot.id + "/computer/documents";
      const url = root + "/archive";
      expect((yield* request(root + "/upload", report)).status).toBe(201);
      expect((yield* request(root + "/upload", { name: "Marée 雪.md", data: "QUJD" })).status).toBe(
        201,
      );
      expect(
        (yield* request(root + "/upload", { name: "Personal.csv", data: "T0s=" })).status,
      ).toBe(201);
      const list = decodeDocuments((yield* request(root)).body);
      expect(list.canExportArchive).toBe(true);
      const files = list.files.filter((file) => file.name !== "Personal.csv");
      expect(files).toHaveLength(2);
      for (const authorization of [
        "",
        "orchestration:operate",
        "orchestration:read",
        "mcp-client",
      ]) {
        expect((yield* raw(url, { files }, authorization)).status).toBe(authorization ? 403 : 401);
      }
      const response = yield* raw(url, { files }, "access:write");
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toContain("no-store");
      const bytes = yield* Effect.promise(() =>
        readDocumentArchiveResponse(response, new AbortController().signal, files),
      );
      expect(Buffer.from(bytes).includes("Personal.csv")).toBe(false);
      expect(Buffer.from(bytes).includes("Hello")).toBe(true);
      expect(computer.status(bot.id).awake).toBe(false);
      for (const invalid of [
        [],
        [files[0], files[0]],
        [{ ...files[0], revision: undefined }],
        [{ ...files[0], name: "../report.txt" }],
      ]) {
        expect((yield* raw(url, { files: invalid })).status).toBe(400);
      }
      expect((yield* raw(url, { files: [{ ...files[0], revision: "f".repeat(64) }] })).status).toBe(
        409,
      );
      const archive = Documents.archiveDesktopDocuments;
      using _download = vi
        .spyOn(Documents, "archiveDesktopDocuments")
        .mockImplementationOnce(async (...args) => {
          const result = await archive(...args);
          revoke();
          return result;
        });
      expect((yield* raw(url, { files })).status).toBe(403);
    }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

it.effect(
  "moves a paused source into an unused chat without granting desktop access or replacing files",
  () =>
    Effect.gen(function* () {
      const { request, prepare, store, enable, computer, bots } = yield* moveSetup;
      using _host = vi.spyOn(store, "hostStatus").mockReturnValue(
        Effect.succeed({
          desktop: "installed",
          desktopApps: true,
          writable: true,
          newBotsCheckInDaily: false,
        }),
      );
      expect((yield* request(capability)).status).toBe(404);
      yield* enable;
      expect(yield* request(capability)).toEqual({ status: 200, body: { available: true } });
      const first = yield* prepare("Source");
      const source = yield* store.update(first.id, {
        enabled: true,
        grants: { ...first.grants, browser: true, desktopApps: true },
      });
      const target = yield* prepare("Target");
      const from = movePath(source.id);
      const to = movePath(target.id);
      const name = { name: report.name };
      const normal = source.id + "/computer/documents";
      expect((yield* request(normal + "/upload", report, "access:write")).status).toBe(201);
      expect((yield* request(from)).body).toMatchObject({ files: [{ ...name, bytes: 5 }] });
      expect((yield* request(from + "/upload", report)).status).toBe(403);
      yield* store.update(source.id, { enabled: false });
      expect((yield* request(normal)).status).toBe(403);
      expect((yield* request(from + "/download", name)).body).toEqual(report);
      expect((yield* request(to)).body).toEqual({ files: [], truncated: false });
      expect((yield* request(to + "/upload", report)).status).toBe(201);
      expect((yield* request(to + "/upload", { ...report, data: "QQ==" })).status).toBe(409);
      expect((yield* request(to + "/download", name)).body).toEqual(report);
      expect((yield* request(to)).body).toMatchObject({ files: [{ ...name, bytes: 5 }] });
      expect((yield* request(target.id + "/computer/documents")).status).toBe(403);
      expect(yield* store.get(target.id)).toEqual(target);
      expect(computer.status(target.id).awake).toBe(false);
      expect(computer.status(source.id).awake).toBe(false);
      yield* store.update(source.id, { grants: first.grants });
      expect((yield* request(from + "/download", name)).status).toBe(403);
      yield* bots.archive(target.id);
      expect((yield* request(to)).status).toBe(404);
    }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

it.effect(
  "requires a live operator and a supported host, refusing legacy, used or mismatched destinations",
  () =>
    Effect.gen(function* () {
      const { request, prepare, store, create, enable, sql, session, sessions, revoke } =
        yield* moveSetup;
      yield* enable;
      using host = vi
        .spyOn(store, "hostStatus")
        .mockReturnValue(
          Effect.succeed({ desktop: "incomplete", writable: true, newBotsCheckInDaily: false }),
        );
      expect((yield* request(capability)).body).toEqual({ available: false });
      const target = yield* prepare("Target");
      const path = movePath(target.id);
      expect((yield* request(path)).status).toBe(403);
      host.mockReturnValue(
        Effect.succeed({
          desktop: "installed",
          desktopApps: true,
          writable: true,
          newBotsCheckInDaily: false,
        }),
      );
      for (const scope of ["", ...session.scopes]) {
        for (const [route, body] of [
          [capability],
          [path],
          [path + "/download", { name: report.name }],
          [path + "/upload", report],
        ] as const)
          expect((yield* request(route, body, scope)).status).toBe(scope ? 403 : 401);
      }
      using _mcp = vi
        .spyOn(sessions, "listActive")
        .mockReturnValueOnce(Effect.succeed([{ ...session, subject: "mcp-client" }]));
      expect((yield* request(capability, undefined, "mcp-client")).status).toBe(403);
      const legacy = yield* create("Legacy");
      yield* store.update(legacy.id, { enabled: false });
      expect((yield* request(movePath(legacy.id))).status).toBe(403);
      yield* store.update(target.id, { grants: { ...target.grants, browser: true } });
      expect((yield* request(path)).status).toBe(403);
      yield* store.update(target.id, { grants: target.grants, enabled: true });
      expect((yield* request(path + "/upload", report)).status).toBe(403);
      yield* store.update(target.id, {
        enabled: false,
        mainThreadId: matterBotMainThreadId(legacy.id),
      });
      expect((yield* request(path)).status).toBe(403);
      yield* store.update(target.id, { mainThreadId: target.mainThreadId });
      yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
      VALUES('prior', ${target.mainThreadId}, 1, 'test', 'rolled_back', 'now', '{}')`;
      expect((yield* request(path + "/upload", report)).status).toBe(403);
      revoke();
      expect((yield* request(capability)).status).toBe(403);
    }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

it.effect("does not publish an upload if the target is enabled while staging the file", () =>
  Effect.gen(function* () {
    const { request, prepare, store, enable } = yield* moveSetup;
    using _host = vi.spyOn(store, "hostStatus").mockReturnValue(
      Effect.succeed({
        desktop: "installed",
        desktopApps: true,
        writable: true,
        newBotsCheckInDaily: false,
      }),
    );
    yield* enable;
    const target = yield* prepare("Stage");
    const path = movePath(target.id);
    const stage = Documents.stageDesktopDocument;
    const written = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    using _stage = vi
      .spyOn(Documents, "stageDesktopDocument")
      .mockImplementationOnce(async (...args) => {
        const staged = await stage(...args);
        written.resolve();
        await resume.promise;
        return staged;
      });
    const upload = yield* request(path + "/upload", report).pipe(Effect.forkChild());
    yield* Effect.promise(() => written.promise);
    yield* store.update(target.id, { enabled: true });
    resume.resolve();
    expect((yield* Fiber.join(upload)).status).toBe(403);
    yield* store.update(target.id, { enabled: false });
    expect((yield* request(path)).body).toEqual({ files: [], truncated: false });
  }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

it.effect("withholds a downloaded document if the operator is revoked during the read", () =>
  Effect.gen(function* () {
    const { request, prepare, store, enable, revoke } = yield* moveSetup;
    using _host = vi.spyOn(store, "hostStatus").mockReturnValue(
      Effect.succeed({
        desktop: "installed",
        desktopApps: true,
        writable: true,
        newBotsCheckInDaily: false,
      }),
    );
    yield* enable;
    const path = movePath((yield* prepare("Stage")).id);
    expect((yield* request(path + "/upload", report)).status).toBe(201);
    const read = Documents.getDesktopDocument;
    using _read = vi
      .spyOn(Documents, "getDesktopDocument")
      .mockImplementationOnce(async (...args) => {
        const result = await read(...args);
        revoke();
        return result;
      });
    expect(yield* request(path + "/download", { name: report.name })).toEqual({
      status: 403,
      body: { error: "forbidden" },
    });
  }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

it.effect("refuses a viewer when the browser grant is removed during launch", () =>
  Effect.gen(function* () {
    const { start, withBrowser, store } = yield* setup;
    const bot = yield* withBrowser("Scout");
    const host = desktop();
    const launching = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<ReturnType<typeof desktop>>();
    using _launch = vi.spyOn(Desktop, "launchBotDesktop").mockImplementation(() => {
      launching.resolve();
      return finish.promise;
    });
    const computer = yield* start;
    const viewer = yield* computer
      .attach(bot.id, owner, true)
      .pipe(Effect.scoped, Effect.flip, Effect.forkChild());
    yield* Effect.promise(() => launching.promise);
    yield* store.update(bot.id, { grants: { ...bot.grants, browser: false } });
    finish.resolve(host);
    expect((yield* Fiber.join(viewer)).reason).toBe("forbidden");
    expect(host.close).toHaveBeenCalledOnce();
  }),
);

it.effect("drops a downgraded route and never falls back to direct traffic on restart", () =>
  Effect.gen(function* () {
    const { start, withBrowser, sql, downgrade } = yield* setup;
    const bot = yield* withBrowser("Scout");
    yield* sql`INSERT INTO matter_bot_computers(bot_id, egress_environment) VALUES(${bot.id}, 'mac')`;
    const host = desktop();
    const close = vi.fn();
    using _proxy = vi.spyOn(Egress, "openEgressProxy").mockResolvedValue({
      options: {
        server: "http://proxy.invalid",
        username: "",
        password: "",
        bypass: "<-loopback>",
      },
      close,
    });
    using launch = vi.spyOn(Desktop, "launchBotDesktop").mockResolvedValue(host);
    yield* Effect.scoped(
      Effect.gen(function* () {
        const computer = yield* start;
        const viewer = yield* computer.attach(bot.id, owner, true);
        downgrade();
        yield* TestClock.adjust("5 seconds");
        yield* viewer.stopped;
        expect(host.close).toHaveBeenCalledOnce();
        expect(close).toHaveBeenCalledOnce();
      }),
    );
    const restarted = yield* start;
    expect((yield* Effect.flip(restarted.desktop(bot))).reason).toBe("forbidden");
    expect(launch).toHaveBeenCalledOnce();
  }),
);

it.effect(
  "stops an undrained viewer on shutdown and closes the other bot even if one close fails",
  () =>
    Effect.gen(function* () {
      const { start, withBrowser } = yield* setup;
      const first = yield* withBrowser("Scout");
      const second = yield* withBrowser("Rex");
      const failing = desktop();
      failing.close.mockRejectedValueOnce(new Error("browser gone"));
      const other = desktop();
      using _launch = vi
        .spyOn(Desktop, "launchBotDesktop")
        .mockResolvedValueOnce(failing)
        .mockResolvedValue(other);
      const scope = yield* Scope.make();
      const computer = yield* Scope.provide(start, scope);
      const viewer = yield* computer.attach(first.id, owner, true);
      yield* computer.desktop(second);
      yield* Scope.close(scope, Exit.void);
      yield* viewer.stopped;
      expect(failing.close).toHaveBeenCalledOnce();
      expect(other.close).toHaveBeenCalledOnce();
      expect((yield* Effect.flip(computer.desktop(second))).reason).toBe("thread");
    }),
);

it.effect(
  "records settled actions and control changes for people, never waking a sleeping computer",
  () =>
    Effect.gen(function* () {
      const writes = Array.from({ length: 5 }, () => Promise.withResolvers<void>());
      let calls = 0;
      const trail = StepFrames.botStepFrames;
      using _trail = vi.spyOn(StepFrames, "botStepFrames").mockImplementation((...args) => {
        const frames = trail(...args);
        return {
          ...frames,
          add: async (...entry) => {
            const saved = await frames.add(...entry);
            writes[calls++]!.resolve();
            return saved;
          },
        };
      });
      const { raw, request, create, store, enable, computer } = yield* moveSetup;
      yield* enable;
      const bot = yield* create("Wren");
      const frames = bot.id + "/computer/frames";
      const activity = frames + "?threadId=" + encodeURIComponent(matterBotMainThreadId(bot.id));
      expect((yield* raw(activity)).status).toBe(403);
      yield* store.update(bot.id, { grants: { ...bot.grants, browser: true } });
      expect(yield* request(activity)).toEqual({
        status: 200,
        body: { steps: [], retentionDays: 7 },
      });
      yield* store.update(bot.id, { enabled: false });
      expect((yield* raw(activity)).status).toBe(403);
      yield* store.update(bot.id, { enabled: true });
      using launch = vi.spyOn(Desktop, "launchBotDesktop").mockResolvedValue(desktop());
      const page = {} as Page;
      const action = async () => "clicked";
      expect(computer.stepRecorder(undefined, "chat", page, "click", action)).toBe(action);
      expect(computer.stepRecorder(bot.id, "chat", page, "snapshot", action)).toBe(action);
      const record = computer.stepRecorder;
      const click = record(bot.id, "chat", page, "click", action);
      expect(yield* Effect.promise(click)).toBe("clicked");
      yield* Effect.promise(() => writes[0]!.promise);
      const failure = new Error("detached");
      const type = record(bot.id, "chat", page, "type", () => Promise.reject(failure));
      expect(yield* Effect.promise(() => type().catch((cause: unknown) => cause))).toBe(failure);
      yield* Effect.promise(() => writes[1]!.promise);
      yield* computer.changeControl(bot.id, "second", true);
      yield* computer.changeControl(bot.id, "second", false);
      yield* computer.changeControl(bot.id, owner, true);
      yield* Effect.promise(() => writes[4]!.promise);

      const { status, body } = yield* request(frames);
      expect(status).toBe(200);
      expect(body).toMatchObject({
        retentionDays: 7,
        steps: [
          { kind: "click", ok: true, threadId: "chat", host: null, frame: "none" },
          { kind: "type", ok: false, threadId: "chat" },
          { kind: "take", ok: true, threadId: null, by: "another-device" },
          { kind: "give-back", by: "another-device", heldMs: 0, signInSite: null },
          { kind: "take", by: "you" },
        ],
      });
      expect(JSON.stringify(body)).not.toMatch(/controller|second|owner/);
      expect((yield* request(frames + "?kinds=control&limit=1")).body).toMatchObject({
        steps: [{ kind: "take", by: "you" }],
      });
      expect((yield* raw(frames + "?kinds=everything")).status).toBe(400);
      for (const authorization of ["mcp-client", "orchestration:operate"])
        expect((yield* raw(frames, undefined, authorization)).status).toBe(403);
      const stepId = (body as { steps: Array<{ id: string }> }).steps[0]!.id;
      for (const id of [stepId, NodeCrypto.randomUUID(), "..%2Findex.json"])
        expect((yield* raw(frames + "/" + id)).status).toBe(404);
      expect((yield* raw(bot.id + "/computer/thumbnail", undefined, "mcp-client")).status).toBe(
        403,
      );
      expect((yield* request(bot.id + "/computer/thumbnail")).body).toMatchObject({
        awake: false,
        frame: "none",
        pointer: null,
      });
      expect(launch).not.toHaveBeenCalled();
      expect(computer.status(bot.id).awake).toBe(false);
      yield* computer.changeControl(bot.id, owner, false);
      yield* computer.power(bot.id, owner, true);
      expect(yield* computer.details(bot.id)).toEqual({ host: null });
      yield* computer.power(bot.id, owner, false);
      expect(yield* computer.details(bot.id)).toEqual({ sleepReason: "slept" });
    }),
);
