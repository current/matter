import { DurableObject } from "cloudflare:workers";
import { type Env, LIMITS } from "./env.ts";

export interface Report {
  readonly page: string;
  readonly account: string;
  readonly title: string;
  readonly reason: string;
  readonly details: string;
  readonly contact: string;
}

/** Reports about shared pages, for the service owner to read. */
export class Desk extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT,
      page TEXT NOT NULL,account TEXT NOT NULL,title TEXT NOT NULL,reason TEXT NOT NULL,
      details TEXT NOT NULL,contact TEXT NOT NULL,created_at TEXT NOT NULL)`);
  }

  /** False when there is no room, so the form can point to the abuse address instead. */
  report({ page, account, title, reason, details, contact }: Report) {
    const { sql } = this.ctx.storage;
    const { mine, all } = sql
      .exec<{ mine: number; all: number }>(
        `SELECT COUNT(*) "all",COALESCE(SUM(page=?),0) mine FROM reports`,
        page,
      )
      .one();
    // A page with this many reports is already at the top of the list.
    if (mine >= LIMITS.reportsPerPage) return true;
    if (all >= LIMITS.reports) return false;
    sql.exec(
      "INSERT INTO reports(page,account,title,reason,details,contact,created_at) VALUES(?,?,?,?,?,?,?)",
      page,
      account,
      title,
      reason,
      details,
      contact,
      new Date().toISOString(),
    );
    return true;
  }

  list() {
    return this.ctx.storage.sql.exec("SELECT * FROM reports ORDER BY id DESC LIMIT 200").toArray();
  }

  clear(page: string) {
    return this.ctx.storage.sql
      .exec("DELETE FROM reports WHERE page=? RETURNING id", page)
      .toArray().length;
  }
}
