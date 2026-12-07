import type { MatterBotConnection, ProviderSessionId, ThreadId } from "@t3tools/contracts";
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
  /** What the session opened with, per connected server. */
  readonly access: ReadonlyMap<string, string | null>;
}

/**
 * What each session opened with: one whose access differs from what its bot's saved rules give
 * now still has the older rules, until whoever opens it next or the sweep closes it. A rule set
 * back while it works leaves nothing to wait for, and a whole-server session differs only by
 * which servers it gets. In memory.
 */
export function makeBotSessionStamps() {
  // Per bot, each connection as its last change left it (null: removed). A connection not
  // changed since the server started is the one every session read.
  const latest = new Map<string, Map<string, MatterBotConnection | null>>();
  const read = new Map<ThreadId, Stamp>();
  const sessions = new Map<ProviderSessionId, Stamp>();
  /** The servers the saved rules now give differently from what the session opened with. */
  const unseen = (stamp: Stamp) =>
    [...(latest.get(stamp.botId) ?? [])]
      .filter(
        ([server, connection]) =>
          accessKey(connection, stamp.perTool) !== (stamp.access.get(server) ?? null),
      )
      .map(([server]) => server);
  const isOlder = (stamp: Stamp) => unseen(stamp).length > 0;
  return {
    /** The connections just read for a thread, which its next session opens with. */
    reading: (
      botId: string,
      threadId: ThreadId,
      connections: ReadonlyArray<MatterBotConnection>,
      perTool = true,
    ) => {
      // What was just read is what a session opening now gets: a server switched off in
      // Settings since its last change gives nothing, so a session without it is not older.
      for (const server of latest.get(botId)?.keys() ?? [])
        latest
          .get(botId)
          ?.set(server, connections.find((connection) => connection.server === server) ?? null);
      read.set(threadId, {
        botId,
        perTool,
        access: new Map(
          connections.map((connection) => [connection.server, accessKey(connection, perTool)]),
        ),
      });
    },
    /**
     * The session runs the rules last read for the thread. `fresh` is a new provider process;
     * otherwise a thread joined a live one, which never makes that session look newer.
     */
    opened: (threadId: ThreadId, id: ProviderSessionId, fresh: boolean) => {
      const stamp = read.get(threadId);
      read.delete(threadId);
      const current = fresh ? undefined : sessions.get(id);
      if (stamp === undefined) {
        if (fresh) sessions.delete(id);
      } else if (current?.botId !== stamp.botId || (!isOlder(current) && isOlder(stamp))) {
        sessions.set(id, stamp);
      }
    },
    /** One connection as a change left it; null once it is removed. */
    changed: (botId: string, server: string, connection: MatterBotConnection | null) => {
      latest.set(
        botId,
        (latest.get(botId) ?? new Map<string, MatterBotConnection | null>()).set(
          server,
          connection,
        ),
      );
    },
    isOlder: (id: ProviderSessionId) => {
      const stamp = sessions.get(id);
      return stamp !== undefined && isOlder(stamp);
    },
    /** Sessions whose access the bot's rules have since changed; every bot's when none is named. */
    older: (botId?: string) =>
      [...sessions]
        .filter(([, stamp]) => (botId === undefined || stamp.botId === botId) && isOlder(stamp))
        .map(([id, stamp]) => ({ id, botId: stamp.botId, servers: unseen(stamp) })),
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
    sweep: Effect.suspend(() => settle()).pipe(Effect.asVoid),
  };
}
