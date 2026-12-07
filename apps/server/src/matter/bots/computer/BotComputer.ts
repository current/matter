// @effect-diagnostics nodeBuiltinImport:off -- The desktop runs beside the host's browser profiles.
import * as NodePath from "node:path";
import { EnvironmentId, type MatterBot, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as SqlClient from "effect/sql/SqlClient";
import { SessionStore } from "../../../auth/SessionStore.ts";
import { ServerConfig } from "../../../config.ts";
import { BrowserControlInterrupted } from "../../../preview/SessionControl.ts";
import { MatterBotService } from "../MatterBotService.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import { PeerLinks } from "../../../peer/PeerLinks.ts";
import { BOT_EGRESS_PATH, openEgressProxy } from "./egress.ts";
import { botProfileDirectory } from "./profile.ts";
import { signInSite } from "./login.ts";
import { launchBotDesktop, type BotDesktop } from "./BotDesktop.ts";

const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const make = Effect.gen(function* () {
  const bots = yield* MatterBotService;
  const sessions = yield* SessionStore;
  const sql = yield* SqlClient.SqlClient;
  const peers = yield* PeerLinks;
  const http = yield* HttpClient.HttpClient;
  const config = yield* ServerConfig;
  const active = new Map<
    string,
    { desktop: BotDesktop; lastUse: number; lastBotAction?: number; egress: string | null }
  >();
  const launchLock = yield* Semaphore.make(1);
  const locks = new Map<string, Semaphore.Semaphore>();
  const viewers = new Map<
    string,
    Set<{ stop: Deferred.Deferred<void>; done: Deferred.Deferred<void> }>
  >();
  const locked = (id: string) => {
    const lock = locks.get(id) ?? Semaphore.makeUnsafe(1);
    locks.set(id, lock);
    return lock.withPermit;
  };
  const allowed = Effect.fn("BotComputer.allowed")(function* (id: string) {
    const bot = yield* bots.get(id);
    if (bot.archivedAt || !bot.enabled || !bot.grants.browser)
      return yield* new MatterBotError({ reason: "forbidden" });
    return bot;
  });
  const state = Effect.fn("BotComputer.state")(function* (id: string) {
    const [row] = yield* sql<{
      controller: string | null;
      site: string | null;
      egress_environment: string | null;
    }>`SELECT controller, site, egress_environment FROM matter_bot_computers WHERE bot_id=${id}`.pipe(
      Effect.mapError(storage),
    );
    let controller = row?.controller ?? null;
    if (controller) {
      const activeSessions = yield* sessions.listActive().pipe(Effect.mapError(storage));
      if (!activeSessions.some((session) => session.sessionId === controller)) {
        yield* sql`UPDATE matter_bot_computers SET controller=NULL WHERE bot_id=${id} AND controller=${controller}`.pipe(
          Effect.mapError(storage),
        );
        controller = null;
        yield* bots.computerChanged(id);
      }
    }
    return {
      controller,
      site: row?.site ?? null,
      egress: row?.egress_environment ?? null,
    };
  });
  const haltViews = Effect.fnUntraced(function* (id: string) {
    const connected = [...(viewers.get(id) ?? [])];
    for (const viewer of connected) yield* Deferred.succeed(viewer.stop, undefined);
    for (const viewer of connected) yield* Deferred.await(viewer.done);
  });
  const retire = Effect.fnUntraced(function* (id: string) {
    yield* haltViews(id);
    const running = active.get(id);
    active.delete(id);
    if (running) yield* Effect.promise(() => running.desktop.close());
  });
  const desktop = Effect.fn("BotComputer.desktop")(function* (bot: MatterBot) {
    const now = yield* Clock.currentTimeMillis;
    const existing = active.get(bot.id);
    if (existing?.desktop.context.browser()?.isConnected()) {
      existing.lastUse = now;
      return existing.desktop;
    }
    const root = NodePath.join(config.stateDir, "server-browser");
    const { egress } = yield* state(bot.id);
    if (egress && !(yield* peers.enabled))
      return yield* new MatterBotError({ reason: "forbidden" });
    const peer = egress
      ? yield* peers.resolve(EnvironmentId.make(egress)).pipe(Effect.mapError(storage))
      : null;
    const opened = yield* Effect.tryPromise({
      try: async () => {
        const proxy = peer ? await openEgressProxy(peer) : null;
        try {
          const directory = await botProfileDirectory(root, bot.id, bot.handle);
          const host = await launchBotDesktop(directory, proxy?.options);
          host.context.once("close", () => proxy?.close());
          return host;
        } catch (error) {
          proxy?.close();
          throw error;
        }
      },
      catch: (cause) => new MatterBotError({ reason: "thread", cause }),
    });
    active.set(bot.id, { desktop: opened, lastUse: now, egress });
    return opened;
  }, launchLock.withPermit);
  const changeControl = Effect.fn("BotComputer.changeControl")(function* (
    id: string,
    session: string,
    take: boolean,
  ) {
    return yield* locked(id)(
      Effect.gen(function* () {
        yield* allowed(id);
        const current = yield* state(id);
        if (current.controller !== null && current.controller !== session)
          return yield* new MatterBotError({ reason: "conflict" });
        if ((take && current.controller === session) || (!take && current.controller === null))
          return;
        yield* haltViews(id);
        yield* sql`INSERT INTO matter_bot_computers(bot_id,controller) VALUES(${id},${take ? session : null})
        ON CONFLICT(bot_id) DO UPDATE SET controller=excluded.controller, site=CASE WHEN excluded.controller IS NULL THEN NULL ELSE site END`.pipe(
          Effect.mapError(storage),
        );
        yield* bots.computerChanged(id);
      }).pipe(Effect.uninterruptible),
    );
  });
  const setEgress = Effect.fn("BotComputer.setEgress")(function* (
    id: string,
    peer: string | null,
    session: string,
  ) {
    return yield* locked(id)(
      Effect.gen(function* () {
        yield* allowed(id);
        const current = yield* state(id);
        if (current.controller && current.controller !== session)
          return yield* new MatterBotError({ reason: "conflict" });
        if (current.egress === peer) return;
        if (peer) {
          if (!(yield* peers.enabled)) return yield* new MatterBotError({ reason: "forbidden" });
          const link = yield* peers
            .resolve(EnvironmentId.make(peer))
            .pipe(Effect.mapError(storage));
          if (
            link.link.access !== "full-access" ||
            !(yield* http
              .get(new URL(BOT_EGRESS_PATH, link.url).href, {
                headers: { authorization: "Bearer " + link.token },
              })
              .pipe(
                Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
                Effect.map((response) => response.status === 204),
                Effect.timeout("8 seconds"),
                Effect.orElseSucceed(() => false),
              ))
          )
            return yield* new MatterBotError({ reason: "forbidden" });
        }
        yield* retire(id);
        yield* sql`INSERT INTO matter_bot_computers(bot_id,egress_environment) VALUES(${id},${peer}) ON CONFLICT(bot_id) DO UPDATE SET egress_environment=excluded.egress_environment`.pipe(
          Effect.mapError(storage),
        );
      }).pipe(Effect.uninterruptible),
    );
  });
  const attach = Effect.fn("BotComputer.attach")(function* (
    id: string,
    session: string,
    canOperate: boolean,
  ) {
    const lease = { stop: yield* Deferred.make<void>(), done: yield* Deferred.make<void>() };
    return yield* Effect.acquireRelease(
      locked(id)(
        Effect.gen(function* () {
          const bot = yield* allowed(id);
          const { controller } = yield* state(id);
          const host = yield* desktop(bot);
          const clients = viewers.get(id) ?? new Set<typeof lease>();
          clients.add(lease);
          viewers.set(id, clients);
          return {
            url: canOperate && controller === session ? host.control : host.watch,
            stopped: Deferred.await(lease.stop),
          };
        }),
      ),
      () =>
        Effect.gen(function* () {
          const clients = viewers.get(id);
          clients?.delete(lease);
          if (!clients?.size) viewers.delete(id);
          const running = active.get(id);
          if (running) running.lastUse = yield* Clock.currentTimeMillis;
          yield* Deferred.succeed(lease.done, undefined);
        }),
    );
  });
  const run = <A, E, R>(bot: MatterBot, action: Effect.Effect<A, E, R>) =>
    locked(bot.id)(
      Effect.gen(function* () {
        yield* allowed(bot.id);
        const entry = yield* state(bot.id);
        if (entry.controller || entry.site)
          return yield* new BrowserControlInterrupted({
            message: entry.site
              ? `Sign in needed on ${entry.site}. Waiting for Give back.`
              : "A person controls this bot’s computer. Waiting for Give back.",
            reason: "humanControl",
          });
        const running = active.get(bot.id);
        if (running) running.lastUse = yield* Clock.currentTimeMillis;
        const result = yield* action;
        const live = active.get(bot.id);
        if (live) {
          live.lastBotAction = yield* Clock.currentTimeMillis;
          yield* checkSignIn(bot.id, live.desktop);
        }
        return result;
      }),
    );
  const signIn = (id: string, site: string) =>
    sql`INSERT INTO matter_bot_computers(bot_id,site) VALUES(${id},${site}) ON CONFLICT(bot_id) DO UPDATE SET site=excluded.site WHERE controller IS NULL`.pipe(
      Effect.mapError(storage),
      Effect.asVoid,
    );
  const checkSignIn = Effect.fnUntraced(function* (id: string, desktop: BotDesktop) {
    for (const page of desktop.context.pages()) {
      const site = yield* Effect.promise(() => signInSite(page));
      if (site) {
        yield* signIn(id, site);
        return;
      }
    }
  });
  yield* Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    for (const id of active.keys())
      yield* locked(id)(
        Effect.gen(function* () {
          const live = active.get(id);
          if (!live) return;
          const routeLost =
            live.egress !== null &&
            (!(yield* peers.enabled) ||
              !(yield* peers.get(EnvironmentId.make(live.egress)).pipe(
                Effect.map((link) => link._tag === "Some"),
                Effect.orElseSucceed(() => false),
              )));
          if (
            routeLost ||
            !(yield* Effect.isSuccess(allowed(id))) ||
            (!viewers.has(id) && now - live.lastUse > 5 * 60_000)
          )
            yield* retire(id);
          else if (live.lastBotAction && now - live.lastBotAction < 60_000) {
            // Client-rendered sign-in forms can appear after both navigation and the browser action finish.
            const hold = yield* state(id);
            if (!hold.controller && !hold.site) yield* checkSignIn(id, live.desktop);
          }
        }),
      );
  }).pipe(Effect.repeat(Schedule.spaced("5 seconds")), Effect.forkScoped);
  yield* Effect.addFinalizer(() => Effect.forEach([...active.keys()], retire, { discard: true }));
  return {
    state,
    setEgress,
    ownsProfile: bots.ownsBrowserProfile,
    peers: Effect.gen(function* () {
      if (!(yield* peers.enabled)) return [];
      const names = yield* peers.names;
      return yield* Effect.filter(names, (name) =>
        peers
          .get(name.environmentId)
          .pipe(Effect.map((link) => link._tag === "Some" && link.value.access === "full-access")),
      );
    }).pipe(Effect.mapError(storage)),
    allowed,
    attach,
    changeControl,
    run,
    signIn,
    desktop,
    forThread: (thread: string) => bots.ownerForThread(ThreadId.make(thread)),
  };
});
export class BotComputer extends Context.Service<BotComputer, Effect.Success<typeof make>>()(
  "t3/matter/bots/computer/BotComputer",
) {}
export const layer = Layer.effect(BotComputer, make);
