import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { AddonListResponse } from "@t3tools/contracts/matterAddons";
import { BotListResponse, type BotIdentity } from "@t3tools/contracts/matterBots";
import { linkOptions } from "@tanstack/react-router";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { useContext } from "react";

import { MatterApiError, matterApiConfigFor, matterApiRequest } from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { environmentCatalog } from "../../../connection/catalog";
import { useLiveRefresh } from "../../../hooks/useLiveRefresh";
import {
  useConnectedEnvironmentIds,
  usePrimaryEnvironment,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import { environmentPresentations, environmentSummaries } from "../../../state/presentation";
import { primaryEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import {
  environmentSession,
  sessionHasScope,
  useEnvironmentScopeDenied,
  useEnvironmentsWithScope,
} from "../../../state/session";
import type { BotsState } from "../botsStore";
import { useMatterBotsRevision } from "./matterBotsApi";
import { setMatterNewBotOpen } from "./matterNewBotStore";
import { useDefaultBotHost } from "./useDefaultBotHost";

interface HostRoster {
  readonly status: "checking" | "enabled" | "disabled" | "disconnected" | "unavailable";
  readonly bots: readonly BotIdentity[];
  readonly emailOn?: true;
}

const remoteAccess = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const host = get(environmentPresentations.presentationAtom(id));
    if (
      !host?.entry.enabled ||
      host.connection.phase === "unsupported" ||
      host.connection.phase === "error" ||
      host.connection.awaitingApproval ||
      get(primaryEnvironmentIdAtom) === id
    ) {
      return "unavailable";
    }
    if (host.connection.phase !== "connected") return "disconnected";
    const session = get(environmentSession.sessionStateAtom(id));
    if (sessionDeniesScope(session, AuthOrchestrationReadScope)) return "unavailable";
    if (!sessionHasScope(session, AuthOrchestrationReadScope)) return "checking";
    const prepared = Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
    if (!prepared) return "checking";
    if (prepared.environmentId !== id || !prepared.httpBaseUrl.trim()) return "unavailable";
    return prepared;
  }),
);

const isApiError = Schema.is(MatterApiError);
const decodeRoster = Schema.decodeUnknownSync(BotListResponse);

// Each host owns its request and last answer. Replacing the connection or revision invalidates
// both reads, including a response whose body had already arrived when the request was aborted.
export function createRemoteBotRoster(accessAtom: ReturnType<typeof remoteAccess>) {
  return Atom.make((get): HostRoster => {
    const access = get(accessAtom);
    const previous = Option.getOrNull(get.self<HostRoster>());
    const cached = previous?.bots ?? [];
    if (typeof access === "string") {
      return { status: access, bots: access === "unavailable" ? [] : cached };
    }
    const controller = new AbortController();
    get.addFinalizer(() => controller.abort());
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    const read = async () => {
      const { addons } = await matterApiRequest<AddonListResponse>(
        matterApiConfigFor(access),
        "/api/mattr/addons",
        { signal },
      );
      if (signal.aborted) return;
      if (!addons.some((entry) => entry.manifest.id === "matter-bots" && entry.state.enabled)) {
        get.setSelf({ status: "disabled", bots: [] });
        return;
      }
      const email = addons.some(
        (entry) => entry.manifest.id === "matter-email" && entry.state.enabled,
      )
        ? { emailOn: true as const }
        : {};
      get.setSelf({ status: "enabled", bots: cached, ...email });
      // Only the native provider's public identities, never other providers, prompts or drafts.
      const result = await matterApiRequest<unknown>(
        matterApiConfigFor(access),
        "/api/mattr/bots/bots?providerId=matter",
        { signal },
      );
      if (signal.aborted) return;
      const bots = decodeRoster(result).bots.filter(
        (bot) => bot.providerId === "matter" && bot.accountScopeId === access.environmentId,
      );
      get.setSelf({ status: "enabled", bots, ...email });
    };
    void read().catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (isApiError(error) && (error.status === 401 || error.status === 403)) {
        get.setSelf({ status: "unavailable", bots: [] });
      } else if (
        isApiError(error) &&
        (error.status === 404 || error.code === "provider_disabled")
      ) {
        get.setSelf({ status: "disabled", bots: [] });
      } else if (Option.getOrNull(get.self<HostRoster>())?.status === "checking") {
        get.setSelf({ status: "unavailable", bots: cached });
      }
    });
    return previous?.status === "enabled" || previous?.status === "disabled"
      ? previous
      : { status: "checking", bots: cached };
  }).pipe(Atom.withEquality(Equal.equals));
}

