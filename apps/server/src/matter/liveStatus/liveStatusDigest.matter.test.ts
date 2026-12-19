import { assert, describe, it } from "@effect/vitest";
import {
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2TurnItem as Item,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import {
  buildLiveStatusDigest,
  LIVE_STATUS_MAX_DIGEST_CHARS,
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
    assert.isAtMost(task.prompt.length, LIVE_STATUS_MAX_DIGEST_CHARS + 32);
    assert.include(task.jsonSchema, '"maxLength":48');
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
