import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import { transferComputer } from "@t3tools/client-runtime/matter/bot-transfer";
import { executeMatterEnvironmentRequest } from "@t3tools/client-runtime/matter-voice-http";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  MatterBotEmailMessageSummary,
  MatterBotEmailStatus,
} from "@t3tools/contracts/matterBotEmail";
import {
  MatterBotTemplateApplied,
  MatterBotTemplateExport,
  type MatterBotTemplateApply,
} from "@t3tools/contracts/matterBotTemplates";
import type { BotListResponse } from "@t3tools/contracts/matterBots";
import {
  matterBotMainThreadId,
  MatterBotFleetHealthResponse,
  MatterBotHostStatus,
  MatterBotMemoryFile,
  MatterBotTopics,
  MatterBotWithActivity,
  type MatterBot,
  type MatterBotActivity,
  type MatterBotTopicModels,
  type MatterBotCreateRequest,
  type MatterBotRecallHit,
  type MatterBotRestoreRequest,
  type MatterBotMemoryWriteRequest,
  type MatterBotUpdateRequest,
} from "@t3tools/contracts/matterNativeBots";
import { isMatterBotFamilyThread } from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { AppState } from "react-native";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { fetch as expoFetch } from "expo/fetch";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import { environmentCatalog } from "../../../../connection/catalog";
import { connectionAtomRuntime } from "../../../../connection/runtime";
import { uuidv4 } from "../../../../lib/uuid";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { useQuietThreadShell } from "../../../../state/entities";
import { environmentThreadShells } from "../../../../state/threads";
import { environmentSession, readEnvironmentScope } from "../../../../state/session";
import { createSseReader } from "../phone/phoneCalls";
import {
  botConversationTarget,
  botTopicCreator,
  checkedBotTopics,
  isBotTopic,
} from "../bots/botTopics";
import {
  checkedTopicModels,
  checkedTopicModelResults,
  topicModelIdentity,
  topicModelRequest,
} from "./matterBotTopicModels";
import { closableFetch, closeResponse, readEventStream } from "./closableFetch";
import { loadRosterCache, saveRosterCache } from "./matterBotsCache";
import { newBotRequests, type NewBotRequest } from "./matterNewBotModel";

export const MATTER_BOTS_ADDON_ID = "matter-bots";
const BOTS_PATH = "/api/mattr/native-bots";
const TIMEOUT_MS = 15_000;

/** A route answered with an error status; `code` is the server's `error` field. */
export class MatterBotsRequestError extends Schema.TaggedError<MatterBotsRequestError>()(
  "MatterBotsRequestError",
  { status: Schema.Number, code: Schema.NullOr(Schema.String) },
) {}
class MatterBotsUnreachable extends Schema.TaggedError<MatterBotsUnreachable>()(
  "MatterBotsUnreachable",
  { message: Schema.String },
) {}

export const isMatterBotsRequestError = Schema.is(MatterBotsRequestError);
export const isMatterBotsUnreachable = Schema.is(MatterBotsUnreachable);

/** A memory save the file changed under: the server holds a newer version. */
export function isMemoryConflict(error: unknown): boolean {
  return isMatterBotsRequestError(error) && error.status === 409;
}

function preparedFor(environmentId: EnvironmentId): PreparedConnection {
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  if (prepared === null) throw new MatterBotsUnreachable({ message: "not-connected" });
  return prepared;
}

interface BotRequest {
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly path: string;
  readonly body?: unknown;
  /** For a route that may wait on more than the machine (15 s when absent). */
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Recheck the initiating session after preparing or renewing authorization. */
  readonly allowed?: () => boolean;
}

function authorizedRequest(environmentId: EnvironmentId, input: BotRequest, accept: string) {
  const prepared = preparedFor(environmentId);
  const body = input.body === undefined ? undefined : JSON.stringify(input.body);
  return AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
    Effect.flatMap((context) =>
      executeMatterEnvironmentRequest<Response, MatterBotsUnreachable>({
        prepared,
        method: input.method,
        path: input.path,
        timeoutMs: input.timeoutMs ?? TIMEOUT_MS,
        isUnauthorizedResponse: (response) => {
          if (response.status !== 401) return false;
          // The proof renewal path discards this response before the normal body reader runs.
          closeResponse(response);
          return true;
        },
        send: ({ url, headers }) =>
          Effect.tryPromise({
            try: (signal) => {
              if (input.allowed && !input.allowed()) throw new Error("Conversation changed");
              return closableFetch(url, {
                method: input.method,
                redirect: "error",
                ...(prepared.httpAuthorization === null ? { credentials: "include" as const } : {}),
                headers: {
                  ...(headers.authorization ? { authorization: headers.authorization } : {}),
                  ...(headers.dpop ? { dpop: headers.dpop } : {}),
                  ...(body === undefined ? {} : { "content-type": "application/json" }),
                  accept,
                },
                signal,
                ...(body === undefined ? {} : { body }),
              });
            },
            catch: (cause) => new MatterBotsUnreachable({ message: String(cause) }),
          }),
      }).pipe(
        Effect.provideService(FetchHttpClient.Fetch, (url, options) =>
          expoFetch(url, { ...options, redirect: "error" }),
        ),
        Effect.provide(context),
      ),
    ),
  );
}