const remoteRoster = Atom.family((id: EnvironmentId) => createRemoteBotRoster(remoteAccess(id)));

const remoteHosts = Atom.family((revision: number) =>
  Atom.make((get) => {
    const primary = get(primaryEnvironmentIdAtom);
    const hosts = get(environmentSummaries.environmentsAtom).filter((host) => host.isEnabled);
    return hosts
      .filter((host) => host.environmentId !== primary)
      .map((host) => {
        const { environmentId, environmentLabel } = host;
        const roster = get(revisionedQuery(remoteRoster(environmentId), String(revision)));
        const sameName = hosts.some(
          (other) => other !== host && other.environmentLabel === environmentLabel,
        );
        const label = sameName
          ? `${environmentLabel} · ${environmentId.slice(0, 8)}`
          : environmentLabel;
        return { environmentId, label, ...roster };
      });
  }),
);

function useMatterBotHosts() {
  const primaryId = usePrimaryEnvironmentId();
  const primaryEnabled = useIsAddonEnabled("matter-bots") && primaryId !== null;
  const connected = useConnectedEnvironmentIds();
  const remotes = useAtomValue(remoteHosts(useMatterBotsRevision()));
  const ids = [
    ...(primaryEnabled && connected.includes(primaryId) ? [primaryId] : []),
    ...remotes.filter((host) => host.status === "enabled").map((host) => host.environmentId),
  ];
  return { primaryId, primaryEnabled, ids, remotes };
}

/** Connected computers with the add-on on, primary first. */
export function useMatterBotHostIds() {
  return useMatterBotHosts().ids;
}

/** Whether any computer can show bots, telling one that is asleep from the add-on being off. */
export function useMatterBotHostsState(): {
  readonly status: "checking" | "enabled" | "disconnected" | "disabled" | "unavailable";
  readonly environmentId: EnvironmentId | null;
  readonly label: string | null;
} {
  const { primaryEnabled, ids, remotes } = useMatterBotHosts();
  const primary = usePrimaryEnvironment();
  const ready = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) => catalog.isReady);
  const unknown = { environmentId: null, label: null } as const;
  if (ids.length > 0) return { status: "enabled", ...unknown };
  if (!ready || remotes.some((host) => host.status === "checking"))
    return { status: "checking", ...unknown };
  if (primary !== null && primary.connection.phase !== "connected" && primaryEnabled)
    return { status: "disconnected", environmentId: primary.environmentId, label: primary.label };
  const away =
    remotes.find((host) => host.status === "disconnected") ??
    remotes.find((host) => host.status === "unavailable");
  if (away) {
    return {
      status: away.status === "disconnected" ? "disconnected" : "unavailable",
      environmentId: away.environmentId,
      label: away.label,
    };
  }
  if (primary === null) return { status: "disconnected", ...unknown };
  return { status: "disabled", ...unknown };
}

/** A missing host means the primary computer. A malformed host must never match it. */
export function matterBotHostSearch({ environmentId }: Record<string, unknown>): {
  environmentId?: EnvironmentId | undefined;
  invalidHost?: true;
} {
  if (environmentId === undefined) return {};
  return typeof environmentId === "string" && environmentId.trim() !== ""
    ? { environmentId: environmentId as EnvironmentId }
    : { invalidHost: true };
}

export function useMatterBotHost(environmentId: EnvironmentId | null | undefined) {
  const { primaryId, primaryEnabled, remotes } = useMatterBotHosts();
  const ready = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) => catalog.isReady);
  if (!ready) return { environmentId, label: null, status: "checking" as const };
  if (environmentId === undefined || (environmentId !== null && environmentId === primaryId)) {
    return {
      environmentId: primaryId,
      label: null,
      status: primaryEnabled ? "enabled" : "disabled",
    } as const;
  }
  return (
    remotes.find((host) => host.environmentId === environmentId) ?? {
      environmentId,
      label: null,
      status: "unavailable" as const,
    }
  );
}

