// oxlint-disable effecttsgo/node-builtin-import -- The desktop runs beside the host's browser profiles.
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotComputerSleepReason,
  MatterBotComputerThumbnail,
} from "@t3tools/contracts/matterBotComputerSteps";
import type {
  MatterBot,
  MatterBotDesktopAction,
  MatterDesktopArchiveRequest,
  MatterDesktopDeleteRequest,
  MatterDesktopTransfer,
} from "@t3tools/contracts/matterNativeBots";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import type { Page } from "playwright-core";
import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { ServerConfig } from "../../../config.ts";
import { PreviewBrowser } from "../../../preview/PreviewBrowser.ts";
import { BrowserControlInterrupted } from "../../../preview/SessionControl.ts";
import { MatterBotService } from "../MatterBotService.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import { PeerLinks } from "../../../peer/PeerLinks.ts";
import { BOT_EGRESS_PATH, openEgressProxy } from "./egress.ts";
import { makeTransferChecks } from "./documentTransfer.ts";
import { botProfileDirectory } from "./profile.ts";
import { signInSite } from "./login.ts";
import { botViewport } from "./BotBrowser.ts";
import {
  botStepFrames,
  captureStep,
  isBrowserStepKind,
  sessionDigest,
  webHost,
  type StepQuery,
} from "./botStepFrames.ts";
import { launchBotBrowser, launchBotDesktop, type BotDesktop } from "./BotDesktop.ts";
import { launchWorkspace, type BotWorkspace } from "./BotWorkspace.ts";
import {
  archiveDesktopDocuments,
  deleteDesktopDocument,
  desktopDocumentsDirectory,
  listDesktopDocuments,
  getDesktopDocument,
  putDesktopDocument,
  stageDesktopDocument,
} from "./desktopDocuments.ts";

const isBotError = Schema.is(MatterBotError);
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
interface Viewer {
  readonly session: string;
  readonly controller: string | null;
  readonly stop: Deferred.Deferred<void>;
  readonly done: Deferred.Deferred<void>;
}
interface RunningDesktop {
  readonly desktop: BotDesktop;
  apps?: BotWorkspace;
  readonly viewers: Set<Viewer>;
  readonly egress: string | null;
  lastUse: number;
  lastBotAction: number | null;
}

const currentPage = (host: BotDesktop) => {
  if ("surface" in host) return host.surface.current();
  const pages = host.context.pages();
  return pages.at(-1);
};
const connected = (host: BotDesktop) =>
  !host.context.isClosed() &&
  host.context.browser()?.isConnected() &&
  (!("surface" in host) || !host.surface.snapshot().closed);

