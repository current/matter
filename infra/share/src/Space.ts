import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env.ts";

/**
 * How much of the plan's storage each account has been given. New pages stop before it is all used,
 * because ending one has to write too. An account asks in steps, so few publishes write here.
 */
export class Space extends DurableObject<Env> {
  #sql = this.ctx.storage.sql;
  #total: number;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#sql.exec(
      "CREATE TABLE IF NOT EXISTS held(account TEXT PRIMARY KEY,bytes INTEGER NOT NULL)",
    );
    this.#total = this.#sql
      .exec<{ total: number }>("SELECT COALESCE(SUM(bytes),0) total FROM held")
      .one().total;
  }

  #held(account: string) {
    const [row] = this.#sql.exec<{ bytes: number }>(
      "SELECT bytes FROM held WHERE account=?",
      account,
    );
    return row?.bytes ?? 0;
  }

  #set(account: string, bytes: number) {
    this.#total += bytes - this.#held(account);
    if (bytes) this.#sql.exec("INSERT OR REPLACE INTO held VALUES(?,?)", account, bytes);
    else this.#sql.exec("DELETE FROM held WHERE account=?", account);
  }

  /** Makes `bytes` what the account has. False, and nothing changes, when there is no room for more. */
  hold(account: string, bytes: number) {
    const more = bytes - this.#held(account);
    if (more > 0 && this.#total + more > Number(this.env.SPACE_BYTES)) return false;
    if (more) this.#set(account, bytes);
    return true;
  }

  /** The account is gone. What its addresses keep for good is counted under nobody's name. */
  leave(account: string, bytes: number) {
    this.ctx.storage.transactionSync(() => {
      this.#set(account, 0);
      if (bytes) this.#set("", this.#held("") + bytes);
    });
  }

  /** For the service owner, with the accounts that have the most. */
  describe() {
    const accounts = this.#sql
      .exec<{ account: string; bytes: number }>(
        "SELECT account,bytes FROM held WHERE account<>'' ORDER BY bytes DESC,account LIMIT 20",
      )
      .toArray();
    return { used: this.#total, of: Number(this.env.SPACE_BYTES), accounts };
  }
}
