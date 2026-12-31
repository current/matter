import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  MatterBotTemplateApplied,
  MatterBotTemplateExport,
  type MatterBotTemplateApply,
} from "@t3tools/contracts/matterBotTemplates";
import {
  MatterBotVoiceRefusal,
  MatterBotAssignments,
  MatterBotTopics,
  MatterBotTopicModels,
  MatterBotTopicModelsResult,
  MatterBotMemoryFile,
  MatterBotFleetHealthResponse,
  MatterBotHostStatus,
  MatterNewBotModel,
  MatterCreatedWithDefault,
  type MatterBotApplyTopicModels,
  type MatterBotTopicCreateRequest,
  type MatterBotVoiceWait,
  type MatterBotCreateRequest,
  type MatterBotMemoryOwnerScope,
  type MatterBotMemoryWriteRequest,
  type MatterBotRecallHit,
  type MatterBotScratchpadCreateRequest,
  type MatterBotScratchpadItem,
  type MatterBotRestoreRequest,
  type MatterNewBotModelReview,
  type MatterSetNewBotModel,
  type MatterCreateWithDefault,
  type MatterBotMessageResult,
  type MatterBotUpdateRequest,
  type MatterBotWithActivity,
  type MatterBot,
} from "@t3tools/contracts/matterNativeBots";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { matterErrorText } from "../../../addons/matterErrorText";
import { randomUUID } from "../../../lib/utils";

const BASE = "/api/mattr/native-bots";
const path = (id: string, suffix = "") => `${BASE}/${encodeURIComponent(id)}${suffix}`;

