import type { TransferAdapters } from "@t3tools/client-runtime/matter/bot-transfer";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MatterBotArtifact, MatterBotArtifactDetail } from "@t3tools/contracts/matterBotArtifacts";
import {
  MatterBot,
  MatterBotFleetHealthResponse,
  matterBotMainThreadId,
  MatterBotMemoryFile,
  MatterBotMemoryWriteRequest,
  MatterBotScratchpadItem,
  MatterBotTopics,
  MatterBotWithActivity,
  MatterDesktopFilename,
} from "@t3tools/contracts/matterNativeBots";
import { createTransferDocuments } from "@t3tools/shared/matterBotTransferDocuments";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";

import { estimateBase64ByteSize } from "../../../../lib/base64";
import { checkedBotTopics } from "../bots/botTopics";
import { isMatterBotsRequestError, matterBotsRequest } from "./matterBots";

export type MoveHost = {
  readonly environmentId: EnvironmentId;
  readonly baseUrl: string;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
};

const base = "/api/mattr/native-bots";
const isBotId = Schema.is(MatterBot.fields.id);
const isArtifactId = Schema.is(MatterBotArtifact.fields.id);
const isHealth = Schema.is(MatterBotFleetHealthResponse);
const isRoster = Schema.is(Schema.Struct({ bots: Schema.Array(MatterBotWithActivity) }));
const isTopics = Schema.is(MatterBotTopics);
const isActiveBot = Schema.is(Schema.Struct({ bot: MatterBotWithActivity }));
const isSavedBot = Schema.is(Schema.Struct({ bot: MatterBot }));
const isFiles = Schema.is(Schema.Struct({ files: Schema.Array(MatterBotMemoryFile) }));
const isMemory = Schema.is(Schema.Struct({ file: MatterBotMemoryFile, content: Schema.String }));
const isSavedFile = Schema.is(Schema.Struct({ file: MatterBotMemoryFile }));
const isMemoryWrite = Schema.is(MatterBotMemoryWriteRequest);
const isLibrary = Schema.is(
  Schema.Struct({
    artifacts: Schema.Array(MatterBotArtifact),
    canProtect: Schema.optionalKey(Schema.Boolean),
    canTrash: Schema.optionalKey(Schema.Boolean),
  }),
);
const isDetail = Schema.is(Schema.Struct({ artifact: MatterBotArtifactDetail }));
const isReceipt = Schema.is(Schema.Struct({ name: MatterDesktopFilename, bytes: Schema.Int }));
const isScratchpadList = Schema.is(Schema.Struct({ items: Schema.Array(MatterBotScratchpadItem) }));
const isScratchpadItem = Schema.is(Schema.Struct({ item: MatterBotScratchpadItem }));

function check(valid: boolean): asserts valid {
  if (!valid) throw new Error("Invalid bot transfer response");
}

function botPath(id: string) {
  check(isBotId(id));
  return `${base}/${encodeURIComponent(id)}`;
}

function artifactPath(botId: string, id?: string) {
  const path = botPath(botId) + "/artifacts";
  if (id === undefined) return path;
  check(isArtifactId(id));
  return `${path}/${encodeURIComponent(id)}`;
}

function ensureCurrent(host: MoveHost, signal?: AbortSignal) {
  if (host.signal.aborted || signal?.aborted || !host.current()) {
    throw new Error("Bot transfer interrupted");
  }
}

// React Native may lack AbortSignal.any. A per-request deadline must never replace
// the operation signal, even for a document upload or a write without its own signal.
async function request<A>(
  host: MoveHost,
  input: Omit<Parameters<typeof matterBotsRequest>[1], "signal"> & {
    signal?: AbortSignal | undefined;
  },
  read: (reply: unknown) => A | Promise<A>,
): Promise<A> {
  const { signal } = input;
  ensureCurrent(host, signal);
  const controller = signal && signal !== host.signal ? new AbortController() : undefined;
  const abort = () => controller?.abort();
  if (controller) {
    host.signal.addEventListener("abort", abort);
    signal?.addEventListener("abort", abort);
  }
  let reply: unknown;
  try {
    reply = await matterBotsRequest<unknown>(host.environmentId, {
      ...input,
      signal: controller?.signal ?? host.signal,
    });
  } finally {
    if (controller) {
      host.signal.removeEventListener("abort", abort);
      signal?.removeEventListener("abort", abort);
    }
    ensureCurrent(host, signal);
  }
  return read(reply);
}

