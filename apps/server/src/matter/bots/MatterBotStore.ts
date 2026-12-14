// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- The on-disk store checks link metadata and hashes the same bytes it saves.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  MatterBot,
  MatterBotGrants,
  MatterBotVoiceRefusalRequest,
  type MatterBotCreateRequest,
  type MatterBotHostStatus,
  type MatterBotMemoryWriteRequest,
  type MatterBotUpdateRequest,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as ServerConfig from "../../config.ts";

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
  ]),
  /** With `request_waiting`: what waits. */
  waitingOn: Schema.optional(Schema.Literals(["approval", "question"])),
  /** With either request reason: the request and the chat that asks, or could not be read. */
  request: Schema.optional(MatterBotVoiceRefusalRequest),
  cause: Schema.optional(Schema.Defect()),
}) {}

const isBotError = Schema.is(MatterBotError);
const disk = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) =>
      isBotError(cause) ? cause : new MatterBotError({ reason: "storage", cause }),
  }).pipe(Effect.uninterruptible);
const registry = Schema.Struct({ version: Schema.Literal(1), bots: Schema.Array(MatterBot) });
const decodeRegistry = Schema.decodeUnknownSync(registry);
const validPath =
  /^(?:IDENTITY\.md|MEMORY\.md|(?:topics|playbooks)\/[\w-][\w.-]{0,120}\.md|journal\/\d{4}-\d{2}-\d{2}\.md)$/;
const folders = ["topics", "playbooks", "journal"] as const;
const missing = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

async function atomicWrite(file: string, content: string) {
  const temp = NodePath.join(NodePath.dirname(file), `.write-${NodeCrypto.randomUUID()}`);
  try {
    await NodeFSP.writeFile(temp, content, { flag: "wx", mode: 0o600, flush: true });
    await NodeFSP.rename(temp, file);
  } finally {
    await NodeFSP.rm(temp, { force: true });
  }
}

export const make = Effect.gen(function* () {
  const root = NodePath.join((yield* ServerConfig.ServerConfig).stateDir, "matter-bots");
  const lock = yield* Semaphore.make(1);
  const file = NodePath.join(root, "bots.json");
  let cache: readonly MatterBot[] | undefined;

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
    try {
      return (cache = decodeRegistry(JSON.parse(raw)).bots);
    } catch {
      await NodeFSP.rename(file, `${file}.corrupt-${NodeCrypto.randomUUID()}`);
      return (cache = []);
    }
  }
  async function save(bots: readonly MatterBot[]) {
    await atomicWrite(file, JSON.stringify({ version: 1, bots }, null, 2) + "\n");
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
            options: input.options ?? [],
            grants:
              input.grants?.desktopApps && !input.grants.browser
                ? { ...input.grants, desktopApps: false }
                : (input.grants ?? {
                    delegate: false,
                    createBots: false,
                    browser: false,
                    messageBots: false,
                  }),
            usageCap: input.usageCap ?? null,
          };
          await NodeFSP.mkdir(NodePath.dirname(root), { recursive: true });
          const dir = await memoryDir(id, true);
          try {
            for (const folder of folders) await directory(NodePath.join(dir, folder), true);
            await atomicWrite(
              NodePath.join(dir, "IDENTITY.md"),
              `# ${bot.name}\n\n${bot.rolePrompt}\n`,
            );
            await atomicWrite(NodePath.join(dir, "MEMORY.md"), "# Memory\n");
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
  const readMemory = Effect.fn("MatterBotStore.readMemory")((id: string, relative: string) =>
    lock.withPermit(disk(() => read(id, relative))),
  );
  const listMemory = Effect.fn("MatterBotStore.listMemory")((id: string) =>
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
  const memoryVersions = Effect.fn("MatterBotStore.memoryVersions")(function* (id: string) {
    const paths = yield* listMemory(id);
    return yield* disk(async () => {
      const versions = [];
      for (const path of paths) {
        const { stat } = await memoryPath(id, path);
        if (stat) versions.push({ path, version: [stat.ino, stat.ctimeMs, stat.size].join("-") });
      }
      return versions;
    });
  });
  const writeMemory = Effect.fn("MatterBotStore.writeMemory")(
    (id: string, input: MatterBotMemoryWriteRequest) =>
      lock.withPermit(
        disk(async () => {
          const { target, stat } = await memoryPath(id, input.path);
          const previous = stat ? (await read(id, input.path)).file.sha256 : null;
          if (previous !== input.expectedSha256) throw new MatterBotError({ reason: "conflict" });
          await atomicWrite(target, input.content);
          return (await read(id, input.path)).file;
        }),
      ),
  );
  const appendJournal = Effect.fn("MatterBotStore.appendJournal")(
    (id: string, date: string, marker: string, line: string) =>
      lock.withPermit(
        disk(async () => {
          const { target, stat } = await memoryPath(id, `journal/${date}.md`);
          const before = stat ? await NodeFSP.readFile(target, "utf8") : "";
          if (!before.includes(marker))
            await atomicWrite(target, before + `\n- ${line} ${marker}\n`);
        }),
      ),
  );
  return {
    hostStatus,
    list,
    get,
    create,
    update,
    restore,
    remove,
    listMemory,
    memoryVersions,
    readMemory,
    writeMemory,
    appendJournal,
  };
});
export class MatterBotStore extends Context.Service<MatterBotStore, Effect.Success<typeof make>>()(
  "t3/matter/bots/MatterBotStore",
) {}
export const layer = Layer.effect(MatterBotStore, make);
