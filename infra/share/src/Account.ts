import { decodeHostedPage, type HostedPageUpload } from "@t3tools/shared/matterHostedPage";
import type { HostedPage, HostedPageRefusal } from "@t3tools/shared/matterShareHost";
import { DurableObject } from "cloudflare:workers";
import { type Env, LIMITS } from "./env.ts";
import { type Caller, checkProof, PROOF_MEMORY_MS, sha256 } from "./identity.ts";
import { servedPage } from "./servedPage.ts";

export const PAGES_PATH = "/v1/pages";
/** A request the Worker has read whole, from a caller whose token it verified. */
export interface AccountRequest {
  readonly method: string;
  /** Null for every page of the account. */
  readonly id: string | null;
  readonly proof: string | null;
  readonly body: Uint8Array<ArrayBuffer>;
}
type Answer =
  | { readonly refusal: HostedPageRefusal }
  | { readonly said: { id: string; version?: number } | { pages: HostedPage[] } };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type Listed = HostedPage & { readonly bytes: number };
/** One value, so a change to a page costs one or two of the day's row writes here. */
interface State {
  readonly pages: readonly Listed[];
  /** When each publish of the last day came in. */
  readonly published: readonly number[];
  /** Requests that changed something, until their signature is too old to work again. */
  readonly used: ReadonlyArray<readonly [proof: string, until: number]>;
  /** What `Space` keeps free for this account, in steps, so that few publishes have to ask. */
  readonly space: number;
  /** Pages that ended. Each address keeps its marker for good, and that takes space too. */
  readonly ended: number;
}
const EMPTY: State = { pages: [], published: [], used: [], space: 0, ended: 0 };

const SMALLEST_SPACE = 64 * 1024;
const spaceFor = (bytes: number) =>
  bytes && Math.max(SMALLEST_SPACE, 2 ** Math.ceil(Math.log2(bytes)));
const markerBytes = (ended: number) => ended * LIMITS.markerBytes;

/**
 * One Matter account: what it shares, its limits, and which signed requests it has already used.
 * Changes to its pages run one at a time, so requests sent together can't pass a limit together.
 * Only an accepted change is written: writes run out for the whole service, so nobody gets one by
 * asking, or by asking for something they can't have.
 */
export class Account extends DurableObject<Env> {
  #state = this.ctx.storage.kv.get<State>("state") ?? EMPTY;
  #used = new Map(this.#state.used);
  #minute = { from: 0, requests: 0 };
  #turn: Promise<unknown> = Promise.resolve();

