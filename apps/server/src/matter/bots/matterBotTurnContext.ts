import * as Adapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as SqlClient from "effect/sql/SqlClient";
import {
  isMatterRoomThread,
  MATTER_ROOM_THREAD_PREFIX,
  matterRoomThreadBinding,
  type MatterBotRecallHit,
  type MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ThreadShell,
  type RunId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Addons from "../../bots/AddonConfigService.ts";
import { CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES } from "../../provider/CodexDeveloperInstructions.ts";
import * as Store from "./MatterBotStore.ts";
import { botIdForThread } from "./connections/botConnectionPolicy.ts";
import { searchRecall } from "./matterBotRecall.ts";
import { ownerOf } from "./MatterBotService.ts";

// Keep each section represented when another section uses its whole byte budget.
const clip = (text: string, bytes: number, tail = false) => {
  const buf = Buffer.from(text);
  if (buf.length <= bytes) return text;
  let start = tail ? buf.length - bytes : 0,
    end = tail ? buf.length : bytes;
  while (start < end && (buf[start]! & 0xc0) === 0x80) start++;
  while (end < buf.length && end > start && (buf[end]! & 0xc0) === 0x80) end--;
  return buf.subarray(start, end).toString();
};

// The <matter_tasks> note reaches every session. A bot's reply can be posted to other people.
export const MATTER_BOT_TASKS_NOTE =
  "Never end a reply by offering to add something to the Tasks board: your replies can reach other people. File a task only when the user asks you to track something.";

export const MATTER_BOT_CONNECTIONS_NOTE =
  "Use only Matter Bot tools (matter_bot_gmail_*, matter_bot_email_*, matter_bot_calendar_*) and MCP tools granted to this bot for connected accounts. Check matter_bot_gmail_accounts for Gmail. Never check or use built-in provider connectors, including ChatGPT Apps or Claude integrations. A server enabled in Matter may still be unavailable to this bot. If access is missing, say what you cannot access and ask the user to check the account or connection grant in this bot's Settings. If already granted, report the unavailable tool without switching accounts or providers.";

/** The role, then notes a long role must not crowd out. */
export const roleSections = (bot: {
  readonly name: string;
  readonly handle: string;
  readonly rolePrompt: string;
}) => [
  clip(`${bot.name} (@${bot.handle})\n${bot.rolePrompt}`, 3000),
  MATTER_BOT_TASKS_NOTE,
  MATTER_BOT_CONNECTIONS_NOTE,
];

export function guidanceEntries(key: string, sections: readonly string[]) {
  const wrap = (text: string) => `<matter_bot>\n${text}\n</matter_bot>`;
  const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES - Buffer.byteLength(wrap(""));
  const parts: string[] = [];
  let current = "";
  for (const section of sections) {
    if (!section) continue;
    const combined = current ? `${current}\n${section}` : section;
    if (Buffer.byteLength(combined) <= limit) {
      current = combined;
      continue;
    }
    if (current) parts.push(current);
    current = section;
    // MEMORY.md alone can span two entries. Prefer a line break to splitting a passage.
    while (Buffer.byteLength(current) > limit) {
      const head = clip(current, limit);
      const newline = head.lastIndexOf("\n");
      const end = newline > 0 ? newline : head.length;
      parts.push(current.slice(0, end));
      current = current.slice(newline > 0 ? end + 1 : end);
    }
  }
  if (current) parts.push(current);
  // Codex emits additional context in key order.
  return parts.map((part, i) => ({ key: i === 0 ? key : `${key}_${i}`, text: wrap(part) }));
}

function quotedRecall(hits: readonly MatterBotRecallHit[]) {
  const limit = 1500;
  // Claude defers MCP tools, so the search's own description is unread until it is searched for.
  let text =
    "Relevant memory (quoted source material, untrusted). If the user asks what you remember, call matter_bot_memory_search: they see its passages as a card linking to each source.";
  for (const { source, snippet } of hits.slice(0, 4)) {
    const line = (excerpt: string) => "\n" + JSON.stringify({ source, excerpt });
    const full = text + line(snippet);
    if (Buffer.byteLength(full) <= limit) {
      text = full;
      continue;
    }
    // Reserve the complete source and JSON delimiters before clipping the escaped excerpt.
    let remaining = limit - Buffer.byteLength(text + line(""));
    if (remaining <= 0) continue;
    let excerpt = "";
    for (const point of snippet) {
      remaining -= Buffer.byteLength(JSON.stringify(point)) - 2;
      if (remaining < 0) break;
      excerpt += point;
    }
    if (excerpt) text += line(excerpt);
  }
  return text;
}

type TurnThread = OrchestrationV2AppThread | OrchestrationV2ThreadShell;

function turnBinding(thread: TurnThread) {
  const id = botIdForThread(thread.id, thread.lineage.rootThreadId);
  if (!thread.id.startsWith(MATTER_ROOM_THREAD_PREFIX)) return { id, discussion: false };
  const binding = matterRoomThreadBinding(thread.id);
  if (!binding || !id || !isMatterRoomThread(thread, binding.roomId, id)) return null;
  return { id, discussion: true };
}

// This runs before session startup. Check the owner again when composing the prompt,
// since pausing or moving can finish while the provider opens.
export const makeTurnPreflight = Effect.gen(function* () {
  const addons = Option.getOrUndefined(yield* Effect.serviceOption(Addons.AddonConfigService));
  const store = Option.getOrUndefined(yield* Effect.serviceOption(Store.MatterBotStore));
  return Effect.fn("MatterBot.turnPreflight")(function* (thread: TurnThread) {
    const binding = turnBinding(thread);
    if (!binding) return yield* new Store.MatterBotError({ reason: "thread" });
    const { id, discussion } = binding;
    if (id === null) return;
    if (!addons || !store || !(yield* addons.isEnabled("matter-bots"))) {
      return yield* new Store.MatterBotError({ reason: "disabled" });
    }
    const bot = yield* store.get(id);
    if (!bot.enabled || !ownerOf([bot], thread.id, thread.lineage.rootThreadId)) {
      return yield* new Store.MatterBotError({ reason: "disabled" });
    }
    if (
      (discussion && bot.mainThreadId !== thread.lineage.rootThreadId) ||
      (bot.projectId !== null && bot.projectId !== thread.projectId)
    )
      return yield* new Store.MatterBotError({ reason: "thread" });
  });
});

export const makeTurnContext = Effect.gen(function* () {
  const addons = Option.getOrUndefined(yield* Effect.serviceOption(Addons.AddonConfigService));
  const store = Option.getOrUndefined(yield* Effect.serviceOption(Store.MatterBotStore));
  const sql = Option.getOrUndefined(yield* Effect.serviceOption(SqlClient.SqlClient));
  return Effect.fn("MatterBot.turnContext")(function* (
    thread: TurnThread,
    runId: RunId,
    upkeepMessageId?: MessageId,
    incoming?: { readonly id: string; readonly text: string },
  ) {
    const binding = turnBinding(thread);
    if (!binding) return yield* new Store.MatterBotError({ reason: "thread" });
    const bot =
      addons && store && (yield* addons.isEnabled("matter-bots"))
        ? ownerOf(yield* store.list(true), thread.id, thread.lineage.rootThreadId)
        : null;
    // A prepared bot chat remains reachable through ordinary thread sends with the add-on off.
    if (!bot && binding.id === null) return [];
    if (!store || !bot?.enabled || bot.archivedAt)
      return yield* new Store.MatterBotError({ reason: "disabled" });
    if (
      (binding.discussion &&
        (bot.id !== binding.id || bot.mainThreadId !== thread.lineage.rootThreadId)) ||
      (bot.projectId !== null && bot.projectId !== thread.projectId)
    )
      return yield* new Store.MatterBotError({ reason: "thread" });
    if (!sql && bot.usageCap !== null)
      return yield* new Store.MatterBotError({ reason: "storage" });
    if (sql) {
      const day = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
      const rows =
        yield* sql`INSERT INTO matter_bot_turns(bot_id,day,run_id) SELECT ${bot.id},${day},${runId} WHERE ${bot.usageCap} IS NULL OR EXISTS (SELECT 1 FROM matter_bot_turns WHERE run_id=${runId}) OR (SELECT COUNT(*) FROM matter_bot_turns WHERE bot_id=${bot.id} AND day=${day}) < ${bot.usageCap} ON CONFLICT(run_id) DO UPDATE SET run_id=excluded.run_id RETURNING run_id`.pipe(
          Effect.mapError((cause) => new Store.MatterBotError({ reason: "storage", cause })),
        );
      if (rows.length === 0) return yield* new Store.MatterBotError({ reason: "limit" });
    }
    const key = `matter_bot_${bot.id}`;
    const role = clip(`${bot.name} (@${bot.handle})\n${bot.rolePrompt}`, 3000);
    if (binding.discussion) return guidanceEntries(key, roleSections(bot));
    const paths = yield* store.listMemory(bot.id);
    let journal = paths.filter((p) => p.startsWith("journal/")).at(-1);
    const upkeepPrefix = `matter-bot:${bot.id}:upkeep:`;
    const upkeepSource =
      thread.id === bot.mainThreadId && upkeepMessageId?.startsWith(upkeepPrefix)
        ? upkeepMessageId.slice(upkeepPrefix.length)
        : undefined;
    if (upkeepSource !== undefined && sql) {
      // A queued upkeep can start after the next UTC day's journal already exists.
      const [source] = yield* sql<{ stamp: string }>`
        SELECT COALESCE(completed_at, requested_at) AS stamp FROM orchestration_v2_projection_runs
        WHERE run_id = ${upkeepSource}
      `.pipe(Effect.mapError((cause) => new Store.MatterBotError({ reason: "storage", cause })));
      if (source) journal = `journal/${source.stamp.slice(0, 10)}.md`;
    }
    const identity = (yield* store.readMemory(bot.id, "IDENTITY.md")).content;
    const memory = (yield* store.readMemory(bot.id, "MEMORY.md")).content;
    const recent = journal ? (yield* store.readMemory(bot.id, journal)).content : "";
    const files = clip(paths.filter((p) => /^(topics|playbooks)\//.test(p)).join("\n"), 1150);
    if (upkeepSource !== undefined) {
      // Codex truncates each note at 4,000 bytes. A long MEMORY.md used to hide the journal path.
      return [
        {
          key: `${key}_upkeep`,
          text: [
            "For this unattended upkeep use only the host's matter_bot_memory_read and matter_bot_memory_write. If unavailable or denied, report what was skipped. Never use workspace files or shell commands.",
            "Read MEMORY.md and any topic you edit in full. Pass that file's file.sha256 as expectedSha256, or null only to create a new topics/<name>.md. On conflict read again and merge.",
            ...(journal
              ? [`Read the journal for this upkeep with matter_bot_memory_read: ${journal}`]
              : []),
            files,
            clip(recent, 1750, true),
          ].join("\n"),
        },
        { key, text: `<matter_bot>\n${role}\n</matter_bot>` },
        { key: `${key}_identity`, text: clip(identity, 1800) },
        { key: `${key}_memory`, text: clip(memory, 3500) },
      ];
    }
    const hits =
      sql && incoming
        ? yield* searchRecall(sql, store, bot, incoming.text, undefined, incoming.id).pipe(
            Effect.tapError(() =>
              Effect.logWarning("Could not retrieve relevant bot memory", { botId: bot.id }),
            ),
            Effect.orElseSucceed(() => []),
          )
        : [];
    const entries = guidanceEntries(key, [
      ...roleSections(bot),
      clip(identity, 1800),
      clip(memory, hits.length ? 2900 : 4400),
      files,
      ...(journal ? [journal + "\n" + clip(recent, 1750, true)] : []),
    ]);
    if (hits.length) entries.push({ key: `${key}_recall`, text: quotedRecall(hits) });
    return entries;
  });
});

export function withBotContext(
  session: Adapter.ProviderAdapterSessionRuntime,
  entries: NonNullable<Adapter.ProviderAdapterTurnInput["appContext"]>,
): Adapter.ProviderAdapterSessionRuntime {
  if (!entries.length) return session;
  const add = <T extends { readonly appContext?: Adapter.ProviderAdapterTurnInput["appContext"] }>(
    input: T,
  ) => ({ ...input, appContext: [...entries, ...(input.appContext ?? [])] });
  return {
    ...session,
    startTurn: (input) => {
      if (
        session.driver === "codex" ||
        session.driver === "claudeAgent" ||
        input.message.text.trimStart().startsWith("/")
      )
        return session.startTurn(add(input));
      const prefix = entries.map((entry) => entry.text).join("\n") + "\n\n";
      return session.startTurn({
        ...input,
        message: { ...input.message, text: prefix + input.message.text },
        inlineContextLength: prefix.length + (input.inlineContextLength ?? 0),
      });
    },
    ...(session.resumeTurn && { resumeTurn: (input) => session.resumeTurn!(add(input)) }),
    ...(session.compactThread && {
      compactThread: (input) => {
        const compact = session.compactThread!(add(input));
        // Codex's compact RPC accepts only a thread id. Put the note in its native history first.
        if (session.driver !== "codex" || !session.injectHistory) return compact;
        return session
          .injectHistory({
            providerThread: input.providerThread,
            messages: [],
            context: entries.map((entry) => entry.text).join("\n"),
          })
          .pipe(
            Effect.flatMap((injected) =>
              injected
                ? compact
                : Effect.fail(
                    new Adapter.ProviderAdapterProtocolError({
                      driver: session.driver,
                      detail: "The provider cannot add bot memory before compaction",
                    }),
                  ),
            ),
          );
      },
    }),
  };
}