/** Keep the transfer, including the body, within one deadline and the caller's cancellation. */
export async function matterBotsDownload(
  environmentId: EnvironmentId,
  input: {
    readonly path: string;
    readonly accept: string;
    readonly postJson?: Readonly<Record<string, unknown>>;
    readonly signal: AbortSignal;
    readonly timeoutMs: number;
    readonly read: (response: Response, signal: AbortSignal) => Promise<Uint8Array>;
  },
) {
  const method = input.postJson === undefined ? "GET" : "POST";
  return Effect.runPromise(
    authorizedRequest(environmentId, { ...input, method, body: input.postJson }, input.accept).pipe(
      Effect.filterOrFail(
        (response) => method === "GET" || response.ok,
        (response) => {
          closeResponse(response);
          return new MatterBotsRequestError({ status: response.status, code: null });
        },
      ),
      Effect.flatMap((response) =>
        Effect.tryPromise({
          try: (signal) => input.read(response, signal),
          catch: (cause) => new MatterBotsUnreachable({ message: String(cause) }),
        }).pipe(Effect.ensuring(Effect.sync(() => closeResponse(response)))),
      ),
      Effect.timeoutOrElse({
        duration: input.timeoutMs,
        orElse: () => Effect.fail(new MatterBotsUnreachable({ message: "body_stalled" })),
      }),
    ),
    { signal: input.signal },
  );
}

/**
 * One call to a machine's `/api/mattr/native-bots` routes through the shared authorized request
 * path (Bearer, cookie, DPoP). An error status rejects with {@link MatterBotsRequestError}.
 */
async function send<T>(environmentId: EnvironmentId, input: BotRequest): Promise<T> {
  const result = await sendWithStatus(environmentId, input);
  if (!result.ok) {
    const code =
      typeof result.body === "object" && result.body !== null && "error" in result.body
        ? String((result.body as { error: unknown }).error)
        : null;
    throw new MatterBotsRequestError({ status: result.status, code });
  }
  return result.body as T;
}

/** A call whose error answers carry what the caller needs (a 409's current copy). */
export async function matterBotsRequestWithStatus(
  environmentId: EnvironmentId,
  input: BotRequest,
): Promise<{ readonly status: number; readonly ok: boolean; readonly body: unknown }> {
  return sendWithStatus(environmentId, input);
}

/**
 * Follows an event stream until it ends, goes silent or `signal` aborts. `opened` runs once the
 * machine has answered; it throws when the stream can't open or breaks.
 */
export async function matterBotsStream(
  environmentId: EnvironmentId,
  path: string,
  signal: AbortSignal,
  handlers: { readonly opened: () => void; readonly data: (data: string) => void },
): Promise<void> {
  const response = await Effect.runPromise(
    authorizedRequest(environmentId, { method: "GET", path, signal }, "text/event-stream"),
    { signal },
  );
  if (!response.ok) {
    closeResponse(response);
    throw new MatterBotsRequestError({ status: response.status, code: null });
  }
  handlers.opened();
  await readEventStream(response, signal, createSseReader(handlers.data));
}

async function sendWithStatus(environmentId: EnvironmentId, input: BotRequest) {
  const result = await Effect.runPromise(
    authorizedRequest(environmentId, input, "application/json").pipe(
      Effect.flatMap((response) =>
        Effect.tryPromise({
          try: async () => ({
            status: response.status,
            ok: response.ok,
            body: (await response.json().catch(() => null)) as unknown,
          }),
          catch: (cause) => new MatterBotsUnreachable({ message: String(cause) }),
        }).pipe(
          // A body that stalls after its headers is given up on like a machine that never answered.
          Effect.timeoutOrElse({
            duration: input.timeoutMs ?? TIMEOUT_MS,
            orElse: () => Effect.fail(new MatterBotsUnreachable({ message: "body_stalled" })),
          }),
          Effect.ensuring(Effect.sync(() => closeResponse(response))),
        ),
      ),
    ),
    input.signal ? { signal: input.signal } : undefined,
  );
  return result;
}

