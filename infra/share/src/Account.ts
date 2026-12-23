import { exceedsMatterArtifactLimit } from "@t3tools/contracts/matterBotArtifacts";
import type {
  HostedPage,
  HostedPageRefusal,
  HostedPageRequest,
} from "@t3tools/shared/matterShareHost";
import { DurableObject } from "cloudflare:workers";
import { type Env, LIMITS } from "./env.ts";
import { json, readBody, refuse } from "./http.ts";
import { type Caller, checkProof, PROOF_MEMORY_MS, SHARE_PROOF_HEADER } from "./identity.ts";

/** Set by the Worker after it verified the relay's token; whatever a client sent there is replaced. */
export const CALLER_HEADER = "x-matter-caller";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Longer than any token lives, so a publish still on its way can't bring an ended page back.
const GONE_MS = DAY;
const KINDS = new Set(["doc", "html", "react", "ui"]);
const NAME = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

type Row = {
  id: string;
  environment_id: string;
  name: string | null;
  title: string;
  version: number;
  bytes: number;
  updated_at: number;
  expires_at: number | null;
};

function parsePage(body: Uint8Array): HostedPageRequest | null {
  let value: Record<string, unknown>;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body));
  } catch {
    return null;
  }
  const { kind, title, content, version, followLatest, name, expiresAt, key } = value ?? {};
  const at = typeof expiresAt === "string" ? Date.parse(expiresAt) : null;
  if (
    typeof kind !== "string" ||
    !KINDS.has(kind) ||
    typeof title !== "string" ||
    !title.trim() ||
    title.length > 160 ||
    typeof content !== "string" ||
    typeof version !== "number" ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    (name !== null && (typeof name !== "string" || !NAME.test(name))) ||
    (expiresAt !== null && (at === null || !Number.isFinite(at) || at <= Date.now())) ||
    typeof key !== "string" ||
    !/^[\w-]{43}$/.test(key)
  )
    return null;
  return {
    kind: kind as HostedPageRequest["kind"],
    title,
    content,
    version,
    followLatest: followLatest === true,
    name,
    expiresAt: at === null ? null : new Date(at).toISOString(),
    key,
  };
}

/**
 * One Matter account: what it shares, its limits, and which signed requests it has already used.
 * Changes to its pages run one at a time, so requests sent together can't pass a limit together.
 */
export class Account extends DurableObject<Env> {
  #turn: Promise<unknown> = Promise.resolve();
  #ready = false;

