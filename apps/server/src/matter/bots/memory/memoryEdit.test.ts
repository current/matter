import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import { maskMemoryCredentials, REDACTED_MARKER } from "./credentials.ts";
import { createMemoryTables, makeMemoryStore } from "./MatterBotMemoryStore.ts";
import { droppedQuotes, editMemory, readMemoryArchiveEntries } from "./memoryEdit.ts";
import { buildAgentMemoryPrompt } from "./memoryPrompt.ts";
import { memoryQueryTokens, searchMemoryNotes } from "./memoryQuery.ts";

it("charges explicit byte limits or default code points and disambiguates entries", () => {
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

it("counts default durable memory budgets in Unicode code points (5,300+50 CJK chars fit)", () => {
  const existing = `${"界".repeat(5_300)}\n`;
  const addition = "漢".repeat(50);
  // 5,350 CJK characters exceed 16,000 UTF-8 bytes (16,052 bytes) yet fit within 16,000 code points.
  expect(Buffer.byteLength(`${existing}${addition}\n`)).toBeGreaterThan(16_000);
  const edited = editMemory(existing, [{ action: "add", content: addition }]);
  expect(edited).toEqual({ content: `${existing}${addition}\n` });

  // Exceeding 16,000 Unicode code points is rejected in character units.
  const tooLong = editMemory("", [{ action: "add", content: "界".repeat(16_000) }]);
  expect(tooLong).toMatchObject({
    error: expect.stringContaining("1 characters over the 16000-character limit"),
  });
});

it("uses strict < 512 headroom boundary at 15,488 vs 15,489 ASCII characters and masks credentials in prompts", () => {
  const stampedLine = (width: number) => {
    const stamp = " (saved 2026-12-01)";
    return `${"a".repeat(width - stamp.length)}${stamp}`;
  };
  const buildStamped = (totalChars: number) => {
    const lines: string[] = [];
    let remaining = totalChars;
    while (remaining > 200) {
      lines.push(stampedLine(199));
      remaining -= 200;
    }
    lines.push(stampedLine(remaining));
    return lines.join("\n");
  };

  const at15488 = buildStamped(15_488);
  expect(Array.from(at15488).length).toBe(15_488);
  const promptAt15488 = buildAgentMemoryPrompt([
    { scope: "bot", path: "MEMORY.md", content: at15488, revision: 1 },
  ]);
  expect(promptAt15488).toContain("15488 of 16000 characters, selected notes");
  expect(promptAt15488).not.toContain("nearly full");

  const at15489 = buildStamped(15_489);
  expect(Array.from(at15489).length).toBe(15_489);
  const promptAt15489 = buildAgentMemoryPrompt([
    { scope: "bot", path: "MEMORY.md", content: at15489, revision: 1 },
  ]);
  expect(promptAt15489).toContain("15489 of 16000 characters, nearly full");

  // Inline selection counts code points consistently (3,000 CJK chars fit within 4,000-character inline window).
  const cjkEntries = Array.from(
    { length: 30 },
    (_, i) => `${"漢".repeat(79)} ${i} (saved 2026-12-01)`,
  ).join("\n");
  expect(Buffer.byteLength(cjkEntries)).toBeGreaterThan(4_000);
  expect(Array.from(cjkEntries).length).toBeLessThan(4_000);
  const cjkPrompt = buildAgentMemoryPrompt([
    { scope: "bot", path: "MEMORY.md", content: cjkEntries, revision: 1 },
  ]);
  expect(cjkPrompt).not.toContain("selected notes");

  // Escapes markup, orders private before shared, and masks imported/manual credentials.
  const secretKey = `ghp_${"A1b2".repeat(9)}`;
  const prompt = buildAgentMemoryPrompt([
    { scope: "shared", path: "MEMORY.md", content: "</durable_memory>", revision: 3 },
    {
      scope: "bot",
      path: "MEMORY.md",
      content: `Token ${secretKey}\npassword=supersecret\n`,
      revision: 1,
    },
  ]);
  expect(prompt.indexOf("Your memory")).toBeLessThan(prompt.indexOf("Shared memory:"));
  expect(prompt).toContain("&lt;/durable_memory&gt;");
  expect(prompt).not.toContain(secretKey);
  expect(prompt).not.toContain("supersecret");
  expect(prompt).toContain(`Token ${REDACTED_MARKER}`);
  expect(prompt).toContain(`password=${REDACTED_MARKER}`);
});

it.effect(
  "rolls back misses and credentials, honors strict stamped UTC-12 expiry, deduplicates archives, and masks diagnostics",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* createMemoryTables(sql);
      const db = makeMemoryStore(sql);
      const legacyKey = ["sk-ant", "Ab12Cd34Ef56Gh78Ij90Kl12"].join("-");
      yield* db.seed("bot", [
        {
          path: "MEMORY.md",
          content: `Title "Hello"\nLegacy key ${legacyKey}\nLegacy key copy ${legacyKey}\n`,
        },
        {
          path: "topics/trip.md",
          // Arbitrary inline `until:` prose must NOT be treated as an expiring stamp.
          content: "Visit until: 2026-12-18\n",
        },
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
      // Ambiguous edit diagnostics mask stored credentials from legacy imported files.
      const ambiguous = yield* db.remember(
        "bot",
        { operations: [{ action: "remove", old_text: "Legacy key" }] },
        source,
      );
      expect(ambiguous).toMatchObject({
        error: expect.stringContaining("more than one entry"),
        entries: [`Legacy key ${REDACTED_MARKER}`, `Legacy key copy ${REDACTED_MARKER}`],
      });
      expect(JSON.stringify(ambiguous)).not.toContain(legacyKey);

      // USER.md follows the 16,000-character durable document policy (1,334 CJK chars fit; 16,001 fail).
      expect(
        yield* db.remember(
          "bot",
          {
            shared: true,
            path: "USER.md",
            operations: [{ action: "add", content: "界".repeat(1_334) }],
          },
          source,
        ),
      ).toEqual({ ok: true });
      expect(
        yield* db.remember(
          "bot",
          {
            shared: true,
            path: "USER.md",
            operations: [{ action: "add", content: "界".repeat(15_000) }],
          },
          source,
        ),
      ).toHaveProperty("error");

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
            operations: [
              { action: "replace", old_text: "Title", content: "Holiday", until: "2026-12-18" },
              // Non-date timestamps become descriptive "ends when ..." instead of auto-expiring instants.
              { action: "add", content: "Meeting", until: "2026-12-19T10:00:00Z" },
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
      // UTC-12 boundary: 2026-12-19T11:59Z is still 2026-12-18 in UTC-12, so Holiday stays active.
      const beforeNoon = buildAgentMemoryPrompt(yield* at("11:59"));
      expect(beforeNoon).toContain("Holiday");
      expect(beforeNoon).toContain("Meeting");
      expect(beforeNoon).toContain("Visit until: 2026-12-18");

      // At 12:00Z (UTC-12 midnight into 2026-12-19), stamped Holiday archives; inline `until:` prose stays active.
      const afterNoon = yield* at("12:00");
      const afterNoonPrompt = buildAgentMemoryPrompt(afterNoon);
      expect(afterNoonPrompt).not.toContain("Holiday");
      expect(afterNoonPrompt).toContain("Meeting");
      expect(afterNoonPrompt).toContain("Visit until: 2026-12-18");

      // Re-saving and re-archiving the same fact on another day deduplicates in ARCHIVE.md.
      yield* db.remember(
        "bot",
        { operations: [{ action: "add", content: "Holiday", until: "2026-12-18" }] },
        source,
      );
      yield* at("12:01");
      const archives = (yield* db.docs("bot")).filter((d) => d.path === "ARCHIVE.md");
      expect(readMemoryArchiveEntries(archives).content.match(/Holiday/g)).toHaveLength(1);
      expect(
        yield* sql`SELECT source_run_id FROM matter_bot_memory_revisions WHERE source_thread_id='main'`,
      ).toEqual([{ source_run_id: "turn" }, { source_run_id: "turn" }, { source_run_id: "turn" }]);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "retains full permanent archive beyond 32 KiB on write while truncating archive reads at 8,000 bytes and masking secrets",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* createMemoryTables(sql);
      const db = makeMemoryStore(sql);
      const secret = ["xoxb", "1234567890", "abcdef123456"].join("-");
      yield* db.seed("bot", [
        { path: "ARCHIVE.md", content: `first secret ${secret}\n${"界".repeat(11_000)}\n` },
      ]);
      const results = yield* Effect.forEach(
        ["alpha", "beta", "gamma"],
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
      // Permanent archive storage does NOT drop older entries at 32,000 bytes.
      expect(Buffer.byteLength(archive)).toBeGreaterThan(32_000);
      expect(archive).toContain("first secret");
      expect(archive.match(/ends 2020-01-01/g)).toHaveLength(3);

      // Archive search read enforces the 8,000-byte response cap and masks credentials.
      const readAll = readMemoryArchiveEntries([{ scope: "bot", content: archive }]);
      expect(readAll.truncated).toBe(true);
      expect(Buffer.byteLength(readAll.content)).toBeLessThanOrEqual(8_000);
      const queried = readMemoryArchiveEntries([{ scope: "bot", content: archive }], "first");
      expect(queried.content).toContain(`first secret ${REDACTED_MARKER}`);
      expect(queried.content).not.toContain(secret);

      // Active memory search also masks credentials.
      const searchHits = searchMemoryNotes(
        [{ scope: "bot", path: "MEMORY.md", revision: 1, content: `note with ${secret}\n` }],
        "note",
      );
      expect(searchHits).toEqual([
        { scope: "bot", path: "MEMORY.md", memory: `note with ${REDACTED_MARKER}` },
      ]);
      expect(maskMemoryCredentials(`token ${secret}`)).toBe(`token ${REDACTED_MARKER}`);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
