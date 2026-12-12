import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthSessionId,
  EnvironmentId,
  ProviderInstanceId,
  type AuthClientSession,
  type PeerLink,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { FetchHttpClient } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import type { BrowserContext } from "playwright-core";
import { vi } from "vite-plus/test";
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
import * as Desktop from "./BotDesktop.ts";
import * as Workspace from "./BotWorkspace.ts";
import * as Egress from "./egress.ts";
import * as Login from "./login.ts";

const owner = AuthSessionId.make("owner");

const setup = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const session: AuthClientSession = {
    sessionId: owner,
    subject: "owner",
    method: "bearer-access-token",
    client: { deviceType: "desktop" },
    scopes: [],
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
            enabled: Effect.succeed(true),
            get: () => Effect.succeedSome(peer),
            resolve: () =>
              Effect.succeed({
                link: peer,
                url: "https://mac.invalid",
                token: "",
                capabilities: { repositoryIdentity: false },
              }),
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
      expect(launch.mock.calls[1]).toEqual([launch.mock.calls[0]![0], undefined, "example.org"]);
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
    const { start, withBrowser } = yield* setup;
    const bot = yield* withBrowser("Scout");
    using _launch = vi.spyOn(Desktop, "launchBotDesktop").mockResolvedValue(desktop());
    using _signIn = vi.spyOn(Login, "signInSite").mockResolvedValue("example.org");
    const computer = yield* start;
    const action = computer.desktop(bot).pipe(Effect.andThen(Effect.fail("navigation failed")));
    expect(yield* Effect.flip(computer.run(bot, action))).toBe("navigation failed");
    expect((yield* computer.state(bot.id)).site).toBe("example.org");
    yield* computer.changeControl(bot.id, owner, true);
    yield* computer.changeControl(bot.id, owner, false);
    yield* computer.signIn(bot.id, "example.org");
    yield* TestClock.adjust("10 seconds");
    expect((yield* computer.state(bot.id)).site).toBeNull();
    yield* computer.run(bot, Effect.void);
    expect((yield* computer.state(bot.id)).site).toBe("example.org");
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
    using _host = vi
      .spyOn(store, "hostStatus")
      .mockReturnValue(Effect.succeed({ desktop: "installed", desktopApps: true, writable: true }));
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
      using _host = vi
        .spyOn(store, "hostStatus")
        .mockReturnValue(
          Effect.succeed({ desktop: "installed", desktopApps: true, writable: true }),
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
      expect(computer.status(first.id).awake).toBe(false);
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
