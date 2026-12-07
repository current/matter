import type { MatterBotConnection, ProviderSessionId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

/** The rules a session opens with for one connection; equal keys mean nothing changed for it. */
export const rulesKey = (connection: MatterBotConnection | null | undefined) =>
  connection === null || connection === undefined
    ? null
    : JSON.stringify(connection.tools.map((tool) => `${tool.name}\n${tool.mode}`).toSorted());

interface Stamp {
  readonly botId: string;
  readonly version: number;
  /** The session's driver takes a rule per tool; otherwise only whole servers reach it. */
  readonly perTool: boolean;
}

/**
 * Which version of its bot's rules each session opened with: one stamped before the bot's last
 * change still has the older rules, until whoever opens it next or the sweep closes it. A
 * whole-server session is older only than a change to which servers it gets. In memory.
 */
export function makeBotSessionStamps() {
  const versions = new Map<string, number>();
  // The version of each bot's last change to which servers a whole-server driver gets.
  const serverVersions = new Map<string, number>();
  // Per bot and server, the version of the last change to its rules and to that access.
  const serverChanges = new Map<string, Map<string, { rules: number; access: number }>>();
  const read = new Map<ThreadId, Stamp>();
  const sessions = new Map<ProviderSessionId, Stamp>();
  const isOlder = (stamp: Stamp) =>
    stamp.version < ((stamp.perTool ? versions : serverVersions).get(stamp.botId) ?? 0);
  /** The servers whose change the session has not seen. */
  const unseen = (stamp: Stamp) =>
    [...(serverChanges.get(stamp.botId) ?? [])]
      .filter(([, at]) => (stamp.perTool ? at.rules : at.access) > stamp.version)
      .map(([server]) => server);
  return {
    /** Called before a thread's rules are read, so a change made meanwhile counts as newer. */
    reading: (botId: string, threadId: ThreadId, perTool = true) => {
      read.set(threadId, { botId, version: versions.get(botId) ?? 0, perTool });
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
      } else if (current?.botId !== stamp.botId || current.version > stamp.version) {
        sessions.set(id, stamp);
      }
    },
    /** `servers`: the change alters which servers a whole-server driver gets. `server`: whose. */
    changed: (botId: string, servers = true, server?: string) => {
      const version = (versions.get(botId) ?? 0) + 1;
      versions.set(botId, version);
      if (servers) serverVersions.set(botId, version);
      if (server === undefined) return;
      const changes =
        serverChanges.get(botId) ?? new Map<string, { rules: number; access: number }>();
      const access = servers ? version : (changes.get(server)?.access ?? 0);
      serverChanges.set(botId, changes.set(server, { rules: version, access }));
    },
    isOlder: (id: ProviderSessionId) => {
      const stamp = sessions.get(id);
      return stamp !== undefined && isOlder(stamp);
    },
    /** Sessions stamped before their bot's last change; every bot's when none is named. */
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
    /** The bot's rules changed. True when a session is still working on the older rules. */
    changed: (botId: string, servers = true, server?: string) =>
      Effect.suspend(() => {
        stamps.changed(botId, servers, server);
        return settle(botId);
      }),
    /** Whether a session from before the bot's last change is still open. Changes nothing. */
    pending: (botId: string) =>
      Effect.forEach(stamps.older(botId), (session) => control.isLive(session.id)).pipe(
        Effect.map((live) => live.some(Boolean)),
      ),
    /** The servers whose last change a session that is still open has not seen. */
    pendingServers: (botId: string) =>
      Effect.forEach(stamps.older(botId), (session) =>
        control.isLive(session.id).pipe(Effect.map((live) => (live ? session.servers : []))),
      ).pipe(Effect.map((servers) => [...new Set(servers.flat())].toSorted())),
    /** Closes the older sessions that have gone idle since. */
    sweep: Effect.suspend(() => settle()).pipe(Effect.asVoid),
  };
}
