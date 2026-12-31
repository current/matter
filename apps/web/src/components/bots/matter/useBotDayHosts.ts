import { confirmedSession } from "@t3tools/client-runtime/state/session";
import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { islandBotHostMatches } from "../../../island/islandBots";
import { environmentAtomList, environmentIdsKey } from "../../../state/environmentAtomList";
import { environmentPresentations } from "../../../state/presentation";
import { environmentSession, sessionHasScope } from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import type { useMatterBotRoster } from "./matterBotHosts";

// Crew retains identities through a reconnect. Only a current session can open its brief.
export const botDayHost = Atom.family((environmentId: EnvironmentId) =>
  Atom.withEquality(
    Atom.make((get) => {
      const host = get(environmentPresentations.presentationAtom(environmentId));
      const result = get(environmentSession.sessionStateAtom(environmentId));
      const session = confirmedSession(result);
      const prepared = Option.getOrNull(
        get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      if (
        !host?.entry.enabled ||
        host.connection.phase !== "connected" ||
        host.connection.awaitingApproval ||
        get(environmentShell.statusAtom(environmentId)) !== "live" ||
        !session?.sessionId ||
        !sessionHasScope(result, AuthOrchestrationReadScope) ||
        !prepared ||
        !islandBotHostMatches(environmentId, prepared)
      )
        return null;
      return {
        environmentId,
        prepared,
        sessionId: session.sessionId,
        expiresAt: session.expiresAt?.epochMilliseconds ?? null,
        label: host.entry.target.label,
      };
    }),
    (a, b) =>
      a?.prepared === b?.prepared &&
      a?.sessionId === b?.sessionId &&
      a?.label === b?.label &&
      a?.expiresAt === b?.expiresAt,
  ),
);

export type BotDayHost = NonNullable<Atom.Type<ReturnType<typeof botDayHost>>>;
const dayHosts = environmentAtomList("matter-bot-day-hosts", botDayHost);

export function currentBotDayHost(registry: AtomRegistry.AtomRegistry, host: BotDayHost) {
  return (
    registry.get(botDayHost(host.environmentId)) === host &&
    (host.expiresAt === null || host.expiresAt > Date.now())
  );
}

export function useBotDayHosts(
  hosts: ReturnType<typeof useMatterBotRoster>["roomHosts"],
  nowMs: number,
) {
  const ids = hosts.filter((host) => host.bots.length > 0).map((host) => host.environmentId);
  return useAtomValue(dayHosts(environmentIdsKey(ids))).filter(
    (host): host is BotDayHost =>
      host !== null && (host.expiresAt === null || host.expiresAt > nowMs),
  );
}