const botPath = (id: string) => `${BOTS_PATH}/${encodeURIComponent(id)}`;

/** A bot and the machine that hosts it. */
export interface MachineBot {
  readonly environmentId: EnvironmentId;
  readonly machineLabel: string;
  readonly bot: MatterBotWithActivity;
  /** Its conversation's newest line, as its host last read it. */
  readonly lastLine?: string;
}

interface BotsState {
  readonly machines: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly bots: ReadonlyArray<MachineBot>;
  /** Listed from the last launch: these machines have not answered in this one. */
  readonly awaiting: ReadonlySet<EnvironmentId>;
  /** Machines with the add-on on have answered at least once. */
  readonly loaded: boolean;
  readonly failed: ReadonlyArray<string>;
  /** The same machines by id: two machines may share a name. */
  readonly failedIds: ReadonlyArray<EnvironmentId>;
}

let state: BotsState = {
  machines: [],
  bots: [],
  awaiting: new Set(),
  loaded: false,
  failed: [],
  failedIds: [],
};
const listeners = new Set<() => void>();
function setState(next: BotsState) {
  const changed = next.machines !== state.machines || next.bots !== state.bots;
  state = next;
  if (changed) saveRosterCache({ machines: next.machines, bots: next.bots });
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The roster for the atoms that read it beside the chats. */
export const matterBotsAtom = Atom.make((get): BotsState => {
  get.addFinalizer(subscribe(() => get.setSelf(state)));
  return state;
}).pipe(Atom.withLabel("matter:bots"));

/** Each bot's newest line, which only the Bots provider's roster carries. */
async function readLastLines(environmentId: EnvironmentId): Promise<ReadonlyMap<string, string>> {
  const { bots } = await send<BotListResponse>(environmentId, {
    method: "GET",
    path: "/api/mattr/bots/bots?providerId=matter",
  });
  return new Map(
    bots.flatMap(({ remoteBotId, metadata: { lastMessagePreview: line } }) =>
      typeof line === "string" && line !== "" ? [[remoteBotId, line] as const] : [],
    ),
  );
}

/** Reads every bot-hosting machine's roster again; a machine that fails keeps its last list. */
async function refresh(): Promise<void> {
  const { machines, bots: previous } = state;
  const results = await Promise.allSettled(
    machines.map(async ({ environmentId }) => {
      if (state.awaiting.has(environmentId)) return null;
      const [{ bots }, lines] = await Promise.all([
        send<{ bots: ReadonlyArray<MatterBotWithActivity> }>(environmentId, {
          method: "GET",
          path: BOTS_PATH,
        }),
        readLastLines(environmentId).catch(() => null),
      ]);
      return { bots, lines };
    }),
  );
  if (state.machines !== machines || state.bots !== previous) return;
  const bots = machines.flatMap((machine, index) => {
    const result = results[index]!;
    if (result.status === "rejected" || result.value === null) {
      return state.bots.filter((entry) => entry.environmentId === machine.environmentId);
    }
    const { bots, lines } = result.value;
    return bots
      .filter((bot) => bot.archivedAt === null)
      .map((bot): MachineBot => {
        const { environmentId, label: machineLabel } = machine;
        const lastLine = lines
          ? lines.get(bot.id)
          : previous.find(
              (entry) => entry.environmentId === environmentId && entry.bot.id === bot.id,
            )?.lastLine;
        return { environmentId, machineLabel, bot, ...(lastLine ? { lastLine } : {}) };
      });
  });
  setState({
    ...state,
    bots,
    loaded: true,
    failed: machines.flatMap((machine, index) =>
      results[index]!.status === "rejected" ? [machine.label] : [],
    ),
    failedIds: machines.flatMap((machine, index) =>
      results[index]!.status === "rejected" ? [machine.environmentId] : [],
    ),
  });
}

function replaceBot(environmentId: EnvironmentId, bot: MatterBot) {
  const existing = state.bots.find(
    (entry) => entry.environmentId === environmentId && entry.bot.id === bot.id,
  )?.bot;
  if (!state.machines.some((machine) => machine.environmentId === environmentId)) return;
  const next: MatterBotWithActivity = {
    ...bot,
    ...(existing?.primary ? { primary: true } : {}),
    ...(existing?.topicsSupported === true ? { topicsSupported: true } : {}),
    ...(existing?.topicModelsSupported === true ? { topicModelsSupported: true } : {}),
    activity: !bot.enabled ? "offline" : existing?.enabled ? existing.activity : "idle",
    ...(bot.enabled && bot.grants.browser && existing?.signInSite
      ? {
          signInSite: existing.signInSite,
          ...(existing.signInAt ? { signInAt: existing.signInAt } : {}),
        }
      : {}),
  };
  const machineLabel =
    state.machines.find((machine) => machine.environmentId === environmentId)?.label ?? "";
  setState({
    ...state,
    bots: (existing
      ? state.bots.map((entry) =>
          entry.environmentId === environmentId && entry.bot.id === bot.id
            ? { ...entry, bot: next }
            : entry,
        )
      : [...state.bots, { environmentId, machineLabel, bot: next }]
    ).filter((entry) => entry.bot.archivedAt === null),
  });
}

const createTopic = botTopicCreator(uuidv4);
const decodeTopics = Schema.decodeUnknownSync(MatterBotTopics);
const decodeChat = Schema.decodeUnknownSync(ScopedThreadRef);
const decodeBot = Schema.decodeUnknownSync(MatterBotWithActivity);
const decodeCachedBot = Schema.decodeUnknownOption(MatterBotWithActivity);

// Read this bot only. A local edit or another roster refresh wins over an older response.
async function refreshBot(environmentId: EnvironmentId, id: string) {
  const current = state.bots.find(
    (entry) => entry.environmentId === environmentId && entry.bot.id === id,
  );
  if (!current) return;
  const result = await send<{ bot: unknown }>(environmentId, { method: "GET", path: botPath(id) });
  const bot = decodeBot(result.bot);
  if (
    !state.bots.includes(current) ||
    bot.id !== id ||
    bot.mainThreadId !== current.bot.mainThreadId
  )
    return;
  setState({
    ...state,
    bots: state.bots
      .map((entry) => (entry === current ? { ...entry, bot } : entry))
      .filter((entry) => entry.bot.archivedAt === null),
  });
}

export function currentModelOwner(
  entry: MachineBot,
  sessionId: string,
  prepared: PreparedConnection,
) {
  const { environmentId, bot } = entry;
  const current = state.bots.find(
    (item) => item.environmentId === environmentId && item.bot.id === bot.id,
  );
  return (
    !!current &&
    current.machineLabel === entry.machineLabel &&
    bot.enabled &&
    bot.archivedAt === null &&
    topicModelIdentity(current) === topicModelIdentity(entry) &&
    isBotReadCurrent(
      { environmentId, botId: bot.id },
      { sessionId, origin: prepared.httpBaseUrl },
    ) &&
    Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
    ) === prepared &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
  );
}

