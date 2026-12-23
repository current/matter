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
type Saved = Report & { readonly id: number; readonly created_at: string };

const SHOWN_PER_PAGE = 5;

/**
 * Reports about shared pages, for the service owner to read. A page keeps its place in the list
 * whatever is sent about others: when there is no room, the page with the most reports gives one up.
 */
export class Desk extends DurableObject<Env> {
  #sql = this.ctx.storage.sql;
  // Counted in memory: anyone can send a report, and counting rows for each would use up the day's reads.
  #pages = new Map<string, { readonly account: string; count: number }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.#sql.exec(`CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,
      page TEXT NOT NULL,account TEXT NOT NULL,title TEXT NOT NULL,reason TEXT NOT NULL,
      details TEXT NOT NULL,contact TEXT NOT NULL,created_at TEXT NOT NULL)`);
    for (const { page, account, count } of this.#sql.exec<{
      page: string;
      account: string;
      count: number;
    }>("SELECT page,account,COUNT(*) count FROM reports GROUP BY page"))
      this.#pages.set(page, { account, count });
  }

  /**
   * Drops the newest report of the page with the most. It must have two more than `count`, or two
   * pages could take turns pushing each other out, each time for a few of the day's row writes.
   */
  #makeRoom(count: number, account?: string) {
    const [most] = [...this.#pages]
      .filter(([, page]) => account === undefined || page.account === account)
      .toSorted(([, a], [, b]) => b.count - a.count);
    if (!most || most[1].count < count + 2) return false;
    this.#sql.exec(
      "DELETE FROM reports WHERE id=(SELECT MAX(id) FROM reports WHERE page=?)",
      most[0],
    );
    most[1].count--;
    return true;
  }

  /** False when there is no room, so the form can point to the abuse address instead. */
  report({ page, account, title, reason, details, contact }: Report) {
    const known = this.#pages.get(page);
    // A page with this many is plain to see in the list.
    if (known && known.count >= LIMITS.reportsPerPage) return true;
    const total = (only?: string) =>
      [...this.#pages.values()].reduce(
        (sum, other) => sum + (only === undefined || other.account === only ? other.count : 0),
        0,
      );
    const count = known?.count ?? 0;
    // Without room, a page that is in the list already has been reported all the same.
    if (total(account) >= LIMITS.reportsPerAccount && !this.#makeRoom(count, account))
      return known !== undefined;
    if (total() >= LIMITS.reports && !this.#makeRoom(count)) return known !== undefined;
    this.#sql.exec(
      "INSERT INTO reports(page,account,title,reason,details,contact,created_at) VALUES(?,?,?,?,?,?,?)",
      page,
      account,
      title,
      reason,
      details,
      contact,
      new Date().toISOString(),
    );
    if (known) known.count++;
    else this.#pages.set(page, { account, count: 1 });
    return true;
  }

  /** Every reported page once, the last one reported first. */
  list() {
    const pages = new Map<string, Saved[]>();
    for (const row of this.#sql.exec("SELECT * FROM reports ORDER BY id DESC")) {
      const report = row as unknown as Saved;
      const reports = pages.get(report.page);
      if (reports) reports.push(report);
      else pages.set(report.page, [report]);
    }
    return Array.from(pages, ([page, reports]) => {
      const { account, title, created_at: latest } = reports[0]!;
      const reasons: Record<string, number> = {};
      for (const { reason } of reports) reasons[reason] = (reasons[reason] ?? 0) + 1;
      return {
        page,
        account,
        title,
        count: reports.length,
        reasons,
        latest,
        reports: reports
          .slice(0, SHOWN_PER_PAGE)
          .map(({ reason, details, contact, created_at: at }) => ({
            reason,
            details,
            contact,
            at,
          })),
      };
    });
  }

  clear(page: string) {
    if (!this.#pages.delete(page)) return 0;
    return this.#sql.exec("DELETE FROM reports WHERE page=? RETURNING id", page).toArray().length;
  }
}