  #sql<T extends Record<string, SqlStorageValue>>(query: string, ...values: SqlStorageValue[]) {
    if (!this.#ready) {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS pages(id TEXT PRIMARY KEY,environment_id TEXT NOT NULL,name TEXT,
          title TEXT NOT NULL,version INTEGER NOT NULL,bytes INTEGER NOT NULL,
          updated_at INTEGER NOT NULL,expires_at INTEGER) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS gone(id TEXT PRIMARY KEY,until INTEGER NOT NULL) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS used(proof TEXT PRIMARY KEY,until INTEGER NOT NULL) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS hits(window TEXT PRIMARY KEY,until INTEGER NOT NULL,
          count INTEGER NOT NULL) WITHOUT ROWID;`);
      this.#ready = true;
    }
    return this.ctx.storage.sql.exec<T>(query, ...values);
  }

  #inTurn<A>(work: () => Promise<A>) {
    const result = this.#turn.then(work, work);
    this.#turn = result.catch(() => undefined);
    return result;
  }

  /** Counts one more in each window, or none when any is full. */
  #count(what: string, windows: ReadonlyArray<readonly [length: number, limit: number]>) {
    const now = Date.now();
    const keys = windows.map(([length, limit]) => ({
      window: `${what}:${length}:${Math.floor(now / length)}`,
      until: now + length,
      limit,
    }));
    for (const { window, limit } of keys) {
      const [hit] = this.#sql<{ count: number }>("SELECT count FROM hits WHERE window=?", window);
      if (hit && hit.count >= limit) return false;
    }
    for (const { window, until } of keys)
      this.#sql(
        "INSERT INTO hits VALUES(?,?,1) ON CONFLICT(window) DO UPDATE SET count=count+1",
        window,
        until,
      );
    return true;
  }

  #prune() {
    const now = Date.now();
    this.#sql("DELETE FROM used WHERE until<?", now);
    this.#sql("DELETE FROM hits WHERE until<?", now);
    this.#sql("DELETE FROM gone WHERE until<?", now);
    this.#sql("DELETE FROM pages WHERE expires_at<=?", now);
  }

  override async fetch(request: Request) {
    const caller = JSON.parse(request.headers.get(CALLER_HEADER)!) as Caller;
    if (!this.#count("request", [[60_000, LIMITS.requestsPerMinute]])) return refuse("too_often");
    const body = await readBody(request, LIMITS.requestBytes);
    if (!body) return refuse("too_large");
    const path = new URL(request.url).pathname;
    const proof = await checkProof(this.env, caller, {
      method: request.method,
      path,
      body,
      proof: request.headers.get(SHARE_PROOF_HEADER),
    });
    if (!proof) return refuse("sign_in");
    const used = this.#sql(
      "INSERT OR IGNORE INTO used VALUES(?,?) RETURNING proof",
      proof,
      Date.now() + PROOF_MEMORY_MS,
    ).toArray();
    if (!used.length || this.ctx.storage.kv.get("closed")) return refuse("sign_in");
    const id = /^\/v1\/pages\/([a-z2-7]{26})$/.exec(path)?.[1];
    if (request.method === "PUT" && id) {
      const page = parsePage(body);
      if (!page) return refuse("invalid");
      if (exceedsMatterArtifactLimit(page.content)) return refuse("too_large");
      const refusal = await this.#inTurn(() => this.#publish(id, caller, page));
      return refusal ? refuse(refusal) : json({ id, version: page.version });
    }
    if (request.method === "DELETE" && id) {
      const refusal = await this.#inTurn(() => this.#end(id, caller.account));
      return refusal ? refuse(refusal) : json({ id });
    }
    if (request.method === "GET") return json({ pages: this.#list() });
    if (request.method === "DELETE") {
      await this.#inTurn(() => this.#endAll(caller.account));
      return json({ pages: [] });
    }
    return refuse("invalid");
  }

  async #publish(
    id: string,
    { account, environmentId }: Caller,
    page: HostedPageRequest,
  ): Promise<HostedPageRefusal | null> {
    if (this.ctx.storage.kv.get("disabled")) return "disabled";
    this.#prune();
    if (this.#sql("SELECT 1 FROM gone WHERE id=?", id).toArray().length) return "ended";
    const [saved] = this.#sql<Row>("SELECT * FROM pages WHERE id=?", id).toArray();
    if (saved && saved.environment_id !== environmentId) return "not_yours";
    const others = this.#sql<{ count: number; bytes: number }>(
      "SELECT COUNT(*) count,COALESCE(SUM(bytes),0) bytes FROM pages WHERE id<>?",
      id,
    ).one();
    const bytes = new TextEncoder().encode(page.content).byteLength;
    if (others.count >= LIMITS.pages || others.bytes + bytes > LIMITS.bytes) return "full";
    const allowed = this.#count("publish", [
      [HOUR, LIMITS.publishesPerHour],
      [DAY, LIMITS.publishesPerDay],
    ]);
    if (!allowed) return "too_often";
    const save = (row: Row) =>
      this.#sql(
        "INSERT OR REPLACE INTO pages VALUES(?,?,?,?,?,?,?,?)",
        ...([
          row.id,
          row.environment_id,
          row.name,
          row.title,
          row.version,
          row.bytes,
          row.updated_at,
          row.expires_at,
        ] as const),
      );
    const next: Row = {
      id,
      environment_id: environmentId,
      name: page.name,
      title: page.title,
      version: page.version,
      bytes,
      updated_at: Date.now(),
      expires_at: page.expiresAt ? Date.parse(page.expiresAt) : null,
    };
    // Counted before the page goes up. If this stops halfway, the page is still listed and can be ended.
    save({ ...next, bytes: Math.max(bytes, saved?.bytes ?? 0) });
    const refusal = await this.env.PAGES.getByName(id).publish(
      id,
      { account, environmentId },
      page,
    );
    if (!refusal) save(next);
    else if (saved && refusal !== "ended") save(saved);
    else this.#sql("DELETE FROM pages WHERE id=?", id);
    return refusal;
  }

  async #end(id: string, account: string) {
    const refusal = await this.env.PAGES.getByName(id).endFor(account);
    if (!refusal) this.forget(id);
    return refusal;
  }

  async #endAll(account: string) {
    for (const { id } of this.#sql<{ id: string }>("SELECT id FROM pages").toArray())
      await this.#end(id, account);
  }

  #list(): HostedPage[] {
    return this.#sql<Row>(
      "SELECT * FROM pages WHERE expires_at IS NULL OR expires_at>? ORDER BY updated_at DESC",
      Date.now(),
    )
      .toArray()
      .map((row) => ({
        id: row.id,
        name: row.name,
        title: row.title,
        environmentId: row.environment_id,
        version: row.version,
        updatedAt: new Date(row.updated_at).toISOString(),
        expiresAt: row.expires_at === null ? null : new Date(row.expires_at).toISOString(),
      }));
  }

  forget(id: string) {
    this.#sql("DELETE FROM pages WHERE id=?", id);
    this.#sql("INSERT OR REPLACE INTO gone VALUES(?,?)", id, Date.now() + GONE_MS);
  }

  describe() {
    return { disabled: this.ctx.storage.kv.get("disabled") === true, pages: this.#list() };
  }

  /** Turns every page off or on again, and refuses new ones while it is off. */
  async setDisabled(disabled: boolean) {
    this.ctx.storage.kv.put("disabled", disabled);
    await this.#inTurn(async () => {
      const pages = this.#sql<{ id: string }>("SELECT id FROM pages").toArray();
      await Promise.all(
        pages.map(({ id }) => this.env.PAGES.getByName(id).hold("account", disabled)),
      );
    });
  }

  /** The Matter account is gone: so is everything here, once no token it was given can still work. */
  async erase(account: string) {
    this.ctx.storage.kv.put("closed", true);
    await this.#inTurn(() => this.#endAll(account));
    await this.ctx.storage.setAlarm(Date.now() + HOUR);
  }

  override async alarm() {
    if (!this.ctx.storage.kv.get("closed")) return;
    this.#ready = false;
    await this.ctx.storage.deleteAll();
  }
}