export function currentNewBotHost(prepared: PreparedConnection, label: string) {
  const id = prepared.environmentId;
  return (
    !state.failedIds.includes(id) &&
    state.machines.some(
      (host) => host.environmentId === id && transferComputer(host, state.machines).label === label,
    ) &&
    Option.getOrNull(appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(id))) ===
      prepared
  );
}

/**
 * The last launch's roster, until each machine answers: a bot's chat opens as that bot's, and its
 * row is in the sidebar, from the first frame. A sign-in that waited then says nothing about now.
 */
void loadRosterCache().then((cached) => {
  if (cached === null || state.machines.length > 0) return;
  const bots = cached.bots.flatMap((entry): MachineBot[] => {
    const bot = Option.getOrNull(decodeCachedBot(entry.bot));
    if (bot === null) return [];
    const { signInSite: _site, signInAt: _at, ...rest } = bot;
    return [{ ...entry, bot: rest }];
  });
  setState({
    ...state,
    machines: cached.machines,
    bots,
    awaiting: new Set(cached.machines.map((machine) => machine.environmentId)),
  });
});

const newBot = newBotRequests(BOTS_PATH, send);

export const matterBotsActions = {
  refresh,
  refreshBot,
  hostStatus: (environmentId: EnvironmentId) =>
    send<unknown>(environmentId, { method: "GET", path: BOTS_PATH + "/host/status" }).then(
      Schema.decodeUnknownSync(MatterBotHostStatus),
    ),
  /** A machine's retired bots, which a room's transcript may still name. */
  retired: (environmentId: EnvironmentId) =>
    send<{ bots: ReadonlyArray<MatterBot> }>(environmentId, {
      method: "GET",
      path: `${BOTS_PATH}?archived=1`,
    }).then((reply) => reply.bots.filter((bot) => bot.archivedAt !== null)),
  reviewNewBotModel: newBot.review,
  setNewBotModel: newBot.set,
  create: async (
    environmentId: EnvironmentId,
    input: MatterBotCreateRequest,
    request: NewBotRequest,
    expectedRevision: number | null,
  ) => {
    const previous = state.bots;
    const bot = await newBot.create(environmentId, input, request, expectedRevision);
    if (
      !request.allowed("receipt") ||
      previous.some((entry) => entry.environmentId === environmentId && entry.bot.id === bot.id)
    )
      throw new Error("Unexpected new bot identity");
    replaceBot(environmentId, bot);
    // The creation response lacks the host’s capabilities.
    void refreshBot(environmentId, bot.id).catch(() => undefined);
    return bot;
  },
  prepareChat: (environmentId: EnvironmentId, id: string) =>
    send<unknown>(environmentId, { method: "POST", path: botPath(id) + "/chat" }).then(decodeChat),
  assignments: (
    environmentId: EnvironmentId,
    id: string,
    threadId: ScopedThreadRef["threadId"],
    signal: AbortSignal,
  ) =>
    send<unknown>(environmentId, {
      method: "GET",
      path: botPath(id) + "/assignments?threadId=" + encodeURIComponent(threadId),
      signal,
    }),
  topics: async (entry: MachineBot) => {
    const result = await send<unknown>(entry.environmentId, {
      method: "GET",
      path: botPath(entry.bot.id) + "/topics",
    });
    return checkedBotTopics(entry, decodeTopics(result));
  },
  topicModels: async (
    entry: MachineBot,
    projectId: ProjectId,
    signal: AbortSignal,
    allowed: () => boolean,
  ) => {
    if (signal.aborted || !allowed()) throw new Error("Model review expired");
    const value = await send<unknown>(entry.environmentId, {
      method: "GET",
      path: botPath(entry.bot.id) + "/topic-models",
      signal,
      allowed,
    });
    if (signal.aborted || !allowed()) throw new Error("Model review expired");
    return checkedTopicModels(entry, projectId, value);
  },
  applyTopicModels: async (
    review: MatterBotTopicModels,
    ids: readonly ThreadId[],
    signal: AbortSignal,
    allowed: () => boolean,
  ) => {
    if (signal.aborted || !allowed()) throw new Error("Model review expired");
    const body = topicModelRequest(review, ids, uuidv4());
    let sent = false;
    const value = await send<unknown>(body.environmentId, {
      method: "POST",
      path: botPath(body.botId) + "/topic-models",
      body,
      signal,
      allowed: () => {
        if (sent || signal.aborted || !allowed()) return false;
        sent = true;
        return true;
      },
    });
    return checkedTopicModelResults(body, value);
  },
  createTopic: (entry: MachineBot, title: string) =>
    createTopic(entry, title, (body) =>
      send<unknown>(entry.environmentId, {
        method: "POST",
        path: botPath(entry.bot.id) + "/topics",
        body,
      }).then(decodeChat),
    ),
  update: async (environmentId: EnvironmentId, id: string, patch: MatterBotUpdateRequest) => {
    const { bot } = await send<{ bot: MatterBot }>(environmentId, {
      method: "PATCH",
      path: botPath(id),
      body: patch,
    });
    replaceBot(environmentId, bot);
    void refreshBot(environmentId, bot.id).catch(() => undefined);
    return bot;
  },
  health: (env: EnvironmentId) =>
    send<unknown>(env, { method: "GET", path: BOTS_PATH + "/health" }).then(
      Schema.decodeUnknownSync(MatterBotFleetHealthResponse),
    ),
  restore: (id: string, input: MatterBotRestoreRequest) =>
    send<{ ok: true }>(input.environmentId, {
      method: "POST",
      path: botPath(id) + "/restore",
      body: input,
    }),
  recall: (env: EnvironmentId, id: string, query: string) =>
    send<{ hits: MatterBotRecallHit[] }>(env, {
      method: "GET",
      path: botPath(id) + "/recall?q=" + encodeURIComponent(query),
    }).then((r) => r.hits),
  forget: (env: EnvironmentId, id: string, { source, part, version, scope }: MatterBotRecallHit) =>
    send(env, {
      method: "POST",
      path: botPath(id) + "/recall/forget",
      body: {
        source,
        part,
        version,
        ...(scope === "personal" || scope === "shared" ? { scope } : {}),
      },
    }),
  memoryList: (environmentId: EnvironmentId, id: string) =>
    send<{ files: ReadonlyArray<MatterBotMemoryFile> }>(environmentId, {
      method: "GET",
      path: `${botPath(id)}/memory`,
    }).then((reply) => reply.files),
  memoryRead: (environmentId: EnvironmentId, id: string, path: string) =>
    send<{ file: MatterBotMemoryFile; content: string }>(environmentId, {
      method: "GET",
      path: `${botPath(id)}/memory?path=${encodeURIComponent(path)}`,
    }),
  memoryWrite: (environmentId: EnvironmentId, id: string, input: MatterBotMemoryWriteRequest) =>
    send<{ file: MatterBotMemoryFile }>(environmentId, {
      method: "PUT",
      path: `${botPath(id)}/memory`,
      body: input,
    }).then((reply) => reply.file),
  sharedMemoryList: (environmentId: EnvironmentId) =>
    send<unknown>(environmentId, {
      method: "GET",
      path: `${BOTS_PATH}/shared-memory`,
    })
      .then(Schema.decodeUnknownSync(Schema.Struct({ files: Schema.Array(MatterBotMemoryFile) })))
      .then((reply) => reply.files),
  sharedMemoryRead: (environmentId: EnvironmentId, path: string) =>
    send<{ file: MatterBotMemoryFile; content: string }>(environmentId, {
      method: "GET",
      path: `${BOTS_PATH}/shared-memory?path=${encodeURIComponent(path)}`,
    }),
  sharedMemoryWrite: (environmentId: EnvironmentId, input: MatterBotMemoryWriteRequest) =>
    send<{ file: MatterBotMemoryFile }>(environmentId, {
      method: "PUT",
      path: `${BOTS_PATH}/shared-memory`,
      body: input,
    }).then((reply) => reply.file),
  sharedMemoryDelete: (
    environmentId: EnvironmentId,
    path: string,
    expected?: { expectedRevision?: number; expectedSha256?: string },
  ) => {
    const params = new URLSearchParams({ path });
    if (expected?.expectedRevision !== undefined)
      params.set("expectedRevision", String(expected.expectedRevision));
    if (expected?.expectedSha256 !== undefined)
      params.set("expectedSha256", expected.expectedSha256);
    return send<{ ok: true }>(environmentId, {
      method: "DELETE",
      path: `${BOTS_PATH}/shared-memory?${params.toString()}`,
    });
  },
  /** What the bot's template carries; the app adds starters before sharing the file. */
  template: (environmentId: EnvironmentId, id: string) =>
    send<unknown>(environmentId, { method: "GET", path: `${botPath(id)}/template` }).then(
      Schema.decodeUnknownSync(MatterBotTemplateExport),
    ),
  /** Saves a template's playbooks and paused routines on a bot just created from it. */
  applyTemplate: (environmentId: EnvironmentId, id: string, input: MatterBotTemplateApply) =>
    send<unknown>(environmentId, {
      method: "POST",
      path: `${botPath(id)}/template`,
      body: input,
      timeoutMs: 60_000,
    }).then(Schema.decodeUnknownSync(MatterBotTemplateApplied)),
  /** One primary bot per machine; null unsets it. Reads the roster again so lists reorder. */
  setPrimary: async (environmentId: EnvironmentId, botId: string | null) => {
    await send(environmentId, {
      method: "PUT",
      path: `${BOTS_PATH}/host/primary`,
      body: { botId },
    });
    await refresh().catch(() => undefined);
  },
  routines: (environmentId: EnvironmentId, id: string) =>
    send<{ tasks: ReadonlyArray<Omit<ScheduledTask, "webhook">> }>(environmentId, {
      method: "GET",
      path: `${botPath(id)}/routines`,
    }).then((reply) => reply.tasks),
  /** The bot's inbox and its latest mail, read-only (Bot Email add-on; 404 while it is off). */
  email: async (environmentId: EnvironmentId, id: string) => {
    const status = await send<MatterBotEmailStatus>(environmentId, {
      method: "GET",
      path: `${botPath(id)}/email`,
    });
    if (status.inbox === null) return { status, messages: [] };
    const { messages } = await send<{ messages: ReadonlyArray<MatterBotEmailMessageSummary> }>(
      environmentId,
      { method: "GET", path: `${botPath(id)}/email/messages?limit=50` },
    );
    return { status, messages };
  },
};

