import type { HostedPageMeta } from "@t3tools/shared/matterHostedPage";
import type { HostedPageRefusal } from "@t3tools/shared/matterShareHost";
import { DurableObject } from "cloudflare:workers";
import type { Report } from "./Desk.ts";
import type { Env } from "./env.ts";
import { sha256 } from "./identity.ts";

type Owner = { readonly account: string; readonly environmentId: string };
export type Hold = "page" | "account";
type Bytes = Uint8Array<ArrayBuffer>;
export interface NewPage extends Owner, Omit<HostedPageMeta, "key"> {
  readonly id: string;
  readonly kind: string;
  readonly title: string;
  readonly version: number;
  readonly followLatest: boolean;
  readonly keyHash: string;
  /** Of what its author wrote, so the same version sent twice is told from a different one. */
  readonly digest: string;
  readonly csp: string;
}
interface Meta extends NewPage {
  readonly parts: number;
  /** Different after every publish, so the Worker knows whether the copy it has is still the page. */
  readonly tag: string;
  readonly updatedAt: string;
  /** Turned off by the service owner, for this page alone or with its whole account. */
  readonly holds: readonly Hold[];
  readonly reported: boolean;
}
/** All that is left of a page, for good. `tell` is who still has to hear that it ended. */
interface Ended {
  readonly tell: { readonly id: string; account: string | null; reported: boolean } | null;
}

// Cloudflare stores up to 8 MB in one value.
const PART_BYTES = 4_000_000;
const RETRY_MS = 60 * 60 * 1000;

const isOver = ({ expiresAt }: { readonly expiresAt: string | null }) =>
  expiresAt !== null && Date.parse(expiresAt) <= Date.now();

/**
 * One shared page, kept as the bytes visitors get. Its address is used once: after the page ends
 * nobody can publish there again, not even who made it.
 */
export class Page extends DurableObject<Env> {
  #meta() {
    return this.ctx.storage.kv.get<Meta>("meta");
  }

  /** Why `page` can't go up here, or null. Writes nothing. */
  refusal(
    page: Pick<NewPage, "account" | "environmentId" | "version" | "digest">,
  ): HostedPageRefusal | null {
    if (this.ctx.storage.kv.get("ended")) return "ended";
    const saved = this.#meta();
    if (!saved) return null;
    if (saved.account !== page.account || saved.environmentId !== page.environmentId)
      return "not_yours";
    if (isOver(saved)) return "ended";
    if (saved.holds.length) return "disabled";
    const isSame = page.version === saved.version && page.digest === saved.digest;
    return page.version > saved.version || isSame ? null : "stale";
  }

  async publish(page: NewPage, body: Bytes): Promise<HostedPageRefusal | null> {
    const refusal = this.refusal(page);
    if (refusal) return refusal;
    const { kv } = this.ctx.storage;
    const saved = this.#meta();
    const parts = Math.ceil(body.byteLength / PART_BYTES);
    this.ctx.storage.transactionSync(() => {
      for (let part = 0; part < parts; part++)
        kv.put(`body:${part}`, body.slice(part * PART_BYTES, (part + 1) * PART_BYTES));
      for (let part = parts; part < (saved?.parts ?? 0); part++) kv.delete(`body:${part}`);
      kv.put<Meta>("meta", {
        ...page,
        parts,
        tag: crypto.randomUUID(),
        updatedAt: new Date().toISOString(),
        holds: [],
        reported: saved?.reported ?? false,
      });
    });
    if (page.expiresAt !== (saved?.expiresAt ?? null))
      await (page.expiresAt
        ? this.ctx.storage.setAlarm(Date.parse(page.expiresAt))
        : this.ctx.storage.deleteAlarm());
    return null;
  }

  /**
   * What a visitor gets, or null. Handed over whole and at once: while an object is sending to a slow
   * visitor, it spends the day's running time of the whole service. `known` is the copy the Worker has.
   */
  open(name: string | null, known: string | null) {
    const meta = this.#meta();
    if (!meta || isOver(meta) || meta.holds.length || (name && name !== meta.name)) return null;
    const { csp, tag, parts } = meta;
    if (tag === known) return { csp, tag, body: null };
    const body = Array.from({ length: parts }, (_, part) =>
      this.ctx.storage.kv.get<Bytes>(`body:${part}`),
    );
    return body.every((part) => part !== undefined) ? { csp, tag, body } : null;
  }

  /** What the service owner sees. Never the content. */
  describe() {
    const meta = this.#meta();
    if (!meta) return null;
    const { keyHash: _key, digest: _digest, csp: _csp, parts: _parts, tag: _tag, ...shown } = meta;
    return { ...shown, over: isOver(meta) };
  }

  hold(hold: Hold, on: boolean) {
    const meta = this.#meta();
    if (!meta) return false;
    const others = meta.holds.filter((other) => other !== hold);
    this.ctx.storage.kv.put<Meta>("meta", { ...meta, holds: on ? [...others, hold] : others });
    return true;
  }

  async report(words: Pick<Report, "reason" | "details" | "contact">) {
    const meta = this.#meta();
    if (!meta || isOver(meta)) return "ended";
    const { id, account, title } = meta;
    if (!meta.reported) this.ctx.storage.kv.put<Meta>("meta", { ...meta, reported: true });
    const desk = this.env.DESK.getByName("desk");
    const saved = await desk.report({ page: id, account, title, ...words });
    // It may have ended while its report was on the way.
    if (!this.#meta()) await desk.clear(id);
    return saved ? "saved" : "full";
  }

  /** Ends the page for its own account. A page that is already gone counts as ended. */
  async endFor(account: string): Promise<HostedPageRefusal | null> {
    const meta = this.#meta();
    if (!meta) return null;
    if (meta.account !== account) return "not_yours";
    await this.#end({ ...meta, account: null });
    return null;
  }

  async endWithKey(key: string): Promise<HostedPageRefusal | null> {
    const keyHash = await sha256(key);
    const meta = this.#meta();
    if (!meta) return null;
    if (meta.keyHash !== keyHash) return "not_yours";
    await this.#end(meta);
    return null;
  }

  override async alarm() {
    const meta = this.#meta();
    if (!meta) return this.#tell();
    if (isOver(meta)) await this.#end(meta);
  }

  async #end({ id, account, reported }: NonNullable<Ended["tell"]>) {
    const { kv } = this.ctx.storage;
    // Nothing can be written once the storage is full, so the page itself goes first and by itself.
    // From here on it no longer opens, also when the rest fails and has to be asked for again.
    for (const key of Array.from(kv.list({ prefix: "body:" }), ([key]) => key)) kv.delete(key);
    await this.ctx.storage.sync();
    this.ctx.storage.transactionSync(() => {
      for (const key of Array.from(kv.list(), ([key]) => key)) kv.delete(key);
      kv.put<Ended>("ended", { tell: { id, account, reported } });
    });
    await this.#tell();
  }

  /** The page is down whatever happens here, so a failure is only tried again later. */
  async #tell() {
    const tell = this.ctx.storage.kv.get<Ended>("ended")?.tell;
    try {
      if (tell?.account)
        await this.env.ACCOUNTS.getByName(tell.account).forget(tell.account, tell.id);
      if (tell?.reported) await this.env.DESK.getByName("desk").clear(tell.id);
    } catch {
      await this.ctx.storage.setAlarm(Date.now() + RETRY_MS);
      return;
    }
    if (tell) this.ctx.storage.kv.put<Ended>("ended", { tell: null });
    await this.ctx.storage.deleteAlarm();
  }
}
