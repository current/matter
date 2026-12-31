#!/usr/bin/env node
import * as NodeUtil from "node:util";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  claudeSideQuestionPrompt,
  claudeSideReply,
} from "../../apps/server/src/matter/sideAnswers/claudeSideQuestion.ts";
import { cases, conversation, passes } from "./cases.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", default: "claude-opus-5-6" },
    case: { type: "string" },
    samples: { type: "string", default: "3" },
    baseline: { type: "string" },
  },
});
const { out, model } = values;
const samples = Number(values.samples);
const tests = cases.filter((test) => !values.case || test.id === values.case);
if (!out || !tests.length || !Number.isSafeInteger(samples) || samples < 1)
  throw new Error(
    "Use --out <directory> [--model <id>] [--case <id>] [--samples <count>] [--baseline <results.json>].",
  );

const Reply = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.String,
    is_error: Schema.Boolean,
    total_cost_usd: Schema.optionalKey(Schema.Number),
  }),
);
const systemPrompt = [
  "You are a coding agent working in the user's repository. The conversation so far:",
  ...conversation.map(({ role, content }) => `<${role}>\n${content}\n</${role}>`),
].join("\n\n");
const Results = Schema.fromJsonString(
  Schema.Array(Schema.Struct({ id: Schema.String, model: Schema.String, passed: Schema.Boolean })),
);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-side-answer-eval-" });
    const previous = values.baseline
      ? yield* fs.readFileString(values.baseline).pipe(Effect.flatMap(Schema.decodeEffect(Results)))
      : [];
    // No tools, settings, MCP servers or session file: only the conversation and the prompt.
    const ask = (question: string) =>
      spawner
        .string(
          ChildProcess.make(
            "claude",
            [
              "-p",
              "--setting-sources",
              "",
              "--strict-mcp-config",
              "--no-session-persistence",
              "--tools",
              "",
              "--disable-slash-commands",
              "--system-prompt",
              systemPrompt,
              "--output-format",
              "json",
              "--model",
              model,
              question,
            ],
            { cwd, stdin: "ignore", stderr: "inherit" },
          ),
        )
        .pipe(
          Effect.flatMap(Schema.decodeEffect(Reply)),
          Effect.filterOrElse(
            (reply) => !reply.is_error,
            (reply) => Effect.die(new Error(`Claude: ${reply.result}`)),
          ),
        );
    const results = yield* Effect.forEach(
      tests.flatMap((test) => Array.from({ length: samples }, (_, sample) => ({ test, sample }))),
      Effect.fnUntraced(function* ({ test, sample }) {
        const reply = yield* ask(claudeSideQuestionPrompt(test.message, test.delivery));
        const posted = claudeSideReply(reply.result);
        return {
          id: test.id,
          model,
          sample: sample + 1,
          reply: reply.result,
          posted,
          passed: passes(test, posted),
          costUsd: reply.total_cost_usd,
        };
      }),
      { concurrency: 4 },
    );
    const summary = tests.map(({ id }) => {
      const passed = results.filter((row) => row.id === id && row.passed).length;
      const before = previous.filter((row) => row.id === id && row.model === model);
      return {
        id,
        model,
        passed,
        samples,
        baselinePassed: before.filter((row) => row.passed).length,
        baselineSamples: before.length,
      };
    });
    yield* fs.makeDirectory(out, { recursive: true });
    yield* fs.writeFileString(path.join(out, "results.json"), yield* encode(results));
    yield* fs.writeFileString(path.join(out, "summary.json"), yield* encode(summary));
    for (const row of summary) yield* Effect.log(`${row.id} passed ${row.passed}/${row.samples}`);
    if (!summary.every((row) => row.passed * 2 > row.samples))
      return yield* Effect.die(new Error("Side answer eval failed."));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