export const matterBotsApi = {
  /** What the bot's template carries; the client adds starters before saving the file. */
  template: (config: MatterApiConfig, id: string, signal?: AbortSignal) =>
    matterApiRequest<unknown>(config, path(id, "/template"), signal ? { signal } : {}).then(
      Schema.decodeUnknownSync(MatterBotTemplateExport),
    ),
  applyTemplate: (config: MatterApiConfig, id: string, input: MatterBotTemplateApply) =>
    matterApiRequest<unknown>(config, path(id, "/template"), {
      method: "POST",
      body: input,
      signal: AbortSignal.timeout(60_000),
      answerWithinMs: 60_000,
    }).then(Schema.decodeUnknownSync(MatterBotTemplateApplied)),
  /** One primary bot per computer; null unsets it. */
  setPrimary: (config: MatterApiConfig, botId: string | null) =>
    matterApiRequest<{ primaryBotId: string | null }>(config, BASE + "/host/primary", {
      method: "PUT",
      body: { botId },
    }).then((result) => result.primaryBotId),
  hostStatus: (config: MatterApiConfig, signal: AbortSignal) =>
    matterApiRequest<unknown>(config, BASE + "/host/status", { signal }).then(
      Schema.decodeUnknownSync(MatterBotHostStatus),
    ),
  reviewNewBotModel: (
    config: MatterApiConfig,
    input: MatterNewBotModelReview,
    signal: AbortSignal,
  ) =>
    matterApiRequest<unknown>(config, BASE + "/host/model-default/review", {
      method: "POST",
      body: input,
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    }).then(Schema.decodeUnknownSync(MatterNewBotModel, { onExcessProperty: "error" })),
  setNewBotModel: (config: MatterApiConfig, input: MatterSetNewBotModel) =>
    matterApiRequest<unknown>(config, BASE + "/host/model-default", {
      method: "PUT",
      body: input,
      signal: AbortSignal.timeout(30_000),
    }).then(Schema.decodeUnknownSync(MatterNewBotModel, { onExcessProperty: "error" })),
  createWithDefault: (config: MatterApiConfig, input: MatterCreateWithDefault) =>
    matterApiRequest<unknown>(config, BASE + "/host/model-default/create", {
      method: "POST",
      body: input,
      signal: AbortSignal.timeout(60_000),
    }).then(Schema.decodeUnknownSync(MatterCreatedWithDefault, { onExcessProperty: "error" })),
  list: (config: MatterApiConfig, signal?: AbortSignal) =>
    matterApiRequest<{ bots: MatterBotWithActivity[] }>(
      config,
      BASE,
      signal ? { signal } : {},
    ).then((r) => r.bots),
  /** Retired bots. A server from before this read answers with the active ones. */
  retired: (config: MatterApiConfig) =>
    matterApiRequest<{ bots: MatterBot[] }>(config, `${BASE}?archived=1`).then((r) =>
      r.bots.filter((bot) => bot.archivedAt !== null),
    ),
  get: (config: MatterApiConfig, id: string, signal?: AbortSignal) =>
    matterApiRequest<{ bot: MatterBotWithActivity }>(
      config,
      path(id),
      signal ? { signal } : {},
    ).then((r) => r.bot),
  assignments: (config: MatterApiConfig, id: string, threadId: ThreadId, signal: AbortSignal) =>
    matterApiRequest<unknown>(
      config,
      path(id, `/assignments?threadId=${encodeURIComponent(threadId)}`),
      { signal },
    ).then(Schema.decodeUnknownSync(MatterBotAssignments)),
  topics: (config: MatterApiConfig, id: string, signal: AbortSignal) =>
    matterApiRequest<unknown>(config, path(id, "/topics"), { signal }).then(
      Schema.decodeUnknownSync(MatterBotTopics),
    ),
  topicModels: (config: MatterApiConfig, id: string, signal: AbortSignal) =>
    matterApiRequest<unknown>(config, path(id, "/topic-models"), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    }).then(Schema.decodeUnknownSync(MatterBotTopicModels)),
  applyTopicModels: (config: MatterApiConfig, input: MatterBotApplyTopicModels) =>
    matterApiRequest<unknown>(config, path(input.botId, "/topic-models"), {
      method: "POST",
      body: input,
      signal: AbortSignal.timeout(60_000),
    }).then(Schema.decodeUnknownSync(MatterBotTopicModelsResult)),
  createTopic: (config: MatterApiConfig, id: string, input: MatterBotTopicCreateRequest) =>
    matterApiRequest<unknown>(config, path(id, "/topics"), {
      method: "POST",
      body: input,
      signal: AbortSignal.timeout(30_000),
    }).then(Schema.decodeUnknownSync(ScopedThreadRef)),
  create: (config: MatterApiConfig, input: MatterBotCreateRequest) =>
    matterApiRequest<{ bot: MatterBot }>(config, BASE, { method: "POST", body: input }).then(
      (r) => r.bot,
    ),
  update: (config: MatterApiConfig, id: string, patch: MatterBotUpdateRequest) =>
    matterApiRequest<{ bot: MatterBot }>(config, path(id), { method: "PATCH", body: patch }).then(
      (r) => r.bot,
    ),
  archive: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ ok: true }>(config, path(id), { method: "DELETE" }),
  prepareChat: (config: MatterApiConfig, id: string) =>
    matterApiRequest<unknown>(config, path(id, "/chat"), { method: "POST" }).then(
      Schema.decodeUnknownSync(ScopedThreadRef),
    ),
  /** `voice` marks spoken words (Talk), which the bot's host refuses while a request waits. */
  message: (
    config: MatterApiConfig,
    id: string,
    text: string,
    source?: "voice",
    guard?: { expectedBotId: string; expectedThreadId: ThreadId; clientNonce: string },
    signal?: AbortSignal,
  ) =>
    matterApiRequest<MatterBotMessageResult>(config, path(id, "/message"), {
      method: "POST",
      body: {
        text,
        clientNonce: guard?.clientNonce ?? randomUUID(),
        ...(source ? { source } : {}),
        ...guard,
      },
      ...(signal ? { signal } : {}),
    }),
  /** A user's note for the bot, in the topic it is about or in Main. */
  note: (config: MatterApiConfig, id: string, text: string, topicId?: ThreadId) =>
    matterApiRequest<MatterBotMessageResult>(config, path(id, "/message"), {
      method: "POST",
      body: { text, clientNonce: randomUUID(), ...(topicId ? { topicId } : {}) },
    }),
  /**
   * What the bot's host would refuse spoken words for now: it alone sees linked machines. With
   * `after` (an answer's `version`) the host answers once that changes, or after 25 s.
   */
  voiceWait: (config: MatterApiConfig, id: string, after?: string, signal?: AbortSignal) =>
    matterApiRequest<MatterBotVoiceWait>(
      config,
      path(
        id,
        after === undefined ? "/voice-wait" : `/voice-wait?after=${encodeURIComponent(after)}`,
      ),
      signal ? { signal } : {},
    ),
  health: (config: MatterApiConfig, signal?: AbortSignal) =>
    matterApiRequest<unknown>(config, BASE + "/health", signal ? { signal } : {}).then(
      Schema.decodeUnknownSync(MatterBotFleetHealthResponse),
    ),
  restore: (config: MatterApiConfig, id: string, input: MatterBotRestoreRequest) =>
    matterApiRequest<{ ok: true }>(config, path(id, "/restore"), { method: "POST", body: input }),
  recall: (config: MatterApiConfig, id: string, query: string) =>
    matterApiRequest<{ hits: MatterBotRecallHit[] }>(
      config,
      path(id, "/recall?q=" + encodeURIComponent(query)),
    ).then((r) => r.hits),
  forget: (
    config: MatterApiConfig,
    id: string,
    { source, part, version, scope }: MatterBotRecallHit,
  ) =>
    matterApiRequest(config, path(id, "/recall/forget"), {
      method: "POST",
      body: {
        source,
        part,
        version,
        ...(scope === "personal" || scope === "shared" ? { scope } : {}),
      },
    }),
  memoryFiles: (config: MatterApiConfig, id: string, scope?: MatterBotMemoryOwnerScope) =>
    matterApiRequest<{ files: MatterBotMemoryFile[] }>(
      config,
      path(id, scope === "shared" ? "/memory?scope=shared" : "/memory"),
    ).then((r) => r.files),
  readMemory: (
    config: MatterApiConfig,
    id: string,
    file: string,
    scope?: MatterBotMemoryOwnerScope,
  ) =>
    matterApiRequest<{ file: MatterBotMemoryFile; content: string }>(
      config,
      path(
        id,
        `/memory?${scope === "shared" ? "scope=shared&" : ""}path=${encodeURIComponent(file)}`,
      ),
    ),
  writeMemory: (config: MatterApiConfig, id: string, input: MatterBotMemoryWriteRequest) =>
    matterApiRequest<{ file: MatterBotMemoryFile }>(config, path(id, "/memory"), {
      method: "PUT",
      body: input,
    }).then((r) => r.file),
  sharedMemoryFiles: (config: MatterApiConfig) =>
    matterApiRequest<unknown>(config, BASE + "/shared-memory")
      .then(Schema.decodeUnknownSync(Schema.Struct({ files: Schema.Array(MatterBotMemoryFile) })))
      .then((r) => r.files),
  readSharedMemory: (config: MatterApiConfig, file: string) =>
    matterApiRequest<{ file: MatterBotMemoryFile; content: string }>(
      config,
      `${BASE}/shared-memory?path=${encodeURIComponent(file)}`,
    ),
  writeSharedMemory: (config: MatterApiConfig, input: MatterBotMemoryWriteRequest) =>
    matterApiRequest<{ file: MatterBotMemoryFile }>(config, BASE + "/shared-memory", {
      method: "PUT",
      body: input,
    }).then((r) => r.file),
  deleteSharedMemory: (
    config: MatterApiConfig,
    file: string,
    expected?: { expectedRevision?: number; expectedSha256?: string },
  ) => {
    const params = new URLSearchParams({ path: file });
    if (expected?.expectedRevision !== undefined)
      params.set("expectedRevision", String(expected.expectedRevision));
    if (expected?.expectedSha256 !== undefined)
      params.set("expectedSha256", expected.expectedSha256);
    return matterApiRequest<{ ok: true }>(config, `${BASE}/shared-memory?${params.toString()}`, {
      method: "DELETE",
    });
  },
  scratchpadList: (
    config: MatterApiConfig,
    id: string,
    status?: MatterBotScratchpadItem["status"],
    signal?: AbortSignal,
  ) =>
    matterApiRequest<{ items?: MatterBotScratchpadItem[] }>(
      config,
      path(id, status ? `/scratchpad?status=${encodeURIComponent(status)}` : "/scratchpad"),
      signal ? { signal } : {},
    )
      .then((r) => (Array.isArray(r.items) ? r.items : []))
      .catch((error: unknown) => {
        if (isMatterBotRouteMissing(error)) return [];
        throw error;
      }),
  scratchpadAdd: (config: MatterApiConfig, id: string, input: MatterBotScratchpadCreateRequest) =>
    matterApiRequest<{ item: MatterBotScratchpadItem }>(config, path(id, "/scratchpad"), {
      method: "POST",
      body: input,
    }).then((r) => r.item),
  routines: (config: MatterApiConfig, id: string, signal?: AbortSignal) =>
    matterApiRequest<{ tasks?: Omit<ScheduledTask, "webhook">[] }>(
      config,
      path(id, "/routines"),
      signal ? { signal } : {},
    )
      .then((r) => (Array.isArray(r.tasks) ? r.tasks : []))
      .catch((error: unknown) => {
        if (isMatterBotRouteMissing(error)) return [];
        throw error;
      }),
};

