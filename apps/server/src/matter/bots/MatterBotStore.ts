// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- The on-disk store checks link metadata and hashes the same bytes it saves.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  isDeletableSharedMemoryDocument,
  MATTER_BOT_MEMORY_PATH_PATTERN,
  MATTER_BOT_SHARED_MEMORY_PATH_PATTERN,
  MatterBot,
  MatterBotGrants,
  matterBotIdentitySeed,
  MatterBotVoiceRefusalRequest,
  type MatterBotCreateRequest,
  type MatterBotHostStatus,
  type MatterBotMemoryOwnerScope,
  type MatterBotMemoryWriteRequest,
  type MatterBotRememberRequest,
  type MatterBotUpdateRequest,
} from "@t3tools/contracts/matterNativeBots";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Option from "effect/Option";
import { makeMemoryStore, createMemoryTables, storage } from "./memory/MatterBotMemoryStore.ts";
import { botMemoryBudget } from "./memory/memoryBudget.ts";
import { newBotsCheckInDaily } from "../defaults/matterInstallDefaults.ts";
import * as ServerConfig from "../../config.ts";
import { writeFileDurably } from "../writeFileDurably.ts";
import { isNewerStateFile, keepUnreadableEntries, readableEntries } from "../stateFile.ts";

export class MatterBotError extends Schema.TaggedError<MatterBotError>()("MatterBotError", {
  reason: Schema.Literals([
    "disabled",
    "not_found",
    "conflict",
    /** A room send would replace held replies the sender wasn't shown. */
    "replies_waiting",
    "invalid_path",
    "invalid_request",
    "forbidden",
    "limit",
    "storage",
    "thread",
    /** Spoken words (Talk) while the bot waits on a request: its card answers, never voice. */
    "request_waiting",
    /**
     * Spoken words while a task of the bot's in a linked environment could not be read, so
     * whether it waits on a request is unknown: kept back rather than sent past one.
     */
    "request_unknown",
    /** Matter's page host: no signed-in account, its limits, a page it turned off, or no answer. */
    "share_sign_in",
    "share_full",
    "share_too_often",
    "share_disabled",
    "share_unreachable",
    /** The page was ended from elsewhere. The link here goes with it. */
    "share_ended",
  ]),
  /** With `request_waiting`: what waits. */
  waitingOn: Schema.optional(Schema.Literals(["approval", "question"])),
  /** With either request reason: the request and the chat that asks, or could not be read. */
  request: Schema.optional(MatterBotVoiceRefusalRequest),
  cause: Schema.optional(Schema.Defect()),
}) {}

export const SHARE_FAILURE_STATUS = {
  share_sign_in: 422,
  share_full: 422,
  share_too_often: 429,
  share_disabled: 422,
  share_unreachable: 503,
  share_ended: 410,
} as const;

export const isBotError = Schema.is(MatterBotError);
const disk = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) =>
      isBotError(cause) ? cause : new MatterBotError({ reason: "storage", cause }),
  }).pipe(Effect.uninterruptible);
const registry = Schema.Struct({ version: Schema.Literal(1), bots: Schema.Array(MatterBot) });
const decodeRegistry = Schema.decodeUnknownSync(registry);
const registryEntries = { key: "bots", decode: Schema.decodeUnknownSync(MatterBot) };
const validPath = MATTER_BOT_MEMORY_PATH_PATTERN;
const validSharedPath = MATTER_BOT_SHARED_MEMORY_PATH_PATTERN;
const folders = ["topics", "playbooks", "journal"] as const;
const missing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

