import {
  matterBotMainThreadId,
  TurnItemId,
  type EnvironmentId,
  type MatterBot,
  type MatterBotMemoryLine,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { EventSinkV2 } from "../../orchestration-v2/EventSink.ts";
import { TurnItemPositionStoreV2 } from "../../orchestration-v2/TurnItemPositionStore.ts";
import * as Cards from "./cards/MatterBotCardService.ts";
import { memoryLineLink } from "./matterBotRecall.ts";
import type { MatterBotStore } from "./MatterBotStore.ts";

/** What upkeep curates: the identity is the user's role text, the journal its input. */
const learnable = (path: string) =>
  path === "MEMORY.md" || path.startsWith("topics/") || path.startsWith("playbooks/");
/** Structure, not something learned. */
const structural = (line: string) =>
  !line.trim() || /^\s*(#|<!--.*-->\s*$|([-*_])\s*\2\s*\2[\s\-*_]*$)/.test(line);
const MAX_ITEMS = 50;
const MAX_LINE = 4000;
// Past this, a line-by-line LCS costs too much; lines missing before count as added.
const MAX_CELLS = 4_000_000;

// Shared words, over the smaller line's: enough that the new line restates the old one.
const MIN_OVERLAP = 0.4;
const words = (line: string) => ({
  line,
  words: new Set(line.toLowerCase().match(/[\p{L}\p{N}$]+/gu) ?? []),
  used: false,
});
const similarity = (a: ReturnType<typeof words>, b: Set<string>) => {
  let shared = 0;
  for (const word of a.words) if (b.has(word)) shared++;
  return shared / Math.max(1, Math.min(a.words.size, b.size));
};

type Files = Readonly<Record<string, string>>;
const FilesJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const encodeFiles = Schema.encodeEffect(FilesJson);
const decodeFiles = Schema.decodeUnknownEffect(FilesJson);

/** Each added line of `after`, with the removed line it replaced in the same hunk, if any. */
function changedLines(before: string, after: string) {
  const a = before ? before.split("\n") : [];
  const b = after.split("\n");
  const out: { part: number; line: string; previous?: string }[] = [];
  if (a.length * b.length > MAX_CELLS) {
    const seen = new Map<string, number>();
    for (const line of a) seen.set(line, (seen.get(line) ?? 0) + 1);
    b.forEach((line, part) => {
      const left = seen.get(line) ?? 0;
      if (left > 0) seen.set(line, left - 1);
      else out.push({ part, line });
    });
    return out;
  }
  // lcs[i][j]: the longest common run of a[i..] and b[j..].
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * width + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * width + j + 1]! + 1
          : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
  let i = 0;
  let j = 0;
  let removed: string[] = [];
  let added: { part: number; line: string }[] = [];
  const flush = () => {
    // A changed line is the added one sharing most words with a removed one; each pairs once.
    const pool = removed.filter((line) => !structural(line)).map(words);
    for (const entry of added) {
      const own = words(entry.line);
      let best = -1;
      let score = MIN_OVERLAP;
      pool.forEach((candidate, k) => {
        const overlap = similarity(own, candidate.words);
        if (!candidate.used && overlap >= score) [best, score] = [k, overlap];
      });
      const previous = pool[best];
      if (previous) previous.used = true;
      out.push(previous ? { ...entry, previous: previous.line } : entry);
    }
    removed = [];
    added = [];
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      flush();
      i++;
      j++;
    } else if (
      j < b.length &&
      (i === a.length || lcs[i * width + j + 1]! >= lcs[(i + 1) * width + j]!)
    ) {
      if (!structural(b[j]!)) added.push({ part: j, line: b[j]! });
      j++;
    } else {
      removed.push(a[i]!);
      i++;
    }
  }
  flush();
  return out;
}

