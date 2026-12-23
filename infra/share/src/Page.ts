import { renderReaderPage } from "@t3tools/shared/matterArtifactReader";
import type { HostedPageRefusal, HostedPageRequest } from "@t3tools/shared/matterShareHost";
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env.ts";
import { html } from "./http.ts";
import { sha256 } from "./identity.ts";
import { missingPage } from "./sitePages.ts";

type Owner = { readonly account: string; readonly environmentId: string };
export type Hold = "page" | "account";
type Meta = Owner &
  Omit<HostedPageRequest, "content" | "key"> & {
    readonly id: string;
    readonly keyHash: string;
    readonly digest: string;
    readonly updatedAt: string;
    /** Turned off by the service owner, for this page alone or with its whole account. */
    readonly holds: readonly Hold[];
  };

// What a fresh render must always say, checked here as well so a change to the reader can't drop it.
const REQUIRED_POLICY = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "sandbox allow-scripts allow-downloads;",
];
const RETRY_MS = 60 * 60 * 1000;

const isOver = ({ expiresAt }: { readonly expiresAt: string | null }) =>
  expiresAt !== null && Date.parse(expiresAt) <= Date.now();

/** One shared page. It holds the source and renders it here, so nothing sent in is ever served as is. */
export class Page extends DurableObject<Env> {
  #rendered: ReturnType<typeof renderReaderPage> | null = null;

  #meta() {
    return this.ctx.storage.kv.get<Meta>("meta");
  }

  async publish(
    id: string,
    owner: Owner,
    { content, key, ...page }: HostedPageRequest,
  ): Promise<HostedPageRefusal | null> {
    const [keyHash, digest] = await Promise.all([
      sha256(key),
      sha256(JSON.stringify([page.kind, page.title, content])),
    ]);
    const saved = this.#meta();
    if (saved) {
      if (saved.account !== owner.account || saved.environmentId !== owner.environmentId)
        return "not_yours";
      if (isOver(saved)) return "ended";
      if (saved.holds.length) return "disabled";
      if (page.version < saved.version) return "stale";
      if (page.version === saved.version && digest !== saved.digest) return "stale";
    }
    this.#rendered = null;
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.put("source", content);
      this.ctx.storage.kv.put<Meta>("meta", {
        ...page,
        id,
        account: owner.account,
        environmentId: owner.environmentId,
        keyHash,
        digest,
        updatedAt: new Date().toISOString(),
        holds: [],
      });
    });
    if (page.expiresAt) await this.ctx.storage.setAlarm(Date.parse(page.expiresAt));
    else await this.ctx.storage.deleteAlarm();
    return null;
  }

  override async fetch(request: Request) {
    const meta = this.#meta();
    const name = new URL(request.url).searchParams.get("name");
    if (!meta || isOver(meta) || meta.holds.length || (name && name !== meta.name))
      return missingPage(this.env);
    if (!this.#rendered) {
      const content = this.ctx.storage.kv.get<string>("source");
      if (content === undefined) return missingPage(this.env);
      const page = renderReaderPage(
        { ...meta, content },
        { madeWithHref: "/", reportHref: `/report/${meta.id}` },
      );
      if (REQUIRED_POLICY.some((directive) => !page.csp.includes(directive)))
        throw new Error("The reader's policy is missing a directive.");
      this.#rendered = page;
    }
    return html(this.#rendered.html, this.#rendered.csp);
  }

  /** What the service owner sees. Never the content. */
  describe() {
    const meta = this.#meta();
    if (!meta) return null;
    const { keyHash: _keyHash, digest: _digest, ...shown } = meta;
    return { ...shown, over: isOver(meta) };
  }

  hold(hold: Hold, on: boolean) {
    const meta = this.#meta();
    if (!meta) return false;
    const others = meta.holds.filter((other) => other !== hold);
    this.ctx.storage.kv.put<Meta>("meta", { ...meta, holds: on ? [...others, hold] : others });
    if (on) this.#rendered = null;
    return true;
  }

  /** Ends the page for its own account. A page that is already gone counts as ended. */
  async endFor(account: string): Promise<HostedPageRefusal | null> {
    const meta = this.#meta();
    if (!meta) return null;
    if (meta.account !== account) return "not_yours";
    await this.#erase();
    return null;
  }

  async endWithKey(key: string): Promise<HostedPageRefusal | null> {
    const keyHash = await sha256(key);
    const meta = this.#meta();
    if (!meta) return null;
    if (meta.keyHash !== keyHash) return "not_yours";
    // Forgotten first: if the rest fails, the caller still holds the key and asks again.
    await this.env.ACCOUNTS.getByName(meta.account).forget(meta.id);
    await this.#erase();
    return null;
  }

  override async alarm() {
    const meta = this.#meta();
    if (!meta || !isOver(meta)) return;
    this.ctx.storage.kv.delete("source");
    this.#rendered = null;
    try {
      await this.env.ACCOUNTS.getByName(meta.account).forget(meta.id);
    } catch {
      await this.ctx.storage.setAlarm(Date.now() + RETRY_MS);
      return;
    }
    await this.#erase();
  }

  async #erase() {
    this.#rendered = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
