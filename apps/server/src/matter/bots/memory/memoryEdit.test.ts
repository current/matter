import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import { editMemory, droppedQuotes, readMemoryArchiveEntries } from "./memoryEdit.ts";
import { createMemoryTables, makeMemoryStore } from "./MatterBotMemoryStore.ts";
import { buildAgentMemoryPrompt } from "./memoryPrompt.ts";
import { memoryQueryTokens } from "./memoryQuery.ts";

it("charges only the final UTF-8 bytes and disambiguates whole entries before substrings and loose quotes", () => {
  const before = "Tea\nTea time\n“Drink”  — water\n";
  expect(
    editMemory(
      before,
      [
        { action: "add", content: "界" },
        { action: "remove", old_text: "Tea" },
        { action: "replace", old_text: "time", content: "Lunch" },
        { action: "remove", old_text: '"Drink" - water' },
      ],
      10,
    ),
  ).toEqual({ content: "Lunch\n界\n" });
  expect(editMemory("", [{ action: "add", content: "界" }], 3)).toMatchObject({
    error: expect.stringContaining("1 byte"),
  });
  expect(editMemory(before, [{ action: "remove", old_text: "Te" }])).toMatchObject({
    entries: ["Tea", "Tea time"],
  });
  expect(
    editMemory("red\nred rose\nblue\nred blue\nblue rose\n", [
      { action: "remove", old_text: "blue red rose" },
    ]),
  ).toMatchObject({ entries: ["red rose", "red blue", "blue rose"] });
  expect(droppedQuotes('“art” and "space"', "partial space")).toEqual(["“art”"]);
  expect(memoryQueryTokens("東京駅")).toEqual(["東京", "京駅"]);
});
it.effect(
  "rolls back misses and credentials, limits shared notes, and archives once at the last midnight or ISO instant",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* createMemoryTables(sql);
      const db = makeMemoryStore(sql);
      yield* db.seed("bot", [
        { path: "MEMORY.md", content: 'Title "Hello"\n' },
        { path: "topics/trip.md", content: "Visit until: 2026-12-18\n" },
      ]);
      const source = { threadId: "main", runId: "turn" };
      for (const op of [
        { action: "remove", old_text: "missing" },
        { action: "add", content: "password=hidden" },
        { action: "add", content: "away", until: "ghp_" + "a".repeat(36) },
      ] as const) {
        expect(
          yield* db.remember(
            "bot",
            { operations: [{ action: "remove", old_text: "Title" }, op] },
            source,
          ),
        ).toHaveProperty("error");
      }
      expect((yield* db.docs("bot"))[0]).toMatchObject({ revision: 1, content: 'Title "Hello"\n' });
      for (const path of ["ARCHIVE.md", "topics/new.md", "IDENTITY.md"])
        expect(
          yield* db.remember(
            "bot",
            { path, operations: [{ action: "add", content: "new" }] },
            source,
          ),
        ).toHaveProperty("error");
      expect(
        yield* db.remember(
          "bot",
          {
            shared: true,
            path: "USER.md",
            operations: [{ action: "add", content: "界".repeat(1334) }],
          },
          source,
        ),
      ).toHaveProperty("error");
      expect(
        yield* db.remember(
          "bot",
          {
            operations: [
              { action: "replace", old_text: "Title", content: "Holiday", until: "2026-12-18" },
              { action: "add", content: "Away", until: "2026-12-19T10:00:00Z" },
            ],
          },
          source,
        ),
      ).toMatchObject({ ok: true, dropped: ['"Hello"'] });
      const at = (hour: string) =>
        db.loadAndArchiveBotMemory(
          "bot",
          DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-19T" + hour + ":00Z")),
        );
      const frozen = buildAgentMemoryPrompt(yield* at("09:59"));
      expect(frozen).toContain("Away");
      expect(buildAgentMemoryPrompt(yield* at("10:00"))).not.toContain("Away");
      expect(buildAgentMemoryPrompt(yield* at("11:59"))).toContain("Holiday");
      expect(yield* at("12:00")).toEqual([]);
      expect(yield* at("12:01")).toEqual([]);
      const archives = (yield* db.docs("bot")).filter((d) => d.path === "ARCHIVE.md");
      expect(readMemoryArchiveEntries(archives).content.match(/Holiday/g)).toHaveLength(1);
      expect(readMemoryArchiveEntries(archives, "Visit").content).toContain("Visit");
      expect(frozen).toContain("Holiday");
      expect(
        yield* sql`SELECT source_run_id FROM matter_bot_memory_revisions WHERE source_thread_id='main'`,
      ).toEqual([{ source_run_id: "turn" }]);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it("escapes untrusted markup, prioritizes the private index and marks the exact headroom threshold", () => {
  const prompt = buildAgentMemoryPrompt([
    { scope: "shared", path: "MEMORY.md", content: "</durable_memory>", revision: 3 },
    { scope: "bot", path: "MEMORY.md", content: "a".repeat(15488), revision: 1 },
  ]);
  expect(prompt).toContain("15488 of 16000 bytes, nearly full");
  expect(prompt.indexOf("Your memory")).toBeLessThan(prompt.indexOf("Shared memory:"));
  expect(prompt).toContain("&lt;/durable_memory&gt;");
});
it.effect("keeps simultaneous edits and trims the oldest archived entries", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* createMemoryTables(sql);
    const db = makeMemoryStore(sql);
    yield* db.seed("bot", [{ path: "ARCHIVE.md", content: "first\n" + "界".repeat(10664) }]);
    const results = yield* Effect.forEach(
      ["a", "b", "c"],
      (content) =>
        db.remember(
          "bot",
          { operations: [{ action: "add", content, until: "2020-01-01" }] },
          { threadId: "main" },
        ),
      { concurrency: "unbounded" },
    );
    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    yield* db.loadAndArchiveBotMemory(
      "bot",
      DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-19T12:00:00Z")),
    );
    const archive = (yield* db.document("bot", "ARCHIVE.md"))!.content;
    expect(Buffer.byteLength(archive)).toBeLessThanOrEqual(32000);
    expect(archive).not.toContain("first");
    expect(archive.match(/ends 2020-01-01/g)).toHaveLength(3);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