export async function verifyMoveHost(host: MoveHost): Promise<void> {
  return request(host, { method: "GET", path: base + "/health" }, (reply) => {
    check(isHealth(reply) && !!reply.restore && reply.restore.environmentId === host.environmentId);
  });
}

function canonical(bot: MatterBot) {
  return bot.archivedAt === null && bot.mainThreadId === matterBotMainThreadId(bot.id);
}

function validFile(file: MatterBotMemoryFile) {
  return file.path.trim() !== "" && file.bytes >= 0 && /^[0-9a-f]{64}$/.test(file.sha256);
}

async function verifyMemory<A>(
  host: MoveHost,
  file: MatterBotMemoryFile,
  content: string,
  result: A,
) {
  check(validFile(file) && file.bytes === new TextEncoder().encode(content).length);
  ensureCurrent(host);
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, content);
  ensureCurrent(host);
  check(file.sha256 === digest);
  return result;
}

function validAccess(item: MatterBotArtifact) {
  return (item.botReadOnly === undefined) === (item.botAccessVersion === undefined);
}

function detail(reply: unknown, botId: string, id?: string, version?: number) {
  check(isDetail(reply));
  const { artifact } = reply;
  check(
    artifact.botId === botId &&
      (id === undefined || artifact.id === id) &&
      (version === undefined || artifact.version === version) &&
      validAccess(artifact),
  );
  return artifact;
}

