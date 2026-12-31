import type { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotConnection } from "@t3tools/contracts/matterBotConnections";
import * as Effect from "effect/Effect";
import { leftOutWhole } from "./botConnectionPolicy.ts";

/** The rules a session opens with for one connection; equal keys mean nothing changed for it. */
export const rulesKey = (connection: MatterBotConnection | null | undefined) =>
  connection === null || connection === undefined
    ? null
    : JSON.stringify(connection.tools.map((tool) => `${tool.name}\n${tool.mode}`).toSorted());

/**
 * What a session gets from one connection: a per-tool driver its rules, any other driver the
 * whole server or, with a tool Off, none of it. Equal keys mean the same access.
 */
export const accessKey = (connection: MatterBotConnection | null | undefined, perTool: boolean) =>
  connection === null || connection === undefined
    ? null
    : perTool
      ? rulesKey(connection)
      : leftOutWhole(connection)
        ? null
        : "whole";

interface Stamp {
  readonly botId: string;
  /** The session's driver takes a rule per tool; otherwise only whole servers reach it. */
  readonly perTool: boolean;
  /** Every server enabled for this thread, including those awaiting a grant (null). */
  readonly access: Map<string, string | null>;
  readonly pending: Set<string>;
}

/**
 * What each session opened with: one whose access differs from what its bot's saved rules give
 * now still has the older rules, until whoever opens it next or the sweep closes it. A rule set
 * back while it works leaves nothing to wait for, and a whole-server session differs only by
 * which servers it gets. In memory.
 */
export function makeBotSessionStamps() {
  const read = new Map<ThreadId, Stamp>();
  const sessions = new Map<ProviderSessionId, Map<string, Stamp>>();
  const isOlder = (stamp: Stamp) => stamp.pending.size > 0;
  return {
    /** The connections just read for a thread, which its next session opens with. */
    reading: (
      botId: string,
      threadId: ThreadId,
      connections: ReadonlyArray<MatterBotConnection>,
      availableServers: ReadonlyArray<string>,
      perTool = true,
    ) => {
      const access = new Map<string, string | null>(availableServers.map((name) => [name, null]));
      for (const connection of connections) {
        if (access.has(connection.server))
          access.set(connection.server, accessKey(connection, perTool));
      }
      read.set(threadId, { botId, perTool, access, pending: new Set() });
    },
    /**
     * The session runs the rules last read for the thread. `fresh` is a new provider process;
     * otherwise a thread joined a live one, which never makes that session look newer.
     */
    opened: (threadId: ThreadId, id: ProviderSessionId, fresh: boolean) => {
      const stamp = read.get(threadId);
      read.delete(threadId);
      if (fresh) sessions.delete(id);
      if (stamp === undefined) return;
      // A shared app-server can host several bots alongside ordinary threads.
      const byBot = sessions.get(id) ?? new Map<string, Stamp>();
      const current = byBot.get(stamp.botId);
      if (current === undefined) {
        byBot.set(stamp.botId, stamp);
        sessions.set(id, byBot);
      } else {
        // A joining thread can use additional servers, but cannot refresh an older rule.
        for (const [server, access] of stamp.access) {
          if (current.pending.has(server)) continue;
          if (stamp.pending.has(server)) current.pending.add(server);
          else if (current.access.has(server)) continue;
          current.access.set(server, access);
        }
      }
    },
    /** One connection as a change left it; null once it is removed. */
    changed: (botId: string, server: string, connection: MatterBotConnection | null) => {
      // A change can land between a thread reading its rules and the provider opening.
      for (const stamp of [
        ...read.values(),
        ...Array.from(sessions.values()).flatMap((group) => [...group.values()]),
      ]) {
        if (stamp.botId !== botId || !stamp.access.has(server)) continue;
        if (stamp.access.get(server) === accessKey(connection, stamp.perTool))
          stamp.pending.delete(server);
        else stamp.pending.add(server);
      }
    },
    isOlder: (id: ProviderSessionId) => {
      return Array.from(sessions.get(id)?.values() ?? []).some(isOlder);
    },
    /** Sessions whose access the bot's rules have since changed; every bot's when none is named. */
    older: (botId?: string) =>
      [...sessions]
        .flatMap(([id, group]) => Array.from(group.values(), (stamp) => [id, stamp] as const))
        .filter(([, stamp]) => (botId === undefined || stamp.botId === botId) && isOlder(stamp))
        .map(([id, stamp]) => ({ id, botId: stamp.botId, servers: [...stamp.pending] })),
    forget: (id: ProviderSessionId) => {
      sessions.delete(id);
    },
  };
}
export type BotSessionStamps = ReturnType<typeof makeBotSessionStamps>;

export interface BotSessionControl {
  readonly isLive: (id: ProviderSessionId) => Effect.Effect<boolean>;
  /** Closes the session unless a turn or another thread still needs it; true when it closed. */
  readonly closeIfIdle: (botId: string, id: ProviderSessionId) => Effect.Effect<boolean>;
}

/**
 * After a bot's rules change, its idle sessions are closed so the next message opens one with
 * the new rules; a session that is working keeps the older rules until its turn ends.
 */
export function makeOlderRulesSessions(stamps: BotSessionStamps, control: BotSessionControl) {
  const settle = Effect.fn("MatterBotConnections.settleSessions")(function* (botId?: string) {
    let still = false;
    for (const session of stamps.older(botId)) {
      if (
        !(yield* control.isLive(session.id)) ||
        (yield* control.closeIfIdle(session.botId, session.id))
      )
        stamps.forget(session.id);
      else still = true;
    }
    return still;
  });
  return {
    /** A connection's rules changed. True when a session is still working on older rules. */
    changed: (botId: string, server: string, connection: MatterBotConnection | null) =>
      Effect.suspend(() => {
        stamps.changed(botId, server, connection);
        return settle(botId);
      }),
    /** Whether a session whose access the rules have since changed is still open. Changes nothing. */
    pending: (botId: string) =>
      Effect.forEach(stamps.older(botId), (session) => control.isLive(session.id)).pipe(
        Effect.map((live) => live.some(Boolean)),
      ),
    /** The servers a session that is still open gets differently from the saved rules. */
    pendingServers: (botId: string) =>
      Effect.forEach(stamps.older(botId), (session) =>
        control.isLive(session.id).pipe(Effect.map((live) => (live ? session.servers : []))),
      ).pipe(Effect.map((servers) => [...new Set(servers.flat())].toSorted())),
    /** Closes the older sessions that have gone idle since. */
    // Runs every 5 s; with no session on older rules it has nothing to look at, so no span either.
    sweep: Effect.suspend(() =>
      stamps.older().length === 0 ? Effect.void : settle().pipe(Effect.asVoid),
    ),
  };
}