const ENDED = new Set(["completed", "failed", "interrupted", "cancelled"]);

/** The newest finished run of each bot chat, as one comparable key. */
function endedBotRuns(): string {
  return appAtomRegistry
    .get(environmentThreadShells.threadShellsAtom)
    .flatMap(({ id, lineage, latestRun }) =>
      isMatterBotFamilyThread({ id, lineage }) &&
      lineage.relationshipToParent !== "subagent" &&
      latestRun &&
      ENDED.has(latestRun.status)
        ? [latestRun.runId]
        : [],
    )
    .join();
}

/**
 * Keeps the bots store on the machines that host bots. The shell mounts it once, so the Bots
 * section, the drawer and a bot's chat header all read one roster.
 */
export function useLoadMatterBots(
  machines: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>,
  /** Every machine whose add-ons are known, those without bots included. */
  answered: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
) {
  // A machine removed from this device takes its bots with it.
  const savedKey = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) =>
    catalog.isReady
      ? [...catalog.entries].flatMap(([id, entry]) => (entry.enabled ? [id] : [])).join(",")
      : null,
  );
  const key = [
    machines.map((machine) => `${machine.environmentId}=${machine.label}`).join(","),
    answered.map((machine) => machine.environmentId).join(","),
    savedKey,
  ].join("|");
  const current = useEffectEvent(() => ({ machines, answered, savedKey }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each bot-hosting machine's roster over HTTP when that set changes
  useEffect(() => {
    const { machines: hosts, answered: known, savedKey: saved } = current();
    const list = hosts.map(({ environmentId, label }) => ({ environmentId, label }));
    const kept = state.machines.filter(
      ({ environmentId: id }) =>
        state.awaiting.has(id) &&
        !known.some((machine) => machine.environmentId === id) &&
        (saved === null || saved.split(",").includes(id)),
    );
    const shown = new Set([...list, ...kept].map((machine) => machine.environmentId));
    setState({
      machines: [...list, ...kept],
      bots: state.bots.filter((entry) => shown.has(entry.environmentId)),
      awaiting: new Set(kept.map((machine) => machine.environmentId)),
      loaded: list.length === 0 ? false : state.loaded,
      failed: [],
      failedIds: [],
    });
    if (list.length === 0) return;
    void refresh();
    const timer = setInterval(() => {
      if (
        AppState.currentState === "active" &&
        state.bots.some(({ bot }) => bot.enabled && bot.grants.browser)
      )
        void refresh();
    }, 15_000);
    // A run that ends in a bot's chat leaves a new last line, which only its host can say.
    let ended = endedBotRuns();
    let reading: ReturnType<typeof setTimeout> | undefined;
    const stop = appAtomRegistry.subscribe(environmentThreadShells.threadShellsAtom, () => {
      const next = endedBotRuns();
      if (next === ended) return;
      ended = next;
      clearTimeout(reading);
      reading = setTimeout(() => void refresh(), 300);
    });
    return () => {
      clearInterval(timer);
      clearTimeout(reading);
      stop();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- the machines by value: their list is a new array every render
  }, [key]);
}

export function waitingBotComputers() {
  return state.bots.filter(({ bot }) => bot.signInSite);
}

export function useHasMatterBots(): boolean {
  return useSyncExternalStore(subscribe, () => state.machines.length > 0);
}

export function useMatterBots(): BotsState {
  return useSyncExternalStore(subscribe, () => state);
}

/** Main only unless the caller also handles the bot’s other conversations. */
export function useBotForChat(
  chat: { readonly environmentId: string; readonly threadId: string } | null,
  shell?: EnvironmentThreadShell | null,
): MachineBot | null {
  const bots = useMatterBots().bots;
  const main = useQuietThreadShell(
    shell?.id.startsWith("matter-topic-")
      ? { environmentId: shell.environmentId, threadId: shell.lineage.rootThreadId }
      : null,
  );
  if (chat === null) return null;
  return (
    bots.find(
      (entry) =>
        entry.environmentId === chat.environmentId &&
        (entry.bot.mainThreadId === chat.threadId
          ? entry.bot.mainThreadId === matterBotMainThreadId(entry.bot.id)
          : shell?.id === chat.threadId &&
            main?.id === entry.bot.mainThreadId &&
            botConversationTarget(entry, shell.id, shell, main) !== undefined),
    ) ?? null
  );
}

export function useBotConversationTarget(
  entry: MachineBot | null,
  requested?: ScopedThreadRef["threadId"],
) {
  const mainId = entry?.bot.mainThreadId;
  const topic = entry && requested !== undefined && requested !== mainId;
  const shell = useQuietThreadShell(
    topic ? { environmentId: entry.environmentId, threadId: requested } : null,
  );
  const main = useQuietThreadShell(
    topic && mainId ? { environmentId: entry.environmentId, threadId: mainId } : null,
  );
  return entry ? botConversationTarget(entry, requested, shell, main) : undefined;
}

function hasCurrentBot(environmentId: EnvironmentId, botId: string) {
  return (
    !state.failedIds.includes(environmentId) &&
    state.bots.some((entry) => entry.environmentId === environmentId && entry.bot.id === botId)
  );
}

export function useCurrentBotAvailable(environmentId: EnvironmentId, botId: string | null) {
  return useSyncExternalStore(
    subscribe,
    () => botId !== null && hasCurrentBot(environmentId, botId),
  );
}

export function isBotReadCurrent(
  owner: { environmentId: EnvironmentId; botId: string },
  expected: { sessionId: string; origin: string },
) {
  return isMachineReadCurrent(owner, expected) && hasCurrentBot(owner.environmentId, owner.botId);
}

export function isMachineReadCurrent(
  { environmentId }: { environmentId: EnvironmentId },
  expected: { sessionId: string; origin: string },
) {
  const session = appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId));
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  return (
    session?.sessionId === expected.sessionId &&
    (!session.expiresAt || session.expiresAt.epochMilliseconds > Date.now()) &&
    prepared?.environmentId === environmentId &&
    prepared.httpBaseUrl === expected.origin &&
    readEnvironmentScope(environmentId, AuthOrchestrationReadScope)
  );
}

