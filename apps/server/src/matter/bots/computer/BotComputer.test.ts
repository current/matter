import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthSessionId, ProviderInstanceId, type AuthClientSession } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient } from "effect/http";
import * as Fiber from "effect/Fiber";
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

it.effect("parks sign-in and browser actions until the controlling session gives back", () =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const session: AuthClientSession = {
      sessionId: AuthSessionId.make("owner"),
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
    const services = Computer.layer.pipe(
      Layer.provideMerge(Bots.layer),
      Layer.provideMerge(
        Layer.mergeAll(
          Addons.layer,
          Store.layer,
          Layer.mock(Launch.ThreadLaunchService)({}),
          Layer.mock(Threads.ThreadManagementService)({}),
          Layer.mock(EventSink.EventSinkV2)({}),
          Layer.mock(Folders.ManagedProjectFolders)({ namedProjectsRoot: "/projects" }),
          Layer.mock(PeerLinks)({}),
          Layer.mock(SessionStore)({
            cookieName: "test-session",
            legacyCookieName: undefined,
            listActive: () => Effect.succeed(active ? [session] : []),
          }),
        ),
      ),
      Layer.provide(Config.layerTest(process.cwd(), { prefix: "bot-computer-" })),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(NodeServices.layer),
      Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
    );
    yield* Effect.gen(function* () {
      const bots = yield* Bots.MatterBotService;
      const computer = yield* Computer.BotComputer;
      const store = yield* Store.MatterBotStore;
      const bot = yield* store.create(
        {
          name: "Scout",
          rolePrompt: "Read releases",
          model: "test",
          avatar: { kind: "mascot", shape: 2, color: "cyan" },
          providerInstanceId: ProviderInstanceId.make("test"),
        },
        "user",
      );
      expect((yield* Effect.flip(computer.allowed(bot.id))).reason).toBe("disabled");
      yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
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
      yield* computer.changeControl(bot.id, session.sessionId, true);
      expect(parked.pollUnsafe()).toBeUndefined();
      for (const take of [true, false]) {
        expect(
          (yield* Effect.flip(computer.changeControl(bot.id, "another-device", take))).reason,
        ).toBe("conflict");
      }
      yield* computer.changeControl(bot.id, session.sessionId, false);
      yield* Fiber.join(parked);
      expect(yield* computer.state(bot.id)).toEqual({ controller: null, site: null, egress: null });
      expect(yield* computer.run(enabled, Effect.succeed("done"))).toBe("done");
      yield* computer.changeControl(bot.id, session.sessionId, true);
      active = false;
      yield* bots.awaitComputer(bot.id);
      expect((yield* computer.state(bot.id)).controller).toBeNull();
    }).pipe(Effect.provide(services));
  }),
);