const make = Effect.gen(function* () {
  const bots = yield* MatterBotService;
  const sql = yield* SqlClient.SqlClient;
  const peers = yield* PeerLinks;
  const http = yield* HttpClient.HttpClient;
  const config = yield* ServerConfig;
  const platform = yield* HostProcess.Platform;
  const portable =
    platform === "darwin" || platform === "win32"
      ? Option.getOrUndefined(yield* Effect.serviceOption(PreviewBrowser))
      : undefined;
  let closing = false;
  const active = new Map<string, RunningDesktop>();
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const clock = yield* Clock.Clock;
  const wallClock = () => clock.currentTimeMillisUnsafe();
  const steps = botStepFrames(config.stateDir, wallClock);
  const sleepReasons = new Map<string, MatterBotComputerSleepReason>();
  const holds = new Map<string, { readonly at: number; readonly site: string | null }>();
  const thumbnails = new Map<
    string,
    {
      readonly at: number;
      readonly live: RunningDesktop;
      readonly result: Promise<MatterBotComputerThumbnail>;
    }
  >();
  const recording = new Set<Promise<void>>();
  const warn = (message: string, botId: string) =>
    void runFork(Effect.logWarning(message, { botId }));
  // Frames are for the people who watch a bot. They never reach a model.
  const recordStep = (
    botId: string,
    page: Page | undefined,
    step: Parameters<typeof steps.add>[1],
  ) => {
    if (closing) return;
    const write = (page ? captureStep(page, 640) : Promise.resolve({ frame: "none" as const }))
      .then((capture) =>
        steps.add(botId, { ...step, host: "host" in capture ? capture.host : step.host }, capture),
      )
      .then(
        () => undefined,
        () => warn("Could not record a bot computer step.", botId),
      );
    recording.add(write);
    void write.finally(() => recording.delete(write));
  };
  // ServerBrowser can open a tab from inside an action. Launch and teardown need their own lock.
  const locks = new Map<string, { action: Semaphore.Semaphore; desktop: Semaphore.Semaphore }>();
  const locksFor = (id: string) => {
    const existing = locks.get(id);
    if (existing) return existing;
    const pair = { action: Semaphore.makeUnsafe(1), desktop: Semaphore.makeUnsafe(1) };
    locks.set(id, pair);
    return pair;
  };
  const locked = (id: string) => locksFor(id).action.withPermit;
  const allowed = Effect.fn("BotComputer.allowed")(function* (id: string) {
    if (closing) return yield* new MatterBotError({ reason: "thread" });
    const bot = yield* bots.get(id);
    if (bot.archivedAt || !bot.enabled || !bot.grants.browser)
      return yield* new MatterBotError({ reason: "forbidden" });
    return bot;
  });
  const state = bots.computerState;
  const allowedApps = Effect.fn("BotComputer.allowedApps")(function* (id: string) {
    const bot = yield* allowed(id);
    if (platform !== "linux" || !bot.grants.desktopApps || !(yield* bots.desktopAppsAvailable))
      return yield* new MatterBotError({ reason: "forbidden" });
  });
  const stopApps = Effect.fnUntraced(function* (live: RunningDesktop) {
    const apps = live.apps;
    if (!apps) return;
    delete live.apps;
    yield* Effect.tryPromise({ try: apps.close, catch: storage }).pipe(
      Effect.catch(() => Effect.logWarning("The bot workspace did not stop cleanly.")),
    );
  });
  const haltViews = Effect.fnUntraced(function* (id: string, drain = true) {
    const viewers = [...(active.get(id)?.viewers ?? [])];
    for (const viewer of viewers) yield* Deferred.succeed(viewer.stop, undefined);
    if (drain) {
      for (const viewer of viewers) yield* Deferred.await(viewer.done);
    }
  });
  const retire = Effect.fnUntraced(function* (id: string, reason?: MatterBotComputerSleepReason) {
    const running = active.get(id);
    if (!running) return;
    if (reason) sleepReasons.set(id, reason);
    thumbnails.delete(id);
    // Closing the display itself disconnects every client, even if a request scope never drains.
    yield* haltViews(id, false);
    active.delete(id);
    yield* stopApps(running);
    yield* Effect.tryPromise({
      try: () => running.desktop.close(),
      catch: (cause) => new MatterBotError({ reason: "thread", cause }),
    }).pipe(Effect.catch(() => Effect.logWarning("A bot desktop failed to close.", { botId: id })));
  }, Effect.uninterruptible);
  const routeAvailable = Effect.fnUntraced(function* (egress: string | null) {
    if (!egress) return true;
    if (peers.disabled !== undefined) return false;
    const link = yield* peers
      .get(EnvironmentId.make(egress))
      .pipe(Effect.orElseSucceed(() => null));
    return (
      link?._tag === "Some" &&
      link.value.access === "full-access" &&
      DateTime.isGreaterThan(link.value.expiresAt, yield* DateTime.now)
    );
  });
  const open = Effect.fn("BotComputer.desktop")(
    function* (id: string, forViewer: boolean) {
      yield* allowed(id);
      const { egress, site, controller } = yield* state(id);
      if (!forViewer && (controller || site))
        return yield* new MatterBotError({ reason: "conflict" });
      const existing = active.get(id);
      if (
        existing &&
        existing.egress === egress &&
        connected(existing.desktop) &&
        (yield* routeAvailable(egress))
      ) {
        existing.lastUse = yield* Clock.currentTimeMillis;
        if (!forViewer) existing.lastBotAction = existing.lastUse;
        return existing;
      }
      if (existing)
        yield* retire(
          id,
          existing.egress !== egress || connected(existing.desktop) ? "route" : "stopped",
        );
      const root = NodePath.join(config.stateDir, "server-browser");
      if (egress && peers.disabled !== undefined)
        return yield* new MatterBotError({ reason: "forbidden" });
      const peer = egress
        ? yield* peers.resolve(EnvironmentId.make(egress)).pipe(Effect.mapError(storage))
        : null;
      if (peer && peer.link.access !== "full-access")
        return yield* new MatterBotError({ reason: "forbidden" });
      const executable = portable
        ? yield* portable.executable.pipe(
            Effect.mapError((cause) => new MatterBotError({ reason: "thread", cause })),
          )
        : undefined;
      const opened = yield* Effect.tryPromise({
        try: async () => {
          const directory = await botProfileDirectory(root, id);
          let proxy = peer ? await openEgressProxy(peer) : null;
          const closeProxy = () => {
            proxy?.close();
            proxy = null;
          };
          const documents = () => desktopDocumentsDirectory(config.stateDir, id);
          try {
            const host = executable
              ? await launchBotBrowser(directory, executable, proxy?.options, site, documents)
              : await launchBotDesktop(directory, proxy?.options, site, documents);
            if (!proxy) return host;
            host.context.once("close", closeProxy);
            return { ...host, close: () => host.close().finally(closeProxy) };
          } catch (error) {
            closeProxy();
            throw error;
          }
        },
        catch: (cause) => new MatterBotError({ reason: "thread", cause }),
      });
      const now = yield* Clock.currentTimeMillis;
      const live: RunningDesktop = {
        desktop: opened,
        lastUse: now,
        lastBotAction: forViewer ? null : now,
        egress,
        viewers: new Set(),
      };
      active.set(id, live);
      yield* allowed(id).pipe(Effect.tapError(() => retire(id, "paused")));
      const failed = !connected(opened)
        ? "stopped"
        : !(yield* routeAvailable(egress))
          ? "route"
          : null;
      if (failed) {
        yield* retire(id, failed);
        return yield* new MatterBotError({ reason: "thread" });
      }
      return live;
    },
    Effect.uninterruptible,
    (effect, id) => locksFor(id).desktop.withPermit(effect),
  );
  const desktop = (bot: MatterBot) => open(bot.id, false).pipe(Effect.map((live) => live.desktop));
  const workspace = Effect.fn("BotComputer.workspace")(
    function* (id: string, live: RunningDesktop) {
      yield* allowedApps(id);
      if (closing || active.get(id) !== live)
        return yield* new MatterBotError({ reason: "thread" });
      if (live.apps && !live.apps.ended()) return live.apps;
      const apps = yield* Effect.tryPromise({
        try: () => launchWorkspace(config.stateDir, id),
        catch: (cause) => new MatterBotError({ reason: "thread", cause }),
      });
      live.apps = apps;
      yield* allowedApps(id).pipe(Effect.tapError(() => stopApps(live)));
      return apps;
    },
    Effect.uninterruptible,
    (effect, id) => locksFor(id).desktop.withPermit(effect),
  );
  const mode = portable ? ("browser" as const) : ("desktop" as const);
  const status = (id: string) => {
    const live = active.get(id);
    return {
      mode,
      awake: Boolean(live && connected(live.desktop)),
      appsOpen: Boolean(live?.apps && !live.apps.ended()),
      viewers: live?.viewers.size ?? 0,
    };
  };
  const preparePage = Effect.fn("BotComputer.preparePage")(function* (
    id: string,
    thread: string,
    page: Page,
  ) {
    const bot = yield* allowed(id);
    const origin = yield* bots
      .computerOrigin(bot, ThreadId.make(thread))
      .pipe(Effect.orElseSucceed(() => null));
    const { controller, site } = yield* state(id);
    const host = active.get(id)?.desktop;
    if (
      !host ||
      !("surface" in host) ||
      host.context !== page.context() ||
      !connected(host) ||
      page.isClosed() ||
      controller ||
      site
    ) {
      return yield* new MatterBotError({ reason: "conflict" });
    }
    return origin;
  });
  const focus = (id: string, page: Page) => {
    const host = active.get(id)?.desktop;
    if (host && "surface" in host) host.surface.focus(page);
  };
  const power = Effect.fn("BotComputer.power")(function* (
    id: string,
    session: string,
    awake: boolean,
    closeApps = false,
  ) {
    return yield* locked(id)(
      awake
        ? open(id, true).pipe(Effect.asVoid)
        : locksFor(id).desktop.withPermit(
            Effect.gen(function* () {
              yield* allowed(id);
              const hold = yield* state(id);
              const live = active.get(id);
              if (
                hold.controller ||
                hold.site ||
                (!closeApps && live?.apps && !live.apps.ended()) ||
                (live && [...live.viewers].some((viewer) => viewer.session !== session))
              )
                return yield* new MatterBotError({ reason: "conflict" });
              yield* retire(id, "slept");
            }),
          ),
    );
  });
  const disconnected = new Map<string, { session: string; since: number; generation: string }>();
  const recovery = Effect.fn("BotComputer.recovery")(function* (
    id: string,
    controller: string | null,
  ) {
    if (
      !controller ||
      [...(active.get(id)?.viewers ?? [])].some((viewer) => viewer.controller === controller)
    ) {
      disconnected.delete(id);
      return;
    }
    const now = yield* Clock.currentTimeMillis;
    const held = disconnected.get(id);
    if (!held || held.session !== controller) {
      disconnected.set(id, {
        session: controller,
        since: now,
        generation: NodeCrypto.randomUUID(),
      });
      return;
    }
    // Allow a device that lost its connection or is refreshing a ticket to reattach first.
    if (now - held.since >= 30_000) return held.generation;
  });
  const changeControl = Effect.fn("BotComputer.changeControl")(function* (
    id: string,
    session: string,
    take: boolean,
    recover?: string,
  ) {
    const signedIn = yield* locked(id)(
      Effect.gen(function* () {
        yield* allowed(id);
        const current = yield* state(id);
        if (recover !== undefined) {
          if (
            !take ||
            !current.controller ||
            current.controller === session ||
            (yield* recovery(id, current.controller)) !== recover
          )
            return yield* new MatterBotError({ reason: "conflict" });
        } else if (current.controller !== null && current.controller !== session)
          return yield* new MatterBotError({ reason: "conflict" });
        if ((take && current.controller === session) || (!take && current.controller === null))
          return null;
        const [asked] = yield* sql<{
          site_thread: string | null;
        }>`SELECT site_thread FROM matter_bot_computers WHERE bot_id=${id}`.pipe(
          Effect.mapError(storage),
        );
        yield* haltViews(id);
        disconnected.delete(id);
        yield* sql`INSERT INTO matter_bot_computers(bot_id,controller) VALUES(${id},${take ? session : null})
        ON CONFLICT(bot_id) DO UPDATE SET controller=excluded.controller, site=CASE WHEN excluded.controller IS NULL THEN NULL ELSE site END`.pipe(
          Effect.mapError(storage),
        );
        const live = active.get(id);
        if (live) {
          live.lastBotAction = null;
          if ("surface" in live.desktop) live.desktop.surface.handoff();
        }
        yield* bots.computerChanged(id);
        const now = yield* Clock.currentTimeMillis;
        const held = holds.get(id);
        if (take) holds.set(id, { at: now, site: current.site });
        else holds.delete(id);
        recordStep(id, live && connected(live.desktop) ? currentPage(live.desktop) : undefined, {
          at: DateTime.formatIso(DateTime.makeUnsafe(now)),
          kind: take ? "take" : "give-back",
          ok: true,
          host: null,
          threadId: null,
          controller: sessionDigest(take ? session : (current.controller ?? session)),
          ...(take || !held ? {} : { heldMs: Math.max(0, now - held.at), signInSite: held.site }),
        });
        // The stored site outlives a restart; the in-memory hold does not.
        const site = take ? null : (current.site ?? held?.site ?? null);
        const thread = asked?.site_thread;
        return site ? { site, at: now, thread: thread ? ThreadId.make(thread) : null } : null;
      }).pipe(Effect.uninterruptible),
    );
    if (signedIn)
      yield* bots
        .computerSignedIn(id, signedIn.site, `signin:${signedIn.at}`, signedIn.thread)
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("bot computer sign-in notice failed", { id, cause }),
          ),
        );
  });
  const supportsEgress = (peer: EnvironmentId) =>
    peers.resolve(peer).pipe(
      Effect.flatMap((link) =>
        link.link.access !== "full-access"
          ? Effect.succeed(false)
          : http
              .get(new URL(BOT_EGRESS_PATH, link.url).href, {
                headers: { authorization: "Bearer " + link.token },
              })
              .pipe(Effect.map((response) => response.status === 204)),
      ),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.timeout("3 seconds"),
      Effect.orElseSucceed(() => false),
    );
  const availablePeers = yield* Effect.cachedWithTTL(
    Effect.gen(function* () {
      const names = yield* peers.names;
      return yield* Effect.filter(names, (name) => supportsEgress(name.environmentId), {
        concurrency: 4,
      });
    }),
    "30 seconds",
  );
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
        if (status(id).appsOpen) return yield* new MatterBotError({ reason: "conflict" });
        if (peer) {
          if (peers.disabled !== undefined)
            return yield* new MatterBotError({ reason: "forbidden" });
          if (!(yield* supportsEgress(EnvironmentId.make(peer))))
            return yield* new MatterBotError({ reason: "forbidden" });
        }
        yield* locksFor(id).desktop.withPermit(
          retire(id, "route").pipe(
            Effect.andThen(
              sql`INSERT INTO matter_bot_computers(bot_id,egress_environment) VALUES(${id},${peer}) ON CONFLICT(bot_id) DO UPDATE SET egress_environment=excluded.egress_environment`,
            ),
            Effect.mapError(storage),
          ),
        );
      }).pipe(Effect.uninterruptible),
    );
  });
  const attach = Effect.fn("BotComputer.attach")(function* (
    id: string,
    session: string,
    canOperate: boolean,
    showApps = false,
  ) {
    return yield* locked(id)(
      Effect.gen(function* () {
        if (showApps) yield* allowedApps(id);
        const live = yield* open(id, true);
        const surface = showApps ? yield* workspace(id, live) : live.desktop;
        const { controller } = yield* state(id);
        const lease: Viewer = {
          session,
          controller: canOperate && controller === session ? session : null,
          stop: yield* Deferred.make<void>(),
          done: yield* Deferred.make<void>(),
        };
        yield* Effect.acquireRelease(
          Effect.gen(function* () {
            if (closing || active.get(id) !== live)
              return yield* new MatterBotError({ reason: "thread" });
            if (lease.controller) disconnected.delete(id);
            live.viewers.add(lease);
          }),
          () =>
            Effect.gen(function* () {
              live.viewers.delete(lease);
              live.lastUse = yield* Clock.currentTimeMillis;
              yield* Deferred.succeed(lease.done, undefined);
            }),
        );
        const stopped = Deferred.await(lease.stop);
        return "surface" in surface
          ? { surface: surface.surface, control: lease.controller !== null, stopped }
          : {
              url: lease.controller ? surface.control : surface.watch,
              control: lease.controller !== null,
              stopped,
            };
      }),
    );
  });
  /** The chat each bot last drove its computer from. */
  const drivers = new Map<string, ThreadId>();
  const run = <A, E, R>(bot: MatterBot, action: Effect.Effect<A, E, R>, threadId?: ThreadId) =>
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
        if (threadId) drivers.set(bot.id, threadId);
        const running = active.get(bot.id);
        if (running) {
          if ([...running.viewers].some((viewer) => viewer.controller)) {
            // The stored session may expire before its input stream finishes disconnecting.
            yield* haltViews(bot.id);
            yield* allowed(bot.id);
          }
          if (!(yield* routeAvailable(running.egress))) {
            yield* locksFor(bot.id).desktop.withPermit(retire(bot.id, "route"));
            return yield* new MatterBotError({ reason: "forbidden" });
          }
          running.lastUse = running.lastBotAction = yield* Clock.currentTimeMillis;
        }
        // Playwright keeps executing a dispatched action when its caller goes away.
        return yield* action.pipe(
          Effect.onExit(() =>
            Effect.gen(function* () {
              const live = active.get(bot.id);
              if (!live) return;
              live.lastUse = live.lastBotAction = yield* Clock.currentTimeMillis;
              yield* checkSignIn(bot.id, live.desktop);
            }),
          ),
          Effect.uninterruptible,
        );
      }),
    );
  const documentIO = <A>(operation: () => Promise<A>) =>
    Effect.tryPromise({
      try: operation,
      catch: (cause) => (isBotError(cause) ? cause : storage(cause)),
    });
  const transfer = yield* makeTransferChecks;
  const moveDocuments = Effect.fn("BotComputer.moveDocuments")(
    function* (
      auth: AuthenticatedSession,
      id: string,
      action:
        | { type: "list" }
        | { type: "download"; name: string }
        | { type: "upload"; file: MatterDesktopTransfer },
    ) {
      const check = (expected?: MatterBot) =>
        transfer.check(auth, id, action.type === "upload", expected).pipe(
          Effect.filterOrFail(
            ({ source }) => !closing && (source || !active.has(id)),
            () => new MatterBotError({ reason: "forbidden" }),
          ),
        );
      const { bot, source } = yield* check();
      const dir = yield* documentIO(() => desktopDocumentsDirectory(config.stateDir, id, !source));
      if (action.type === "upload") {
        const staged = yield* documentIO(() => stageDesktopDocument(dir, action.file));
        // Recheck after writing the bytes but before making them visible in Documents.
        const result = yield* Effect.exit(
          check(bot).pipe(Effect.andThen(documentIO(staged.publish))),
        );
        yield* documentIO(staged.discard);
        const saved = yield* result;
        yield* check(bot);
        return saved;
      }
      const result = yield* action.type === "list"
        ? documentIO(() => listDesktopDocuments(dir))
        : documentIO(() => getDesktopDocument(dir, action.name));
      yield* check(bot);
      return result;
    },
    Effect.uninterruptible,
    (effect, _auth, id) => locked(id)(effect),
  );
  const documents = <A>(
    id: string,
    operation: (dir: string) => Promise<A>,
    changingSession?: string,
    // The browser saves its downloads here with or without desktop apps.
    allow: (id: string) => Effect.Effect<unknown, MatterBotError> = allowed,
  ) =>
    locked(id)(
      Effect.gen(function* () {
        yield* allow(id);
        if (changingSession) {
          const { controller } = yield* state(id);
          if (controller && controller !== changingSession)
            return yield* new MatterBotError({ reason: "conflict" });
        }
        const result = yield* documentIO(async () =>
          operation(await desktopDocumentsDirectory(config.stateDir, id)),
        ).pipe(Effect.uninterruptible);
        yield* allow(id);
        return result;
      }),
    );
  const archiveDocuments = Effect.fn("BotComputer.archiveDocuments")(
    function* (auth: AuthenticatedSession, id: string, input: MatterDesktopArchiveRequest) {
      const check = Effect.gen(function* () {
        yield* transfer.archiveOperator(auth);
        yield* allowedApps(id);
        const { controller } = yield* state(id);
        if (controller && controller !== auth.sessionId)
          return yield* new MatterBotError({ reason: "conflict" });
        return controller;
      });
      const before = yield* check;
      const bytes = yield* Effect.tryPromise({
        try: async (signal) =>
          archiveDesktopDocuments(
            await desktopDocumentsDirectory(config.stateDir, id),
            input,
            signal,
          ),
        catch: (cause) => (isBotError(cause) ? cause : storage(cause)),
      });
      if (before !== (yield* check)) return yield* new MatterBotError({ reason: "conflict" });
      return bytes;
    },
    (effect, _auth, id) => locked(id)(effect),
  );
  const desktopAction = Effect.fn("BotComputer.desktopAction")(function* (
    bot: MatterBot,
    action: MatterBotDesktopAction,
    threadId?: ThreadId,
  ) {
    return yield* run(
      bot,
      Effect.gen(function* () {
        yield* allowedApps(bot.id);
        const live = yield* open(bot.id, false);
        const apps = yield* workspace(bot.id, live);
        const result = yield* Effect.tryPromise({
          try: () => apps.act(action),
          catch: (cause) => new MatterBotError({ reason: "thread", cause }),
        });
        yield* allowedApps(bot.id);
        return result;
      }),
      threadId,
    );
  });
  const signIn = Effect.fn("BotComputer.signIn")(function* (id: string, site: string) {
    // A navigation callback from the previous owner can arrive after Give back.
    if (
      closing ||
      active.get(id)?.lastBotAction === null ||
      !(yield* Effect.isSuccess(allowed(id)))
    )
      return;
    const [held] =
      yield* sql`INSERT INTO matter_bot_computers(bot_id,site,site_at,site_thread) VALUES(${id},${site},${DateTime.formatIso(yield* DateTime.now)},${drivers.get(id) ?? null}) ON CONFLICT(bot_id) DO UPDATE SET site=excluded.site, site_thread=CASE WHEN site IS NULL THEN excluded.site_thread ELSE site_thread END, site_at=COALESCE(CASE WHEN site IS NULL THEN NULL ELSE site_at END, excluded.site_at) WHERE controller IS NULL RETURNING bot_id`.pipe(
        Effect.mapError(storage),
      );
    const live = active.get(id);
    if (held && live && "surface" in live.desktop) live.desktop.surface.handoff();
    if (held) yield* bots.computerChanged(id);
  });
  const checkSignIn = Effect.fnUntraced(
    function* (id: string, desktop: BotDesktop) {
      // Only the page the bot works in: a sign-in form left in a background tab would raise the
      // hold again right after Give back, though the bot's own tab is signed in.
      const current = "surface" in desktop ? desktop.surface.current() : undefined;
      for (const page of current ? [current] : desktop.context.pages()) {
        const site = yield* Effect.tryPromise({
          try: () => signInSite(page),
          catch: (cause) => new MatterBotError({ reason: "thread", cause }),
        }).pipe(Effect.orElseSucceed(() => null));
        if (site) {
          yield* signIn(id, site);
          return;
        }
      }
    },
    Effect.interruptible,
    Effect.timeoutOption("3 seconds"),
    Effect.asVoid,
  );
  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      closing = true;
      yield* Effect.forEach([...locks], ([id, lock]) => lock.desktop.withPermit(retire(id)), {
        concurrency: "unbounded",
        discard: true,
      });
      // Captures end once their browser closes. Let their writes finish before the state dir goes.
      yield* Effect.promise(() => Promise.allSettled(recording));
    }),
  );
  const maintain = Effect.fnUntraced(function* (id: string) {
    const live = active.get(id);
    if (!live) return;
    const now = yield* Clock.currentTimeMillis;
    if (live.apps && (live.apps.ended() || !(yield* Effect.isSuccess(allowedApps(id)))))
      yield* stopApps(live);
    let reason: MatterBotComputerSleepReason | null = null;
    if (!connected(live.desktop)) reason = "stopped";
    else if (
      !live.viewers.size &&
      now - live.lastUse > (live.apps ? 60 : 5) * 60_000 &&
      (now - live.lastUse > 30 * 60_000 || !(yield* state(id)).site)
    )
      reason = "idle";
    else if (!(yield* Effect.isSuccess(allowed(id)))) reason = "paused";
    else if (!(yield* routeAvailable(live.egress))) reason = "route";
    if (reason) return yield* retire(id, reason);
    // Client-rendered sign-in forms can appear after both navigation and the browser action finish.
    const recent = live.lastBotAction !== null && now - live.lastBotAction < 60_000;
    if (!recent && ![...live.viewers].some((viewer) => viewer.controller)) return;
    const hold = yield* state(id);
    for (const viewer of live.viewers) {
      if (viewer.controller && viewer.controller !== hold.controller)
        yield* Deferred.succeed(viewer.stop, undefined);
    }
    if (recent && !hold.controller && !hold.site) yield* checkSignIn(id, live.desktop);
  });
  yield* Effect.suspend(() =>
    Effect.forEach(
      [...active.keys()],
      (id) => {
        const lock = locksFor(id);
        return maintain(id).pipe(
          Effect.catch(() => Effect.logWarning("Could not check a bot desktop.", { botId: id })),
          lock.desktop.withPermitsIfAvailable(1),
          lock.action.withPermitsIfAvailable(1),
        );
      },
      { concurrency: "unbounded", discard: true },
    ),
  ).pipe(Effect.repeat(Schedule.spaced("5 seconds")), Effect.forkScoped);
  const stepRecorder = <A>(
    botId: string | undefined,
    threadId: string,
    page: Page,
    kind: string,
    action: () => Promise<A>,
  ): (() => Promise<A>) => {
    if (!botId || !isBrowserStepKind(kind)) return action;
    const settle = (ok: boolean) =>
      recordStep(botId, page, {
        at: DateTime.formatIso(DateTime.makeUnsafe(wallClock())),
        kind,
        ok,
        host: null,
        threadId,
      });
    return () =>
      action().then(
        (result) => {
          settle(true);
          return result;
        },
        (cause: unknown) => {
          settle(false);
          throw cause;
        },
      );
  };
  // Never wakes the computer, takes the action lock or counts as use.
  const thumbnail = Effect.fn("BotComputer.thumbnail")(function* (id: string) {
    const live = active.get(id);
    if (!live || !connected(live.desktop))
      return {
        awake: false,
        host: null,
        frame: "none",
        pointer: null,
        viewport: botViewport,
      } satisfies MatterBotComputerThumbnail;
    const now = yield* Clock.currentTimeMillis;
    const cached = thumbnails.get(id);
    if (cached && cached.live === live && now - cached.at < 400)
      return yield* Effect.promise(() => cached.result);
    const desktop = live.desktop;
    const page = currentPage(desktop);
    const result = (page ? captureStep(page, 320) : Promise.resolve(undefined)).then(
      (capture): MatterBotComputerThumbnail => ({
        awake: true,
        host: capture?.host ?? null,
        frame: capture?.frame ?? "none",
        ...(capture?.jpeg ? { image: Buffer.from(capture.jpeg).toString("base64") } : {}),
        pointer: "surface" in desktop ? desktop.surface.pointer() : null,
        viewport:
          "surface" in desktop
            ? botViewport
            : (capture?.viewport ?? page?.viewportSize() ?? botViewport),
      }),
    );
    thumbnails.set(id, { at: now, live, result });
    return yield* Effect.promise(() => result);
  });
  const details = (id: string) =>
    Effect.sync((): { host?: string | null; sleepReason?: MatterBotComputerSleepReason } => {
      const live = active.get(id);
      if (live && connected(live.desktop)) {
        try {
          const page = currentPage(live.desktop);
          return { host: page ? webHost(page.url()) : null };
        } catch {
          return { host: null };
        }
      }
      const sleepReason = sleepReasons.get(id);
      return sleepReason ? { sleepReason } : {};
    });
  const stepIO = <A>(operation: () => Promise<A>) =>
    Effect.tryPromise({ try: operation, catch: storage });
  return {
    state,
    mode,
    status,
    details,
    thumbnail,
    stepRecorder,
    listSteps: (id: string, query: StepQuery) => stepIO(() => steps.list(id, query)),
    stepFrame: (id: string, stepId: string) => stepIO(() => steps.frame(id, stepId)),
    recovery,
    power,
    preparePage,
    focus,
    setEgress,
    ownsProfile: bots.ownsBrowserProfile,
    peers: Effect.gen(function* () {
      if (peers.disabled !== undefined) return [];
      return yield* availablePeers;
    }).pipe(Effect.mapError(storage)),
    allowed,
    attach,
    changeControl,
    run,
    signIn,
    desktop,
    desktopAction,
    documentTransferAvailable: transfer.available,
    moveDocuments,
    archiveDocuments,
    listDocuments: Effect.fn("BotComputer.listDocuments")(function* (
      id: string,
      forExport = false,
    ) {
      const list = yield* documents(id, (dir) => listDesktopDocuments(dir, forExport));
      if (!list.canExportArchive) return list;
      // A ZIP needs desktop apps, as an upload does.
      return { ...list, canExportArchive: yield* Effect.isSuccess(allowedApps(id)) };
    }),
    downloadDocument: (id: string, name: string) =>
      documents(id, (dir) => getDesktopDocument(dir, name)),
    uploadDocument: (id: string, session: string, input: MatterDesktopTransfer) =>
      documents(id, (dir) => putDesktopDocument(dir, input), session, allowedApps),
    deleteDocument: (id: string, session: string, input: MatterDesktopDeleteRequest) =>
      documents(id, (dir) => deleteDesktopDocument(dir, input), session),
    desktopAppsAvailable: bots.desktopAppsAvailable,
    forThread: (thread: string) => bots.ownerForThread(ThreadId.make(thread)),
  };
});
export class BotComputer extends Context.Service<BotComputer, Effect.Success<typeof make>>()(
  "t3/matter/bots/computer/BotComputer",
) {}
export const layer = Layer.effect(BotComputer, make);