/** The bot named by its machine and id. */
export function useMachineBot(environmentId: string, botId: string): MachineBot | null {
  return (
    useMatterBots().bots.find(
      (entry) => entry.environmentId === environmentId && entry.bot.id === botId,
    ) ?? null
  );
}

const WORKING = new Set(["starting", "preparing", "running"]);
const WAITING = new Set(["waiting", "queued"]);

const botFamily = (entry: MachineBot, shells: ReadonlyArray<EnvironmentThreadShell>) =>
  shells.filter(
    (shell) =>
      shell.environmentId === entry.environmentId &&
      (shell.id === entry.bot.mainThreadId ||
        shell.lineage.rootThreadId === entry.bot.mainThreadId),
  );
/** The run at work, not the newest: a message queued behind it is the newest until its turn. */
const botShellStatus = (shell: EnvironmentThreadShell) =>
  shell.runtime?.status ?? shell.latestRun?.status ?? "idle";
const botShellWorks = (shell: EnvironmentThreadShell) =>
  WORKING.has(botShellStatus(shell)) && !shell.blockedOnThreadWait;

/**
 * Since when a working bot has sent nothing, for one quiet long enough to say so: every chat it
 * works in is quiet, and this is the last of them to fall silent.
 */
export function botQuietSince(
  entry: MachineBot,
  shells: ReadonlyArray<EnvironmentThreadShell>,
  quietSince: (shell: EnvironmentThreadShell) => string | null,
): string | null {
  if (entry.bot.mainThreadId === null) return null;
  let last: string | null = null;
  for (const shell of botFamily(entry, shells)) {
    if (!botShellWorks(shell)) continue;
    const since = quietSince(shell);
    if (since === null) return null;
    if (last === null || Date.parse(since) > Date.parse(last)) last = since;
  }
  return last;
}