export const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const root = NodePath.join(stateDir, "matter-bots");
  const lock = yield* Semaphore.make(1);
  const file = NodePath.join(root, "bots.json");
  let cache: readonly MatterBot[] | undefined;
  /** Bots this version can't read, saved back untouched. */
  let unreadable: ReturnType<typeof readableEntries>["unreadable"] = null;

  async function directory(dir: string, create = false) {
    if (create)
      await NodeFSP.mkdir(dir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
    if (!(await NodeFSP.lstat(dir)).isDirectory())
      throw new MatterBotError({ reason: "invalid_path" });
  }

  const hostStatus = Effect.fn("MatterBotStore.hostStatus")(
    function* (): Effect.fn.Return<MatterBotHostStatus> {
      const platform = yield* HostProcess.Platform;
      const writable = yield* Effect.promise(async () => {
        try {
          const path = await directory(root).then(
            () => root,
            (error: unknown) => {
              if (missing(error)) return NodePath.dirname(root);
              throw error;
            },
          );
          await NodeFSP.access(path, NodeFSP.constants.W_OK | NodeFSP.constants.X_OK);
          return true;
        } catch {
          return false;
        }
      });
      if (platform !== "linux") {
        const arch = yield* HostProcess.Architecture;
        const portable =
          (platform === "darwin" || platform === "win32") &&
          (arch === "x64" || arch === "arm64" || (platform === "win32" && arch === "ia32"));
        return { writable, desktop: "unsupported", ...(portable ? { browserOnly: true } : {}) };
      }
      const installed = yield* Effect.promise(() =>
        // oxlint-disable-next-line effecttsgo/promise-all-in-effect -- already inside one Effect.promise; these are plain filesystem promises
        Promise.all([
          ...["python3", "Xvfb", "openbox", "x11vnc", "websockify"].map((command) =>
            NodeFSP.access("/usr/bin/" + command, NodeFSP.constants.X_OK),
          ),
          NodeFSP.access("/opt/matter-bot-chrome/chrome", NodeFSP.constants.X_OK),
          NodeFSP.access("/opt/matter-bot-chrome/display.py", NodeFSP.constants.R_OK),
          NodeFSP.access("/usr/share/novnc/core/rfb.js", NodeFSP.constants.R_OK),
        ]).then(
          () => true,
          () => false,
        ),
      );
      const desktopApps =
        installed &&
        (yield* Effect.promise(async () =>
          // oxlint-disable-next-line effecttsgo/promise-all-in-effect -- already inside one Effect.promise; these are plain filesystem promises
          Promise.all([
            ...[
              "bwrap",
              "scrot",
              "xdotool",
              "tint2",
              "thunar",
              "mousepad",
              "galculator",
              "xsetroot",
              "dbus-run-session",
            ].map((name) => NodeFSP.access("/usr/bin/" + name, NodeFSP.constants.X_OK)),
            NodeFSP.access("/opt/matter-bot-chrome/apps.py", NodeFSP.constants.R_OK),
          ]).then(
            () => true,
            () => false,
          ),
        ));
      return {
        writable,
        desktop: installed ? "installed" : "incomplete",
        ...(desktopApps ? { desktopApps: true } : {}),
      };
    },
  );
  async function load() {
    if (cache !== undefined) return cache;
    let raw: string;
    try {
      await directory(root);
      if (!(await NodeFSP.lstat(file)).isFile())
        throw new MatterBotError({ reason: "invalid_path" });
      raw = await NodeFSP.readFile(file, "utf8");
    } catch (error) {
      if (missing(error)) return (cache = []);
      throw error;
    }
    // Left in place, so going back to the newer Matter finds its bots.
    if (isNewerStateFile(raw)) throw new MatterBotError({ reason: "storage" });
    try {
      const file = readableEntries(JSON.parse(raw), registryEntries);
      const bots = decodeRegistry(file.json).bots.map((bot) => ({
        replyMode: "messages" as const,
        ...bot,
      }));
      unreadable = file.unreadable;
      return (cache = bots);
    } catch {
      await NodeFSP.rename(file, `${file}.corrupt-${NodeCrypto.randomUUID()}`);
      return (cache = []);
    }
  }
  async function save(bots: readonly MatterBot[]) {
    const contents = JSON.stringify({ version: 1, bots }, null, 2) + "\n";
    await writeFileDurably(file, keepUnreadableEntries(contents, registryEntries.key, unreadable));
    cache = bots;
  }
  async function find(id: string) {
    const bot = (await load()).find((entry) => entry.id === id && !entry.archivedAt);
    if (!bot) throw new MatterBotError({ reason: "not_found" });
    return bot;
  }
  async function memoryDir(id: string, create = false) {
    await directory(root, create);
    const home = NodePath.join(root, id);
    await directory(home, create);
    const dir = NodePath.join(home, "memory");
    await directory(dir, create);
    return dir;
  }
  async function memoryPath(id: string, relative: string) {
    await find(id);
    if (!validPath.test(relative) || relative.includes("\n"))
      throw new MatterBotError({ reason: "invalid_path" });
    const dir = await memoryDir(id);
    const target = NodePath.join(dir, relative);
    await directory(NodePath.dirname(target));
    const stat = await NodeFSP.lstat(target).catch((error: unknown) => {
      if (missing(error)) return null;
      throw error;
    });
    if (stat && (!stat.isFile() || stat.nlink !== 1))
      throw new MatterBotError({ reason: "invalid_path" });
    return { target, stat };
  }
  async function read(id: string, relative: string) {
    const { target, stat } = await memoryPath(id, relative);
    if (!stat) throw new MatterBotError({ reason: "not_found" });
    const content = await NodeFSP.readFile(target, "utf8");
    return {
      file: {
        path: relative,
        sha256: NodeCrypto.createHash("sha256").update(content).digest("hex"),
        bytes: Buffer.byteLength(content),
        updatedAt: stat.mtime.toISOString(),
      },
      content,
    };
  }
  const list = Effect.fn("MatterBotStore.list")((includeArchived = false) =>
    lock.withPermit(
      disk(async () => (await load()).filter((b) => includeArchived || !b.archivedAt)),
    ),
  );
  const get = Effect.fn("MatterBotStore.get")((id: string) =>
    lock.withPermit(disk(() => find(id))),
  );
  const create = Effect.fn("MatterBotStore.create")(
    (input: MatterBotCreateRequest, createdBy: MatterBot["createdBy"]) =>
      lock.withPermit(
        disk(async () => {
          const bots = await load();
          const id = NodeCrypto.randomUUID();
          const base =
            input.handle ??
            (input.name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "-")
              .slice(0, 58)
              .replace(/^-|-$/g, "") ||
              "bot");
          let handle = base;
          if (input.handle && bots.some((b) => b.handle === handle))
            throw new MatterBotError({ reason: "conflict" });
          for (let i = 2; bots.some((b) => b.handle === handle); i++) handle = `${base}-${i}`;
          const bot: MatterBot = {
            ...input,
            id,
            handle,
            createdBy,
            createdAt: new Date().toISOString(),
            archivedAt: null,
            mainThreadId: null,
            projectId: input.projectId ?? null,
            enabled: input.enabled ?? true,
            replyMode: input.replyMode ?? "messages",
            dailyCheckIns: input.dailyCheckIns ?? newBotsCheckInDaily(stateDir),
            options: input.options ?? [],
            grants:
              input.grants?.desktopApps && !input.grants.browser
                ? { ...input.grants, desktopApps: false }
                : (input.grants ?? {
                    delegate: false,
                    createBots: false,
                    browser: true,
                    messageBots: false,
                  }),
            usageCap: input.usageCap ?? null,
          };
          await NodeFSP.mkdir(NodePath.dirname(root), { recursive: true });
          const dir = await memoryDir(id, true);
          try {
            for (const folder of folders) await directory(NodePath.join(dir, folder), true);
            await writeFileDurably(
              NodePath.join(dir, "IDENTITY.md"),
              matterBotIdentitySeed(bot.name, bot.rolePrompt),
            );
            await writeFileDurably(NodePath.join(dir, "MEMORY.md"), "# Memory\n");
            await save([...bots, bot]);
          } catch (error) {
            await NodeFSP.rm(NodePath.join(root, id), { recursive: true, force: true });
            throw error;
          }
          return bot;
        }),
      ),
  );
  const update = Effect.fn("MatterBotStore.update")(
    (
      id: string,
      patch: MatterBotUpdateRequest &
        Partial<Pick<MatterBot, "mainThreadId">> & { archivedAt?: string },
      expected?: Pick<MatterBot, "lastRestore">,
    ) =>
      lock.withPermit(
        disk(async () => {
          const bot = await find(id);
          const bots = await load();
          if (bots.some((b) => b.id !== id && b.handle === patch.handle))
            throw new MatterBotError({ reason: "conflict" });
          if (expected && expected.lastRestore?.archivedAt !== bot.lastRestore?.archivedAt)
            throw new MatterBotError({ reason: "conflict" });
          const { expectedGrants, ...change } = patch;
          if (
            expectedGrants &&
            Object.keys(MatterBotGrants.fields).some((name) => {
              const key = name as keyof MatterBotGrants;
              return Boolean(expectedGrants[key]) !== Boolean(bot.grants[key]);
            })
          )
            throw new MatterBotError({ reason: "conflict" });
          const next = { ...bot, ...change };
          if (!next.grants.browser && next.grants.desktopApps)
            next.grants = { ...next.grants, desktopApps: false };
          if (patch.enabled && bot.lastRestore?.awaitingResume)
            next.lastRestore = { ...bot.lastRestore, awaitingResume: false };
          const previous = bot.lastRestore?.archivedAt;
          // Two retirements can share a clock tick, or the host clock can move backwards.
          if (patch.archivedAt && previous && patch.archivedAt <= previous)
            next.archivedAt = new Date(Date.parse(previous) + 1).toISOString();
          await save(bots.map((b) => (b.id === id ? next : b)));
          return next;
        }),
      ),
  );
  const restore = Effect.fn("MatterBotStore.restore")((id: string, expectedArchivedAt: string) =>
    lock.withPermit(
      disk(async () => {
        const bots = await load();
        const bot = bots.find((entry) => entry.id === id);
        if (!bot) throw new MatterBotError({ reason: "not_found" });
        if (
          !bot.archivedAt ||
          bot.archivedAt !== expectedArchivedAt ||
          bots.some((other) => other !== bot && (other.id === id || other.handle === bot.handle))
        )
          throw new MatterBotError({ reason: "conflict" });
        const next = {
          ...bot,
          enabled: false,
          archivedAt: null,
          lastRestore: { archivedAt: bot.archivedAt, awaitingResume: true },
        };
        await save(bots.map((entry) => (entry === bot ? next : entry)));
      }),
    ),
  );
  const remove = Effect.fn("MatterBotStore.remove")((id: string) =>
    lock.withPermit(
      disk(async () => {
        await save((await load()).filter((b) => b.id !== id));
        await NodeFSP.rm(NodePath.join(root, id), { recursive: true, force: true });
      }),
    ),
  );
  const readDisk = Effect.fn("MatterBotStore.readMemory")((id: string, relative: string) =>
    lock.withPermit(disk(() => read(id, relative))),
  );
  const listDisk = Effect.fn("MatterBotStore.listMemory")((id: string) =>
    lock.withPermit(
      disk(async () => {
        await find(id);
        const dir = await memoryDir(id);
        const paths = ["IDENTITY.md", "MEMORY.md"];
        for (const folder of folders) {
          await directory(NodePath.join(dir, folder));
          for (const entry of await NodeFSP.readdir(NodePath.join(dir, folder), {
            withFileTypes: true,
          })) {
            const relative = folder + "/" + entry.name;
            if (entry.isFile() && validPath.test(relative)) paths.push(relative);
          }
        }
        return paths.sort();
      }),
    ),
  );
  const diskVersions = Effect.fn("MatterBotStore.memoryVersions")(function* (id: string) {
    const paths = yield* listDisk(id);
    return yield* disk(async () => {
      const versions = [];
      for (const path of paths) {
        const { stat } = await memoryPath(id, path);
        if (stat) versions.push({ path, version: [stat.ino, stat.ctimeMs, stat.size].join("-") });
      }
      return versions;
    });
  });
  const writeDisk = Effect.fn("MatterBotStore.writeMemory")(
    (id: string, input: MatterBotMemoryWriteRequest) =>
      lock.withPermit(
        disk(async () => {
          const { target, stat } = await memoryPath(id, input.path);
          const previous = stat ? (await read(id, input.path)).file.sha256 : null;
          if (previous !== input.expectedSha256) throw new MatterBotError({ reason: "conflict" });
          await writeFileDurably(target, input.content);
          return (await read(id, input.path)).file;
        }),
      ),
  );
  const sql = Option.getOrUndefined(yield* Effect.serviceOption(SqlClient.SqlClient));
  const memory = sql ? makeMemoryStore(sql) : undefined;
  const curated = (path: string) =>
    validPath.test(path) && path !== "IDENTITY.md" && !path.startsWith("journal/");
  const ready = new Set<string>();
  let sharedReady = false;
  const ensureShared = Effect.fn("MatterBotStore.ensureSharedMemory")(function* () {
    if (!memory || !sql) return yield* new MatterBotError({ reason: "storage" });
    if (!sharedReady) {
      yield* createMemoryTables(sql).pipe(Effect.mapError(storage));
      yield* memory.seedShared().pipe(Effect.mapError(storage));
      sharedReady = true;
    }
    return memory;
  });
  const ensure = Effect.fn("MatterBotStore.importMemory")(function* (id: string) {
    if (!memory || !sql) return yield* new MatterBotError({ reason: "storage" });
    yield* get(id);
    if (!ready.has(id)) {
      yield* createMemoryTables(sql).pipe(Effect.mapError(storage));
      if (!(yield* memory.versions(id)).length) {
        const files = [];
        for (const path of (yield* listDisk(id)).filter(curated))
          files.push({ path, content: (yield* readDisk(id, path)).content });
        yield* memory.seed(id, files).pipe(Effect.mapError(storage));
        sharedReady = true;
      } else if (!sharedReady) {
        yield* memory.seedShared().pipe(Effect.mapError(storage));
        sharedReady = true;
      }
      ready.add(id);
    }
    return memory;
  });
  const documents = Effect.fn("MatterBotStore.documents")(function* (id: string, shared = false) {
    const db = yield* ensure(id);
    return yield* db.docs(shared ? "" : id).pipe(Effect.mapError(storage));
  });
  const info = (
    doc: { path: string; content: string; updatedAt: string; revision?: number },
    scope?: MatterBotMemoryOwnerScope,
  ) => ({
    path: doc.path,
    updatedAt: doc.updatedAt,
    bytes: Buffer.byteLength(doc.content),
    sha256: NodeCrypto.createHash("sha256").update(doc.content).digest("hex"),
    ...(scope ? { scope } : {}),
    ...(doc.revision !== undefined ? { revision: doc.revision } : {}),
  });
  const readMemory = Effect.fn("MatterBotStore.read")(function* (
    id: string,
    path: string,
    shared = false,
  ) {
    if (!shared && (!memory || !curated(path))) {
      const result = yield* readDisk(id, path);
      return { file: { ...result.file, scope: "personal" as const }, content: result.content };
    }
    const doc = yield* (yield* ensure(id)).document(shared ? "" : id, path);
    if (!doc) return yield* new MatterBotError({ reason: "not_found" });
    return { file: info(doc, shared ? "shared" : "personal"), content: doc.content };
  });
  const listMemory = Effect.fn("MatterBotStore.files")(function* (id: string) {
    const diskPaths = yield* listDisk(id);
    if (!memory) return diskPaths;
    return [
      ...diskPaths.filter((path) => !curated(path)),
      ...(yield* (yield* ensure(id)).versions(id)).map((d) => d.path),
    ].sort();
  });
  const memoryVersions = Effect.fn("MatterBotStore.versions")(function* (id: string) {
    const versions = yield* diskVersions(id);
    if (!memory) return versions;
    return [
      ...versions.filter((v) => !curated(v.path)),
      ...(yield* (yield* ensure(id)).versions(id))
        .filter((d) => d.path !== "ARCHIVE.md")
        .map((d) => ({ path: d.path, version: "revision-" + d.revision })),
    ];
  });
  const sharedMemoryVersions = Effect.fn("MatterBotStore.sharedVersions")(function* () {
    if (!memory) return [];
    const db = yield* ensureShared();
    return (yield* db.versions(""))
      .filter((d) => d.path !== "ARCHIVE.md")
      .map((d) => ({ path: d.path, version: "revision-" + d.revision }));
  });
  const listSharedMemory = Effect.fn("MatterBotStore.listSharedMemory")(function* () {
    const db = yield* ensureShared();
    const all = yield* db.docs("").pipe(Effect.mapError(storage));
    return all.map((doc) => info(doc, "shared"));
  });
  const readSharedMemory = Effect.fn("MatterBotStore.readSharedMemory")(function* (path: string) {
    if (!validSharedPath.test(path) || path.includes("\n"))
      return yield* new MatterBotError({ reason: "invalid_path" });
    const doc = yield* (yield* ensureShared()).document("", path);
    if (!doc) return yield* new MatterBotError({ reason: "not_found" });
    return { file: info(doc, "shared"), content: doc.content };
  });
  const writeSharedMemory = Effect.fn("MatterBotStore.writeSharedMemory")(function* (
    input: MatterBotMemoryWriteRequest,
  ) {
    if (!validSharedPath.test(input.path) || input.path.includes("\n"))
      return yield* new MatterBotError({ reason: "invalid_path" });
    if (!sql || !memory) return yield* new MatterBotError({ reason: "storage" });
    const db = yield* ensureShared();
    const doc = yield* db.document("", input.path);
    if ((doc ? info(doc).sha256 : null) !== input.expectedSha256)
      return yield* new MatterBotError({ reason: "conflict" });
    if (
      input.expectedRevision !== undefined &&
      (doc?.revision ?? 0) !== (input.expectedRevision ?? 0)
    )
      return yield* new MatterBotError({ reason: "conflict" });
    if (input.path !== "ARCHIVE.md") {
      const { limit, measure } = botMemoryBudget();
      if (measure(input.content) > Math.max(limit, measure(doc?.content ?? "")))
        return yield* new MatterBotError({ reason: "limit" });
    }
    if (
      !(yield* sql
        .withTransaction(db.commit("", input.path, input.content, doc?.revision ?? 0))
        .pipe(Effect.mapError(storage)))
    )
      return yield* new MatterBotError({ reason: "conflict" });
    return (yield* readSharedMemory(input.path)).file;
  });
  const removeSharedMemory = Effect.fn("MatterBotStore.removeSharedMemory")(function* (
    path: string,
    expected?: { expectedRevision?: number; expectedSha256?: string },
  ) {
    if (!isDeletableSharedMemoryDocument(path) || path.includes("\n"))
      return yield* new MatterBotError({ reason: "invalid_path" });
    if (!sql || !memory) return yield* new MatterBotError({ reason: "storage" });
    const db = yield* ensureShared();
    const doc = yield* db.document("", path);
    if (!doc) return yield* new MatterBotError({ reason: "not_found" });
    if (expected?.expectedSha256 !== undefined && info(doc).sha256 !== expected.expectedSha256)
      return yield* new MatterBotError({ reason: "conflict" });
    if (expected?.expectedRevision !== undefined && doc.revision !== expected.expectedRevision)
      return yield* new MatterBotError({ reason: "conflict" });
    if (
      !(yield* sql
        .withTransaction(db.remove("", path, doc.revision))
        .pipe(Effect.mapError(storage)))
    )
      return yield* new MatterBotError({ reason: "conflict" });
  });
  const writeMemory = Effect.fn("MatterBotStore.save")(function* (
    id: string,
    input: MatterBotMemoryWriteRequest,
  ) {
    if (input.scope === "shared") {
      yield* get(id);
      return yield* writeSharedMemory(input);
    }
    if (!sql || !memory || !curated(input.path)) {
      const file = yield* writeDisk(id, input);
      return { ...file, scope: "personal" as const };
    }
    yield* disk(() => memoryPath(id, input.path));
    const doc = yield* (yield* ensure(id)).document(id, input.path);
    if ((doc ? info(doc).sha256 : null) !== input.expectedSha256)
      return yield* new MatterBotError({ reason: "conflict" });
    if (
      input.expectedRevision !== undefined &&
      (doc?.revision ?? 0) !== (input.expectedRevision ?? 0)
    )
      return yield* new MatterBotError({ reason: "conflict" });
    if (input.path !== "ARCHIVE.md") {
      const { limit, measure } = botMemoryBudget();
      if (measure(input.content) > Math.max(limit, measure(doc?.content ?? "")))
        return yield* new MatterBotError({ reason: "limit" });
    }
    if (
      !(yield* sql
        .withTransaction(memory.commit(id, input.path, input.content, doc?.revision ?? 0))
        .pipe(Effect.mapError(storage)))
    )
      return yield* new MatterBotError({ reason: "conflict" });
    return (yield* readMemory(id, input.path)).file;
  });
  const remember = Effect.fn("MatterBotStore.remember")(function* (
    id: string,
    input: MatterBotRememberRequest,
    source: { threadId: string; runId?: string | undefined },
  ) {
    return yield* (yield* ensure(id)).remember(id, input, source);
  });
  const loadAndArchiveBotMemory = Effect.fn("MatterBotStore.loadAndArchiveBotMemory")(function* (
    id: string,
    now: Date,
  ) {
    return yield* (yield* ensure(id)).loadAndArchiveBotMemory(id, now);
  });
  const appendJournal = Effect.fn("MatterBotStore.appendJournal")(
    (id: string, date: string, marker: string, line: string) =>
      lock.withPermit(
        disk(async () => {
          const { target, stat } = await memoryPath(id, `journal/${date}.md`);
          const before = stat ? await NodeFSP.readFile(target, "utf8") : "";
          if (!before.includes(marker))
            await writeFileDurably(target, before + `\n- ${line} ${marker}\n`);
        }),
      ),
  );
  return {
    appendJournal,
    documents,
    remember,
    loadAndArchiveBotMemory,
    hostStatus: () =>
      hostStatus().pipe(
        Effect.map((status) => ({
          ...status,
          newBotsCheckInDaily: newBotsCheckInDaily(stateDir),
        })),
      ),
    list,
    get,
    create,
    update,
    restore,
    remove,
    listMemory,
    memoryVersions,
    sharedMemoryVersions,
    listSharedMemory,
    readSharedMemory,
    writeSharedMemory,
    removeSharedMemory,
    readMemory,
    writeMemory,
  };
});
export class MatterBotStore extends Context.Service<MatterBotStore, Effect.Success<typeof make>>()(
  "t3/matter/bots/MatterBotStore",
) {}
export const layer = Layer.effect(MatterBotStore, make);