const isMatterApiError = Schema.is(MatterApiError);

export function isMatterBotConflict(error: unknown): boolean {
  return isMatterApiError(error) && error.status === 409;
}

/** A room send refused because replies were held since the composer last showed the room. */
export function isMatterBotRepliesWaiting(error: unknown): boolean {
  return isMatterApiError(error) && error.code === "replies_waiting";
}

const voiceRefusal = Schema.decodeUnknownOption(MatterBotVoiceRefusal);

/** Why the bot's host kept spoken words out; null for any other error. */
export function matterBotVoiceRefusal(error: unknown): MatterBotVoiceRefusal | null {
  if (!isMatterApiError(error)) return null;
  return Option.getOrNull(voiceRefusal(error.body));
}

/** The bot's host is too old to say what waits on linked machines. */
export function isMatterBotRouteMissing(error: unknown): boolean {
  return isMatterApiError(error) && error.status === 404;
}

export function isSharedMemoryUnsupported(error: unknown) {
  return (
    isMatterApiError(error) &&
    error.code !== "disabled" &&
    (error.status === 404 || error.status === 405)
  );
}

export function matterBotErrorMessage(error: unknown): string {
  return matterErrorText(error);
}

/** Bumped after every write, so open views refetch what they show. */
let revision = 0;
const listeners = new Set<() => void>();
export function bumpMatterBots() {
  revision += 1;
  for (const listener of listeners) listener();
}
export function useMatterBotsRevision(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => revision,
    () => revision,
  );
}

/** A request keyed by its inputs: refetches when the key changes, keeps the last value meanwhile. */
export function useMatterBotsQuery<A>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<A>,
) {
  const [state, setState] = useState<{ key: string | null; data: A | null; error: unknown }>({
    key: null,
    data: null,
    error: null,
  });
  const loadLatest = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches from the bot's host server whenever what the view shows changes
  useEffect(() => {
    if (key === null) return;
    let stale = false;
    const controller = new AbortController();
    loadLatest(controller.signal).then(
      (data) => !stale && setState({ key, data, error: null }),
      (error: unknown) => !stale && setState((current) => ({ ...current, key, error })),
    );
    return () => {
      stale = true;
      controller.abort();
    };
  }, [key]);
  return {
    data: state.data,
    error: state.error,
    loading: key !== null && state.key !== key,
    /** Applies a successful mutation immediately; the keyed refresh replaces it when it lands. */
    setData: (data: A) => {
      if (key !== null) setState({ key, data, error: null });
    },
  };
}