export interface NativeCrewBot extends BotIdentity {
  readonly environmentId: EnvironmentId;
  readonly hostLabel: string | null;
  readonly disconnected: boolean;
  /** Bot Email is on where the bot lives, which is not always this app's own computer. */
  readonly emailOn: boolean;
}

function useHostRefresh(ids: readonly EnvironmentId[], key: string, intervalMs: number | null) {
  const registry = useContext(RegistryContext);
  useLiveRefresh(
    () => {
      for (const id of ids) registry.refresh(remoteRoster(id));
    },
    { enabled: ids.length > 0, key, intervalMs },
  );
}

export function useMatterBotRoster(state: BotsState) {
  const { primaryId, primaryEnabled, ids, remotes } = useMatterBotHosts();
  const primaryEmailOn = useIsAddonEnabled("matter-email");
  const hosts = useAtomValue(environmentSummaries.environmentsAtom);
  const primaryLabel = remotes.some((host) => host.status === "enabled" || host.bots.length > 0)
    ? (hosts.find((host) => host.environmentId === primaryId)?.environmentLabel ?? null)
    : null;
  useHostRefresh(
    remotes
      .filter((host) => host.status === "enabled" || host.status === "unavailable")
      .map((host) => host.environmentId),
    "matter-remote-bots",
    30_000,
  );
  // A host can enable its add-on elsewhere. Recheck the registry on return, without polling it.
  useHostRefresh(
    remotes.filter((host) => host.status === "disabled").map((host) => host.environmentId),
    "matter-remote-addons",
    null,
  );
  const denied = useEnvironmentScopeDenied(primaryId, AuthOrchestrationReadScope);
  const connected = primaryId !== null && ids.includes(primaryId);
  const writable = useEnvironmentsWithScope(
    ids.map((environmentId) => ({ environmentId })),
    AuthOrchestrationOperateScope,
  );
  const primaryBots =
    primaryEnabled &&
    !denied &&
    primaryId &&
    state.providers.some(
      (provider) => provider.providerId === "matter" && provider.status.kind === "connected",
    )
      ? (state.botsByProvider["matter"] ?? [])
          .filter((bot) => bot.providerId === "matter" && bot.accountScopeId === primaryId)
          .map((bot) => crewIdentity(bot, primaryId, primaryLabel, !connected, primaryEmailOn))
      : [];
  const bots = [
    ...primaryBots,
    ...remotes.flatMap((host) =>
      host.bots.map((bot) =>
        crewIdentity(
          bot,
          host.environmentId,
          host.label,
          host.status !== "enabled",
          host.emailOn === true,
        ),
      ),
    ),
  ];
  const first = useDefaultBotHost(
    ids.filter((id) => writable.has(id) && (id !== primaryId || !denied)),
  );
  const openNewBot = first ? () => setMatterNewBotOpen(true, first) : null;
  const roomHosts = ids
    .filter((id) => id !== primaryId || !denied)
    .map((id) => ({
      environmentId: id,
      primary: id === primaryId,
      label:
        id === primaryId
          ? primaryLabel
          : (remotes.find((host) => host.environmentId === id)?.label ?? null),
      writable: writable.has(id),
      bots: bots.filter((bot) => bot.environmentId === id && !bot.disconnected),
    }));
  return {
    bots,
    roomHosts,
    openNewBot,
    writable,
  };
}

function crewIdentity(
  bot: BotIdentity,
  environmentId: EnvironmentId,
  hostLabel: string | null,
  disconnected: boolean,
  emailOn: boolean,
): NativeCrewBot {
  return {
    ...bot,
    ...(disconnected
      ? {
          status: "offline" as const,
          unreadCount: 0,
          metadata: {
            avatar: bot.metadata["avatar"],
            handle: bot.metadata["handle"],
            activity: "offline",
          },
        }
      : {}),
    environmentId,
    hostLabel,
    disconnected,
    emailOn,
  };
}

export function matterBotLink(
  bot: Pick<NativeCrewBot, "environmentId" | "remoteBotId">,
  tab?: "computer" | "overview" | "memory" | "routines" | "email" | "calls" | "settings",
) {
  return linkOptions({
    to: "/bots/matter/$botId",
    params: { botId: bot.remoteBotId },
    search: { environmentId: bot.environmentId, ...(tab ? { tab } : {}) },
  });
}