/**
 * A bot's activity from the live shells of its main chat and the chats under it, by the server's
 * rules (`activityOf`); the roster's snapshot when its chat isn't loaded here.
 */
export function liveBotActivity(
  entry: MachineBot,
  shells: ReadonlyArray<EnvironmentThreadShell>,
  /** What its inbox says: an item that waits marks the bot, one the user snoozed quiets it. */
  inbox: { readonly needsBots: ReadonlySet<string>; readonly snoozedBots: ReadonlySet<string> },
): MatterBotActivity {
  const { bot } = entry;
  if (!bot.enabled) return "offline";
  const key = botPinKey(entry.environmentId, bot.id);
  if (inbox.needsBots.has(key)) return "needs-you";
  const quiet = inbox.snoozedBots.has(key);
  if (bot.signInSite && !quiet) return "needs-you";
  const main = bot.mainThreadId;
  if (main === null) return bot.activity;
  const family = botFamily(entry, shells);
  if (family.length === 0) return bot.activity;
  if (
    !quiet &&
    family.some(
      (shell) =>
        shell.hasPendingApprovals || shell.hasPendingUserInput || shell.hasActionableProposedPlan,
    )
  )
    return "needs-you";
  if (family.some(botShellWorks)) return "working";
  if (family.some((shell) => WAITING.has(botShellStatus(shell)) || shell.blockedOnThreadWait))
    return "waiting";
  if (
    family.some(
      (shell) =>
        shell.latestRun?.status === "failed" && (shell.id === main || isBotTopic(entry, shell)),
    )
  )
    return "failed";
  return "idle";
}

/** The same authorized request path, for the rooms routes beside the bots' (`matterBotRooms.ts`). */
export const matterBotsRequest = send;
export const botComputerOrigin = (environmentId: EnvironmentId) =>
  preparedFor(environmentId).httpBaseUrl;