export const transferAdapters = {
  bots: {
    list(host, signal?: AbortSignal) {
      return request(host, { method: "GET", path: base, signal }, (reply) => {
        check(isRoster(reply) && reply.bots.every(canonical));
        return reply.bots;
      });
    },
    get(host, id, signal?: AbortSignal) {
      return request(host, { method: "GET", path: botPath(id), signal }, (reply) => {
        check(isActiveBot(reply) && reply.bot.id === id && canonical(reply.bot));
        const { bot } = reply;
        // A missing Main can still look idle in the activity summary.
        if (!bot.topicsSupported) return bot;
        return request(host, { method: "GET", path: botPath(id) + "/topics", signal }, (topics) => {
          check(isTopics(topics));
          checkedBotTopics({ environmentId: host.environmentId, bot }, topics);
          return bot;
        });
      });
    },
    create(host, input) {
      check(
        !!input.handle &&
          input.enabled === false &&
          !!input.grants &&
          !Object.values(input.grants).some(Boolean),
      );
      return request(host, { method: "POST", path: base, body: input }, (reply) => {
        check(isSavedBot(reply));
        const { bot } = reply;
        check(
          canonical(bot) &&
            !bot.enabled &&
            !Object.values(bot.grants).some(Boolean) &&
            bot.handle === input.handle &&
            bot.name === input.name &&
            bot.rolePrompt === input.rolePrompt &&
            (input.description === undefined || bot.description === input.description) &&
            (input.replyMode === undefined || bot.replyMode === input.replyMode) &&
            (input.dailyCheckIns === undefined || bot.dailyCheckIns === input.dailyCheckIns) &&
            Equal.equals(bot.avatar, input.avatar) &&
            bot.providerInstanceId === input.providerInstanceId &&
            bot.model === input.model &&
            Equal.equals(bot.options, input.options ?? []) &&
            bot.projectId === (input.projectId ?? null) &&
            bot.usageCap === (input.usageCap ?? null),
        );
        return bot;
      });
    },
    update(host, id, patch) {
      check(
        Object.keys(patch).length === 1 && (patch.enabled === false || patch.voice !== undefined),
      );
      return request(host, { method: "PATCH", path: botPath(id), body: patch }, (reply) => {
        check(
          isSavedBot(reply) && reply.bot.id === id && canonical(reply.bot) && !reply.bot.enabled,
        );
        if (patch.voice !== undefined) {
          check(reply.bot.voice === patch.voice && !Object.values(reply.bot.grants).some(Boolean));
        }
        return reply.bot;
      });
    },
    memoryFiles(host, id) {
      return request(host, { method: "GET", path: botPath(id) + "/memory" }, (reply) => {
        check(isFiles(reply) && reply.files.every(validFile));
        return reply.files;
      });
    },
    readMemory(host, id, path) {
      return request(
        host,
        {
          method: "GET",
          path: botPath(id) + "/memory?path=" + encodeURIComponent(path),
        },
        (reply) => {
          check(isMemory(reply) && reply.file.path === path);
          const { file, content } = reply;
          return verifyMemory(host, file, content, { file, content });
        },
      );
    },
    writeMemory(host, id, input) {
      check(isMemoryWrite(input));
      return request(
        host,
        { method: "PUT", path: botPath(id) + "/memory", body: input },
        (reply) => {
          check(isSavedFile(reply) && reply.file.path === input.path);
          return verifyMemory(host, reply.file, input.content, reply.file);
        },
      );
    },
  },
  artifacts: {
    library(host, botId, signal) {
      return request(host, { method: "GET", path: artifactPath(botId), signal }, (reply) => {
        check(
          isLibrary(reply) &&
            reply.artifacts.every(
              (item) =>
                item.botId === botId &&
                validAccess(item) &&
                (!reply.canProtect || item.botReadOnly !== undefined),
            ),
        );
        return {
          artifacts: reply.artifacts,
          canProtect: reply.canProtect === true,
          canTrash: reply.canTrash === true,
        };
      });
    },
    read(host, botId, id, signal, version?: number) {
      const path = artifactPath(botId, id) + (version === undefined ? "" : `?version=${version}`);
      return request(host, { method: "GET", path, signal }, (reply) =>
        detail(reply, botId, id, version),
      );
    },
    create(host, botId, { title, content, kind, botReadOnly = false }) {
      const path = artifactPath(botId) + (botReadOnly ? "/protected" : "");
      return request(host, { method: "POST", path, body: { title, content, kind } }, (reply) => {
        const item = detail(reply, botId, undefined, 1);
        check(
          item.title === title &&
            item.content === content &&
            item.kind === kind &&
            (item.botReadOnly ?? false) === botReadOnly &&
            (item.botAccessVersion ?? 0) === 0,
        );
        return item;
      });
    },
    update(host, botId, current, { title, content }, expectedAccessVersion?: number) {
      check(
        current.botId === botId &&
          validAccess(current) &&
          current.botAccessVersion === expectedAccessVersion,
      );
      const path = artifactPath(botId, current.id);
      const body = {
        title,
        content,
        expectedVersion: current.version,
        ...(expectedAccessVersion === undefined ? {} : { expectedAccessVersion }),
      };
      return request(host, { method: "PUT", path, body }, (reply) => {
        const item = detail(reply, botId, current.id, current.version + 1);
        check(
          item.title === title &&
            item.content === content &&
            item.kind === current.kind &&
            item.botReadOnly === current.botReadOnly &&
            item.botAccessVersion === expectedAccessVersion,
        );
        return item;
      });
    },
  },
  computer(host, id, signal) {
    return request(
      host,
      { method: "GET", path: botPath(id) + "/computer", signal },
      (reply) => reply,
    );
  },
  documents: createTransferDocuments<MoveHost>(
    (host, path, { signal, method, body }) =>
      request(host, { method: method ?? "GET", path, signal, body, timeoutMs: 60_000 }, (reply) => {
        if (body?.data !== undefined) {
          check(
            isReceipt(reply) &&
              reply.name === body.name &&
              reply.bytes === estimateBase64ByteSize(body.data),
          );
        }
        return reply;
      }),
    (error) => (isMatterBotsRequestError(error) ? error.status : 0),
  ),
  scratchpad: {
    list(host, botId, status, signal) {
      return request(
        host,
        {
          method: "GET",
          path: `${botPath(botId)}/scratchpad?status=${encodeURIComponent(status)}`,
          signal,
        },
        (reply) => {
          check(
            isScratchpadList(reply) &&
              reply.items.every((item) => item.botId === botId && item.status === status),
          );
          return reply.items;
        },
      );
    },
    add(host, botId, input) {
      return request(
        host,
        { method: "POST", path: `${botPath(botId)}/scratchpad`, body: input },
        (reply) => {
          check(isScratchpadItem(reply));
          return reply.item;
        },
      );
    },
  },
} satisfies TransferAdapters<MoveHost>;