/** The memory lines upkeep added or changed, file by file; the first 50 listed, the rest counted. */
export function learnedLines(
  botId: string,
  before: Files,
  after: Files,
  environmentId?: EnvironmentId,
): { readonly items: MatterBotMemoryLine[]; readonly more: number } {
  const items: MatterBotMemoryLine[] = [];
  let more = 0;
  for (const path of Object.keys(after).sort()) {
    if (!learnable(path)) continue;
    for (const change of changedLines(before[path] ?? "", after[path]!)) {
      if (items.length === MAX_ITEMS || change.line.length > MAX_LINE) {
        more++;
        continue;
      }
      items.push({
        id: `l${items.length + 1}`,
        path,
        part: change.part,
        line: change.line,
        ...(change.previous !== undefined && change.previous.length <= MAX_LINE
          ? { previous: change.previous }
          : {}),
        link: memoryLineLink(botId, path, change.part, environmentId),
        state: "open",
      });
    }
  }
  return { items, more };
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const cards = yield* Cards.MatterBotCardService;
  const sink = yield* EventSinkV2;
  const positions = yield* TurnItemPositionStoreV2;
  const ids = yield* IdAllocator.IdAllocatorV2;

  const readFiles = Effect.fn("MatterBotLearned.readFiles")(function* (
    store: MatterBotStore["Service"],
    botId: string,
  ) {
    const files: Record<string, string> = {};
    for (const path of yield* store.listMemory(botId))
      if (learnable(path)) files[path] = (yield* store.readMemory(botId, path)).content;
    return files;
  });

  /** Memory as it stands before upkeep is queued; a replayed send keeps the first copy. */
  const snapshot = Effect.fn("MatterBotLearned.snapshot")(function* (
    store: MatterBotStore["Service"],
    botId: string,
    messageId: string,
  ) {
    const files = yield* readFiles(store, botId);
    const at = DateTime.formatIso(yield* DateTime.now);
    // Upkeep a cancelled queue never ran leaves its copy; a week on, nobody will look for it.
    const stale = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { days: 7 }));
    yield* sql`DELETE FROM matter_bot_upkeep_snapshots WHERE created_at<${stale}`;
    yield* sql`INSERT OR IGNORE INTO matter_bot_upkeep_snapshots(message_id,bot_id,files_json,created_at)
      VALUES (${messageId},${botId},${yield* encodeFiles(files)},${at})`;
  });

  /**
   * After upkeep's run: one learned card in the bot's Main listing what memory gained, posted by
   * the host at the end of the chat. It asks the bot nothing and the run nothing.
   */
  const post = Effect.fn("MatterBotLearned.post")(function* (
    store: MatterBotStore["Service"],
    bot: MatterBot,
    runId: string,
    messageId: string,
    environmentId: EnvironmentId,
  ) {
    const [row] = yield* sql<{ files_json: string }>`
      SELECT files_json FROM matter_bot_upkeep_snapshots WHERE message_id=${messageId} AND bot_id=${bot.id}`;
    if (!row) return;
    const before = yield* decodeFiles(row.files_json);
    const { items, more } = learnedLines(
      bot.id,
      before,
      yield* readFiles(store, bot.id),
      environmentId,
    );
    const threadId = matterBotMainThreadId(bot.id);
    if (items.length > 0 && bot.mainThreadId === threadId) {
      // A replay after a crash finds the card it made.
      const [posted] = yield* sql<{ id: string; revision: number }>`
        SELECT id, revision FROM matter_bot_cards WHERE bot_id=${bot.id} AND kind='learned' AND run_id=${runId}`;
      const card = posted
        ? { id: posted.id, revision: posted.revision }
        : yield* cards.create({
            bot,
            threadId,
            hostRunId: runId,
            title: null,
            content: { kind: "learned", payload: { items, ...(more ? { more } : {}) } },
          });
      yield* placeCard(threadId, `matter-learned-${runId}`, {
        cardId: card.id,
        kind: "learned",
        revision: card.revision,
      });
    }
    yield* sql`DELETE FROM matter_bot_upkeep_snapshots WHERE message_id=${messageId}`;
  });

  /** A runless card row at the end of the chat, drawn as the card it names (like a card tool's). */
  const placeCard = Effect.fn("MatterBotLearned.placeCard")(function* (
    threadId: ReturnType<typeof matterBotMainThreadId>,
    itemId: string,
    matterCard: { readonly cardId: string; readonly kind: "learned"; readonly revision: number },
  ) {
    const turnItemId = TurnItemId.make(itemId);
    const now = yield* DateTime.now;
    // A runless item sorts before the first run unless it is placed after the visible tail.
    const [tail] = yield* sql<{ ordinal: number }>`
      SELECT ordinal FROM orchestration_v2_projection_runs WHERE thread_id=${threadId}
        AND status NOT IN ('queued','rolled_back')
        AND (status<>'cancelled' OR json_extract(payload_json,'$.startedAt') IS NOT NULL)
      ORDER BY ordinal DESC LIMIT 1`;
    const place = tail
      ? positions.allocate({ threadId, turnItemId, runId: null, runOrdinal: tail.ordinal })
      : Effect.void;
    yield* sink.write({
      onlyIf: place.pipe(Effect.as(true), Effect.orDie),
      events: [
        {
          id: yield* ids.allocate.event({ threadId }),
          threadId,
          occurredAt: now,
          type: "turn-item.updated",
          payload: {
            id: turnItemId,
            threadId,
            runId: null,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 0,
            status: "completed",
            title: null,
            startedAt: now,
            completedAt: now,
            updatedAt: now,
            type: "dynamic_tool",
            toolName: "matter_bot_learned",
            input: {},
            output: { matterCard },
          },
        },
      ],
    });
  });

  return { snapshot, post };
});
