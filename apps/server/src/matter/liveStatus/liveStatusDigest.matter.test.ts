import { assert, describe, it } from "@effect/vitest";
import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

import {
  buildLiveStatusDigest,
  LIVE_STATUS_MAX_DIGEST_CHARS,
  LIVE_STATUS_MAX_INPUT_CHARS,
  liveStatusTask,
  sanitizeLiveStatusPhrase,
} from "./liveStatusDigest.ts";

const at = DateTime.makeUnsafe("2026-12-18T12:00:00Z");
const base = {
  id: TurnItemId.make("item:1"),
  threadId: ThreadId.make("thread:1"),
  runId: RunId.make("run:1"),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "running",
  title: null,
  startedAt: at,
  completedAt: null,
  updatedAt: at,
} as const;

describe("liveStatusDigest", () => {
  it("hard-caps digest size at <= 700 chars and strips secrets, code blocks, and stdout", () => {
    const tools: Item[] = [
      {
        ...base,
        id: TurnItemId.make("t1"),
        type: "command_execution",
        input:
          "API_KEY=sk-live-supersecret123456789 curl -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdef1234' https://user:pass@api.example.com/v1/prs?token=ghp_1234567890abcdef123456",
        output: "MASSIVE STDOUT SHOULD NEVER APPEAR IN DIGEST " + "x".repeat(5000),
      },
      {
        ...base,
        id: TurnItemId.make("t2"),
        type: "file_change",
        fileName: "/repo/apps/web/src/components/Drawer.tsx",
        diffStr: "SECRET_FILE_CONTENTS_NEVER_LEAKED " + "y".repeat(5000),
        oldStr: "OLD_SECRET_CODE",
        newStr: "NEW_SECRET_CODE",
      },
      {
        ...base,
        id: TurnItemId.make("t3"),
        type: "command_execution",
        input: `/bin/zsh -lc 'node -e "${"z".repeat(400)}"'`,
      },
      {
        ...base,
        id: TurnItemId.make("t4"),
        type: "dynamic_tool",
        toolName: "mcp__custom__inspectMetrics",
        input: { query: "drawer height jump ".repeat(20) },
        output: "TOOL_OUTPUT_MUST_NOT_APPEAR",
      },
      {
        ...base,
        id: TurnItemId.make("t5"),
        type: "command_execution",
        input: "vp test run apps/web/src/components/Drawer.test.tsx",
      },
    ];

    const digest = buildLiveStatusDigest({
      title: "Fix drawer height jump on iOS when keyboard opens and resizes viewport ".repeat(3),
      lastUserPrompt:
        "Can you check why the drawer jumps with token=ghp_secret1234567890abcdef?\n```ts\nconst giantCode = 'SHOULD_BE_STRIPPED';\n```\nAlso check AKIAIOSFODNN7EXAMPLE.",
      toolItems: tools,
    });

    assert.isNotNull(digest);
    assert.isAtMost(digest.length, LIVE_STATUS_MAX_DIGEST_CHARS);
    assert.notInclude(digest, "sk-live-supersecret");
    assert.notInclude(digest, "eyJhbGci");
    assert.notInclude(digest, "ghp_1234567890");
    assert.notInclude(digest, "ghp_secret");
    assert.notInclude(digest, "AKIAIOSFODNN7EXAMPLE");
    assert.notInclude(digest, "user:pass@");
    assert.notInclude(digest, "MASSIVE STDOUT");
    assert.notInclude(digest, "SECRET_FILE_CONTENTS");
    assert.notInclude(digest, "TOOL_OUTPUT_MUST_NOT_APPEAR");
    assert.notInclude(digest, "SHOULD_BE_STRIPPED");
    // Keeps only the last 4 tool items (t2..t5).
    assert.include(digest, "edit: Drawer.tsx");
    assert.include(digest, "Drawer.test.tsx");
    const task = liveStatusTask(digest);
    assert.isAtMost(task.systemPrompt.length + task.prompt.length, LIVE_STATUS_MAX_INPUT_CHARS);
    assert.isAtMost(task.codexPrompt.length, LIVE_STATUS_MAX_INPUT_CHARS);
    assert.include(task.jsonSchema, '"maxLength":48');
  });

  it("redacts emails, phone numbers, IPv4/IPv6 addresses, and home-directory usernames", () => {
    const tools: Item[] = [
      {
        ...base,
        id: TurnItemId.make("p1"),
        type: "command_execution",
        input: "cat /Users/alice/projects/app.ts /home/bob/config.toml",
      },
      {
        ...base,
        id: TurnItemId.make("p2"),
        type: "command_execution",
        input: "curl http://192.168.1.42:8080/health http://[fe80::1ff:fe23:4567:890a]/ping",
      },
      {
        ...base,
        id: TurnItemId.make("p3"),
        type: "file_change",
        fileName: "/Users/alice",
      },
      {
        ...base,
        id: TurnItemId.make("p4"),
        type: "command_execution",
        input: "echo 2001:0db8:85a3:0000:0000:8a2e:0370:7334 ::ffff:192.0.2.1",
      },
    ];

    const digest = buildLiveStatusDigest({
      title: "Fix login for alice.smith@example.com in /Users/alice/app",
      lastUserPrompt:
        "Reach me at +1 (612) 555-0199 or +44 20 7946 0958 or bob@corp.io about PR #59890 on 10.0.0.5",
      toolItems: tools,
    });

    assert.isNotNull(digest);
    assert.notInclude(digest, "alice.smith@example.com");
    assert.notInclude(digest, "bob@corp.io");
    assert.notInclude(digest, "612");
    assert.notInclude(digest, "555-0199");
    assert.notInclude(digest, "7946");
    assert.notInclude(digest, "192.168.1.42");
    assert.notInclude(digest, "10.0.0.5");
    assert.notInclude(digest, "fe80::1ff");
    assert.notInclude(digest, "2001:0db8");
    assert.notInclude(digest, "192.0.2.1");
    assert.notInclude(digest, "/Users/alice");
    assert.notInclude(digest, "/home/bob");
    assert.notInclude(digest, "edit: alice");
    assert.include(digest, "~/projects/app.ts");
    assert.include(digest, "PR #59890");
  });

  it("redacts unformatted 10-digit phones, sentence-ending IPv4s, and home paths with spaces while keeping non-PII numbers", () => {
    const tools: Item[] = [
      {
        ...base,
        id: TurnItemId.make("e1"),
        type: "command_execution",
        input: String.raw`type C:\Users\Jane Smith\app\index.ts`,
      },
      {
        ...base,
        id: TurnItemId.make("e2"),
        type: "command_execution",
        input: "cat /Users/Jane Smith/app /home/Jane Smith/app",
      },
      {
        ...base,
        id: TurnItemId.make("e3"),
        type: "command_execution",
        input: "git show 2d57d827f49809f18f3c58e71e5f7e65523c14d7",
      },
    ];

    const digest = buildLiveStatusDigest({
      title: "Check 2025550198 and 192.0.2.1.",
      lastUserPrompt:
        "Host 192.0.2.1. failed on localhost:8080 app.ts:1234 PR #59890 count 1234567 call 2025550198",
      toolItems: tools,
    });

    assert.isNotNull(digest);
    assert.notInclude(digest, "2025550198");
    assert.notInclude(digest, "192.0.2.1");
    assert.notInclude(digest, "Jane");
    assert.notInclude(digest, "Smith");
    assert.include(digest, String.raw`~\app\index.ts`);
    assert.include(digest, "~/app ~/app");
    assert.include(digest, "localhost:8080");
    assert.include(digest, "app.ts:1234");
    assert.include(digest, "PR #59890");
    assert.include(digest, "1234567");
    assert.include(digest, "2d57d827f49809f18f3c58e71e5f7e65523c14d7");
  });

  it("keeps full combined Claude and Codex model input strictly <= 700 chars on max-size fixture", () => {
    const tools: Item[] = Array.from({ length: 6 }, (_, index) => ({
      ...base,
      id: TurnItemId.make(`max:${index}`),
      type: "command_execution",
      input: `node scripts/very-long-command-name-${index}.mjs --flag ${"a".repeat(200)}`,
    }));

    const digest = buildLiveStatusDigest({
      title: "Long thread title ".repeat(20),
      lastUserPrompt: "Very detailed user prompt describing a large change ".repeat(20),
      toolItems: tools,
    });

    assert.isNotNull(digest);
    const task = liveStatusTask(digest);
    assert.isAtMost(task.systemPrompt.length + task.prompt.length, 700);
    assert.isAtMost(task.codexPrompt.length, 700);
  });

  it("sanitizes LLM phrases cleanly and rejects generic or noisy output", () => {
    assert.strictEqual(
      sanitizeLiveStatusPhrase({ status: '"Checking PR #59890 contract."' }),
      "Checking PR #59890 contract",
    );
    assert.strictEqual(
      sanitizeLiveStatusPhrase({ transcription: "Status: Audit iOS blur mask!" }),
      "Auditing iOS blur mask",
    );
    assert.strictEqual(
      sanitizeLiveStatusPhrase("Debugging drawer height jump\nExtra explanation"),
      "Debugging drawer height jump",
    );
    assert.isNull(sanitizeLiveStatusPhrase({ status: null }));
    assert.isNull(sanitizeLiveStatusPhrase({ status: "Running command" }));
    assert.isNull(sanitizeLiveStatusPhrase({ status: "Working on the task" }));
    assert.isNull(sanitizeLiveStatusPhrase({ status: "Using tool" }));
    assert.isNull(sanitizeLiveStatusPhrase({ status: "Working" }));
    assert.isNull(sanitizeLiveStatusPhrase({ status: "git status && rg foo" }));
    assert.isNull(
      sanitizeLiveStatusPhrase({
        status: "This is way too many words to ever be shown in a compact live status indicator",
      }),
    );
  });
});