  #save(state: State) {
    this.ctx.storage.kv.put("state", state);
    this.#state = state;
  }

  #inTurn<A>(work: () => Promise<A>) {
    const result = this.#turn.then(work, work);
    this.#turn = result.catch(() => undefined);
    return result;
  }

  #isAllowed() {
    const now = Date.now();
    if (now - this.#minute.from >= MINUTE) this.#minute = { from: now, requests: 0 };
    return ++this.#minute.requests <= LIMITS.requestsPerMinute;
  }

  /** The proof, spent, or null when the request isn't signed for this or was made before. */
  async #spendProof(caller: Caller, { id, ...request }: AccountRequest) {
    const path = id === null ? PAGES_PATH : `${PAGES_PATH}/${id}`;
    const proof = await checkProof(this.env, caller, { ...request, path });
    if (!proof || this.#used.has(proof) || this.ctx.storage.kv.get("closed")) return null;
    const now = Date.now();
    for (const [old, until] of this.#used) if (until < now) this.#used.delete(old);
    this.#used.set(proof, now + PROOF_MEMORY_MS);
    return proof;
  }

  /** What to remember about used requests once `proof` changed something. */
  #usedWith(proof: string): State["used"] {
    const now = Date.now();
    return [
      ...this.#state.used.filter(([, until]) => until >= now),
      [proof, now + PROOF_MEMORY_MS] as const,
    ];
  }

  #live() {
    const now = Date.now();
    return this.#state.pages.filter(
      ({ expiresAt }) => expiresAt === null || Date.parse(expiresAt) > now,
    );
  }

  /** Ours to answer at once: nothing here waits for whoever is asking. */
  async answer(caller: Caller, request: AccountRequest): Promise<Answer> {
    if (!this.#isAllowed()) return { refusal: "too_often" };
    const proof = await this.#spendProof(caller, request);
    if (!proof) return { refusal: "sign_in" };
    const { method, id, body } = request;
    if (id && method === "PUT") {
      const upload = decodeHostedPage(body);
      if (!upload || (upload.expiresAt && Date.parse(upload.expiresAt) <= Date.now()))
        return { refusal: "invalid" };
      const refusal = await this.#inTurn(() => this.#publish(id, caller, upload, proof));
      return refusal ? { refusal } : { said: { id, version: upload.page.version } };
    }
    if (id && method === "DELETE") {
      const refusal = await this.#inTurn(() => this.#end(id, caller.account, proof));
      return refusal ? { refusal } : { said: { id } };
    }
    if (!id && method === "GET") return { said: { pages: this.#list() } };
    if (!id && method === "DELETE") {
      await this.#inTurn(() => this.#endAll(caller.account, proof));
      return { said: { pages: [] } };
    }
    return { refusal: "invalid" };
  }

  /**
   * Asks for more of the service's space when `bytes` don't fit in what this account has, and gives
   * back what it no longer needs. False when the service has none left for a new page.
   */
  async #hold(account: string, bytes: number) {
    const { space } = this.#state;
    const needed = spaceFor(bytes);
    if (needed === space || (needed < space && needed > space / 4)) return true;
    const isGranted = await this.env.SPACE.getByName("space").hold(account, needed);
    if (isGranted) this.#save({ ...this.#state, space: needed });
    return isGranted;
  }

  /** After pages ended. What is left over is given back later when this fails. */
  async #release(account: string) {
    const live = this.#state.pages.reduce((sum, { bytes }) => sum + bytes, 0);
    await this.#hold(account, live + markerBytes(this.#state.ended)).catch(() => undefined);
  }

  async #publish(
    id: string,
    { account, environmentId }: Caller,
    upload: HostedPageUpload,
    proof: string,
  ): Promise<HostedPageRefusal | null> {
    if (this.ctx.storage.kv.get("disabled")) return "disabled";
    const { kind, title, version, followLatest, data } = upload.page;
    const { name, expiresAt } = upload;
    const { csp, body } = servedPage(id, upload);
    const page = {
      id,
      account,
      environmentId,
      kind,
      title,
      version,
      followLatest,
      name,
      expiresAt,
      csp,
      keyHash: await sha256(upload.key),
      digest: await sha256(JSON.stringify([kind, title, await sha256(data)])),
    };
    const stub = this.env.PAGES.getByName(id);
    const { digest } = page;
    const refusal = await stub.refusal({ account, environmentId, version, digest });
    if (refusal) return refusal;

    const pages = this.#live();
    const saved = pages.find((other) => other.id === id);
    const others = pages.filter((other) => other.id !== id);
    const bytes = body.byteLength;
    const taken = others.reduce((sum, other) => sum + other.bytes, 0);
    if (others.length >= LIMITS.pages || taken + bytes > LIMITS.bytes) return "full";
    const now = Date.now();
    const today = this.#state.published.filter((at) => at > now - DAY);
    if (
      today.length >= LIMITS.publishesPerDay ||
      today.filter((at) => at > now - HOUR).length >= LIMITS.publishesPerHour
    )
      return "too_often";

    const updatedAt = new Date(now).toISOString();
    const next = { id, name, title, environmentId, version, updatedAt, expiresAt, bytes };
    const most = Math.max(bytes, saved?.bytes ?? 0);
    if (!(await this.#hold(account, taken + most + markerBytes(this.#state.ended + 1))))
      return "full";
    // Counted before the page goes up. If this stops halfway, the page is still listed and can be ended.
    this.#save({
      ...this.#state,
      pages: [...others, { ...next, bytes: most }],
      published: [...today, now],
      used: this.#usedWith(proof),
    });
    // Another account can only have come first at an address both were told.
    const late = await stub.publish(page, body);
    if (late) this.#save({ ...this.#state, pages: others });
    else if (most !== bytes) this.#save({ ...this.#state, pages: [...others, next] });
    return late;
  }

  async #end(id: string, account: string, proof: string) {
    const refusal = await this.env.PAGES.getByName(id).endFor(account);
    if (!refusal && this.#state.pages.some((page) => page.id === id)) {
      this.#save({
        ...this.#state,
        pages: this.#state.pages.filter((page) => page.id !== id),
        used: this.#usedWith(proof),
        ended: this.#state.ended + 1,
      });
      await this.#release(account);
    }
    return refusal;
  }

  /** Ends what it can, and fails when anything is left. */
  async #endAll(account: string, proof?: string) {
    if (!this.#state.pages.length) return;
    const left = new Set<string>();
    for (const { id } of this.#state.pages)
      await this.env.PAGES.getByName(id)
        .endFor(account)
        .catch(() => left.add(id));
    this.#save({
      ...this.#state,
      pages: this.#state.pages.filter(({ id }) => left.has(id)),
      used: proof ? this.#usedWith(proof) : this.#state.used,
      ended: this.#state.ended + this.#state.pages.length - left.size,
    });
    await this.#release(account);
    if (left.size) throw new Error("Some pages could not be ended.");
  }

  #list(): HostedPage[] {
    return this.#live()
      .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(({ bytes: _bytes, ...page }) => page);
  }

  /** A page ended by itself or with its key. */
  forget(account: string, id: string) {
    return this.#inTurn(async () => {
      const pages = this.#state.pages.filter((page) => page.id !== id);
      if (pages.length === this.#state.pages.length) return;
      this.#save({ ...this.#state, pages, ended: this.#state.ended + 1 });
      await this.#release(account);
    });
  }

  describe() {
    return { disabled: this.ctx.storage.kv.get("disabled") === true, pages: this.#list() };
  }

  /** Turns every page off or on again, and refuses new ones while it is off. */
  async setDisabled(disabled: boolean) {
    this.ctx.storage.kv.put("disabled", disabled);
    await this.#inTurn(async () => {
      await Promise.all(
        this.#state.pages.map(({ id }) => this.env.PAGES.getByName(id).hold("account", disabled)),
      );
    });
  }

  /** The Matter account is gone: so is everything here, once no token it was given can still work. */
  async erase(account: string) {
    this.ctx.storage.kv.put("closed", true);
    await this.#inTurn(() => this.#endAll(account));
    await this.env.SPACE.getByName("space").leave(account, markerBytes(this.#state.ended));
    this.#save({ ...this.#state, space: 0, ended: 0 });
    await this.ctx.storage.setAlarm(Date.now() + HOUR);
  }

  override async alarm() {
    const { kv } = this.ctx.storage;
    if (!kv.get("closed")) return;
    // An account that was turned off stays off, or deleting it would be the way back.
    if (kv.get("disabled")) this.ctx.storage.transactionSync(() => kv.delete("state"));
    else await this.ctx.storage.deleteAll();
    kv.delete("closed");
    this.#state = EMPTY;
    this.#used.clear();
  }
}
