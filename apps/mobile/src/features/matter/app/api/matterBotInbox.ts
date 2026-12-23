import { useAtomValue } from "@effect/atom-react";
import {
  askingBotChats,
  BOT_INBOX_PATH,
  botInboxMarks,
  buildBotInboxItems,
  decodeBotInbox,
  type BotInboxItem,
} from "@t3tools/client-runtime/matter/bot-inbox";
import {
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type MatterBotInbox,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";
import { AppState } from "react-native";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { useEnvironmentsWithScope } from "../../../../state/session";
import { environmentThreadDetails, environmentThreadShells } from "../../../../state/threads";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { createSseReader } from "../phone/phoneCalls";
import {
  isMatterBotsRequestError,
  matterBotsAtom,
  matterBotsRequest,
  matterBotsStream,
  useMatterBots,
  type MachineBot,
} from "./matterBots";

/**
 * What the bots on each connected machine wait on the user for: the inbox the Mac's Needs you page
 * reads (`/api/mattr/native-bots/inbox`), kept live over its event stream.
 */

// The stream carries a ping every 20 s: this long with nothing at all and it is dead.
const SILENCE_MS = 60_000;

interface HostInbox {
  /** The last read failed, so its cards may be old; its snoozes still hold. */
  readonly stale: boolean;
  readonly inbox: MatterBotInbox | null;
}

/** An entry per connected machine, null inside until it answers (or for good on an older Matter). */
const hostsAtom = Atom.make<ReadonlyMap<EnvironmentId, HostInbox>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("matter:bot-inbox-hosts"),
);

function setHost(environmentId: EnvironmentId, host: HostInbox | null) {
  const next = new Map(appAtomRegistry.get(hostsAtom));
  if (host === null) next.delete(environmentId);
  else next.set(environmentId, host);
  appAtomRegistry.set(hostsAtom, next);
}

export interface BotInboxState {
  readonly items: ReadonlyArray<BotInboxItem<MachineBot>>;
  readonly needsBots: ReadonlySet<string>;
  readonly snoozedBots: ReadonlySet<string>;
}

export const matterBotInboxAtom = Atom.make((get): BotInboxState => {
  const hosts = get(hostsAtom);
  const { bots } = get(matterBotsAtom);
  const asking = askingBotChats(get(environmentThreadShells.threadShellsAtom));
  const nowMs = Date.now();
  const items = buildBotInboxItems({
    inboxes: new Map(
      [...hosts].flatMap(([id, { inbox, stale }]) => (inbox && !stale ? [[id, inbox]] : [])),
    ),
    snoozes: new Map([...hosts].map(([id, { inbox }]) => [id, inbox?.snoozes ?? []])),
    bots: bots.flatMap((entry) =>
      hosts.has(entry.environmentId)
        ? [
            {
              environmentId: entry.environmentId,
              botId: entry.bot.id,
              signInSite: entry.bot.signInSite ?? null,
              signInAt: entry.bot.signInAt ?? null,
              bot: entry,
            },
          ]
        : [],
    ),
    asking,
    details: asking.map(({ environmentId, id: threadId }) =>
      hosts.has(environmentId)
        ? get(environmentThreadDetails.pendingRequestsAtom({ environmentId, threadId }))
        : null,
    ),
    nowMs,
  });
  const wake = Math.min(
    ...items.flatMap(({ snoozedUntil }) => (snoozedUntil ? [Date.parse(snoozedUntil)] : [])),
  );
  if (Number.isFinite(wake)) {
    const timer = setTimeout(() => get.refreshSelf(), Math.min(wake - nowMs + 50, 2 ** 31 - 1));
    get.addFinalizer(() => clearTimeout(timer));
  }
  return { items, ...botInboxMarks(items) };
}).pipe(Atom.withLabel("matter:bot-inbox"));

export const useMatterBotInbox = () => useAtomValue(matterBotInboxAtom);

function followInbox(environmentId: EnvironmentId): () => void {
  const abort = new AbortController();
  const { signal } = abort;
  let wake = () => {};
  let ping: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    try {
      const inbox = decodeBotInbox(
        await matterBotsRequest(environmentId, { method: "GET", path: BOT_INBOX_PATH, signal }),
      );
      if (!signal.aborted) setHost(environmentId, { stale: false, inbox });
    } catch {
      if (signal.aborted) return;
      const inbox = appAtomRegistry.get(hostsAtom).get(environmentId)?.inbox ?? null;
      setHost(environmentId, { stale: true, inbox });
    }
  };
  const follow = async () => {
    const response = await matterBotsStream(environmentId, `${BOT_INBOX_PATH}/events`, signal);
    const reader = response.body?.getReader();
    if (!reader) throw new Error("no_stream");
    // No replay: what changed before the stream opened is read once it is open.
    void read();
    const cancel = () => void reader.cancel().catch(() => {});
    signal.addEventListener("abort", cancel, { once: true });
    const decoder = new TextDecoder();
    const push = createSseReader(() => {
      // Pings come in bursts (a run's end, its card, its reply): read once they settle.
      clearTimeout(ping);
      ping = setTimeout(() => void read(), 150);
    });
    try {
      for (;;) {
        const silent = setTimeout(cancel, SILENCE_MS);
        const { done, value } = await reader.read().finally(() => clearTimeout(silent));
        if (done) return;
        push(decoder.decode(value, { stream: true }));
      }
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };
  void (async () => {
    for (let failures = 0; !signal.aborted;) {
      try {
        await follow();
        failures = 0;
      } catch (error) {
        // An older Matter has no inbox: its bots' chats still say what they wait on.
        if (isMatterBotsRequestError(error) && error.status === 404) return;
        failures += 1;
      }
      if (signal.aborted) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.min(30_000, 1_000 * 2 ** failures));
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  })();
  // iOS drops the stream while the app is suspended.
  const active = AppState.addEventListener("change", (state) => {
    if (state !== "active") return;
    wake();
    void read();
  });
  setHost(environmentId, { stale: true, inbox: null });
  return () => {
    abort.abort();
    wake();
    clearTimeout(ping);
    active.remove();
    setHost(environmentId, null);
  };
}

/** Follows the inbox of every connected machine that hosts bots; the shell mounts it once. */
export function useLoadMatterBotInbox() {
  const { machines } = useMatterBots();
  const readable = useEnvironmentsWithScope(machines, AuthOrchestrationReadScope);
  const connected = useWorkspaceEnvironments()
    .filter(
      ({ environmentId, connectionState }) =>
        connectionState === "connected" && readable.has(environmentId),
    )
    .map(({ environmentId }) => environmentId)
    .join(",");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds each machine's inbox stream open while it is connected
  useEffect(() => {
    const stops = connected
      .split(",")
      .flatMap((id) => (id ? [followInbox(id as EnvironmentId)] : []));
    return () => stops.forEach((stop) => stop());
  }, [connected]);
}
