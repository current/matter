#!/usr/bin/env node
// An eval script, not server code: it writes result files and builds a PNG directly.
// oxlint-disable effecttsgo/node-builtin-import
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeZlib from "node:zlib";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import {
  buildRuntimeInstructions,
  setAddonRuntimeInstructions,
} from "@t3tools/provider-core/server/runtimeInstructions";

import { advertisedJsonSchema } from "../../apps/server/src/mcp/advertisedJsonSchema.ts";
import { summarizeDesignStyles } from "../../apps/server/src/mcp/toolkits/matterDesign/canvasStyleSummary.ts";
import {
  MATTER_DESIGN_GUIDE_TOPICS,
  matterDesignGuideTopic,
  matterDesignPrimer,
} from "../../apps/server/src/mcp/toolkits/matterDesign/guide.ts";
import { loadDesignIconSets } from "../../apps/server/src/mcp/toolkits/matterDesign/designIcons.ts";
import {
  MatterDesignImageToolkit,
  MatterDesignToolkit,
} from "../../apps/server/src/mcp/toolkits/matterDesign/tools.ts";
import {
  CANVAS_CONTEXT_UNTRUSTED,
  canvasLinkedContextLine,
} from "../../apps/server/src/matter/design/canvasTurnContext.ts";
import { makeFakeCanvas, type ToolResult } from "./canvas.ts";
import { cases, type Case } from "./cases.ts";
import { diversity, gradeCase, MAX_MODE_SHARE } from "./direction.ts";
import { passingRun } from "./fixtures.ts";
import { attribute, bareToolName, grade, htmlTags, type Step } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string", multiple: true },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
    effort: { type: "string", default: "medium" },
    "max-steps": { type: "string", default: "80" },
    concurrency: { type: "string", default: "3" },
    "dry-run": { type: "boolean", default: false },
    regrade: { type: "string" },
  },
});
const dryRun = values["dry-run"];
if (!values.out && !dryRun) throw new Error("Use --out <directory> [--model <id>] [--case <id>].");
const models = values.model ?? (values.regrade === undefined ? ["claude-sonnet-5-5"] : []);
const selected = values.case ? cases.filter((entry) => values.case!.includes(entry.id)) : cases;
if (selected.length === 0) throw new Error(`No case matches ${values.case?.join(", ")}.`);

// USD per million tokens, as in mcp-tool-use. Cache writes use the 5-minute rate.
const PRICES: Readonly<Record<string, Usage>> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};
type Usage = { input: number; output: number; cacheWrite: number; cacheRead: number };
const costOf = (model: string, usage: Usage) => {
  const price = PRICES[model];
  if (price === undefined) return 0;
  return (
    (usage.input * price.input +
      usage.output * price.output +
      usage.cacheWrite * price.cacheWrite +
      usage.cacheRead * price.cacheRead) /
    1e6
  );
};

// Claude Code names MCP tools mcp__<server>__<tool>; Matter's tools come from the t3-code server.
const MCP_PREFIX = "mcp__t3-code__";
const sourceTools: ReadonlyArray<Tool.Any> = [
  ...new Map(
    [
      ...Object.values(MatterDesignToolkit.tools),
      ...Object.values(MatterDesignImageToolkit.tools),
    ].map((tool: Tool.Any) => [tool.name, tool]),
  ).values(),
];
const apiTools = sourceTools.map((tool, index) => ({
  name: `${MCP_PREFIX}${tool.name}`,
  description: Tool.getDescription(tool) ?? "",
  input_schema: advertisedJsonSchema(tool),
  // Cache the system prompt and every tool, which all samples share.
  ...(index === sourceTools.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
}));
// The MCP server decodes arguments with each tool's JSON codec and refuses what fails.
const validators = new Map(
  sourceTools.map((tool) => [
    tool.name,
    Schema.decodeUnknownResult(
      Schema.toCodecJson(tool.parametersSchema as Schema.Codec<unknown, unknown>),
    ),
  ]),
);

/**
 * Matter appends an add-on's primer to the session's runtime instructions while it is on. The
 * seed stands for the session (and the guide's for the thread): it only reorders examples.
 */
const systemFor = (seed: string) => {
  setAddonRuntimeInstructions("matter-design", () => matterDesignPrimer(seed));
  return [
    "You are an AI coding agent running in the user's terminal. Use the tools available to you to do what the user asks, and keep the user informed in short messages.",
    buildRuntimeInstructions({ harness: "Claude Code", pullRequestLinking: false }),
  ].join("\n\n");
};
const guideTopicsFor = (seed: string) =>
  Object.fromEntries(
    MATTER_DESIGN_GUIDE_TOPICS.map((topic) => [topic, matterDesignGuideTopic(topic, seed)]),
  );

/** Inline styles outside SVG icons, as the server reads them from a frame's layers. */
const frameStyles = (frame: { readonly style: string; readonly html: ReadonlyArray<string> }) => {
  const styles = [frame.style];
  for (const html of frame.html) {
    let svgDepth = 0;
    for (const tag of htmlTags(html)) {
      if (svgDepth === 0 && !tag.closing) {
        const style = attribute(tag.attributes, "style");
        if (style !== undefined) styles.push(style);
      }
      if (tag.name === "svg" && !tag.empty) svgDepth += tag.closing ? -1 : 1;
    }
  }
  return styles;
};

/** A blank white PNG: the fake canvas does not render. */
const placeholderPng = (() => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(NodeZlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const [width, height] = [144, 90];
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height, 255);
  for (let y = 0; y < height; y++) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", NodeZlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
})();

// design_icons answers from the real bundled sets, loaded once for every sample.
const iconSets = await loadDesignIconSets();

/** One sample's canvas: schema-checked like the MCP server, then answered by the fake canvas. */
const makeAnswer = (seed: string, entry?: Case) => {
  const canvas = makeFakeCanvas({
    guideTopics: guideTopicsFor(seed),
    placeholderPng,
    iconSets,
    styleSummary: (frames) => summarizeDesignStyles(frames.flatMap(frameStyles)),
    ...(entry?.seed === undefined ? {} : { seed: entry.seed }),
  });
  return (tool: string, input: unknown): ToolResult => {
    const validate = validators.get(tool);
    if (validate === undefined)
      return { content: [{ type: "text", text: `Unknown tool ${tool}.` }], isError: true };
    const decoded = validate(input);
    if (Result.isFailure(decoded))
      return {
        content: [{ type: "text", text: `Invalid input: ${decoded.failure.message}` }],
        isError: true,
      };
    return canvas(tool, input);
  };
};

const Block = Schema.StructWithRest(
  Schema.Struct({
    type: Schema.String,
    text: Schema.optional(Schema.String),
    id: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
    input: Schema.optional(Schema.Unknown),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
);
const decodeResponse = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      content: Schema.Array(Block),
      stop_reason: Schema.NullOr(Schema.String),
      usage: Schema.Struct({
        input_tokens: Schema.Number,
        output_tokens: Schema.Number,
        cache_creation_input_tokens: Schema.optional(Schema.NullOr(Schema.Number)),
        cache_read_input_tokens: Schema.optional(Schema.NullOr(Schema.Number)),
      }),
    }),
  ),
);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const StepSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("text"), text: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("call"), tool: Schema.String, input: Schema.Unknown }),
]);
const decodeRecorded = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      model: Schema.String,
      case: Schema.String,
      sample: Schema.Number,
      stop: Schema.String,
      usage: Schema.Struct({
        input: Schema.Number,
        output: Schema.Number,
        cacheWrite: Schema.Number,
        cacheRead: Schema.Number,
      }),
      cost: Schema.Number,
      transcript: Schema.Array(StepSchema),
    }),
  ),
);

const callModel = Effect.fn("evaluateDesignAgent.callModel")(function* (
  apiKey: string,
  body: unknown,
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    // Anthropic answers 529 when it is overloaded; retryTransient already retries 429 and 5xx.
    HttpClient.filterStatus((status) => status !== 529),
    HttpClient.retryTransient({
      retryOn: "errors-and-responses",
      while: (error) =>
        error.reason._tag === "StatusCodeError" && error.reason.response.status === 529,
      schedule: Schedule.exponential("2 seconds").pipe(Schedule.jittered),
      times: 8,
    }),
  );
  const response = yield* HttpClientRequest.post("https://api.anthropic.com/v1/messages").pipe(
    HttpClientRequest.setHeaders({ "x-api-key": apiKey, "anthropic-version": "2023-06-01" }),
    HttpClientRequest.bodyJson(body),
    Effect.flatMap(client.execute),
  );
  const text = yield* response.text;
  if (response.status !== 200)
    return yield* Effect.die(new Error(`Model API ${response.status}: ${text}`));
  return yield* decodeResponse(text);
});

type Message = { readonly role: "user" | "assistant"; readonly content: unknown };

const runSample = Effect.fn("evaluateDesignAgent.sample")(function* (
  apiKey: string,
  model: string,
  entry: Case,
  sample: number,
) {
  const seed = `${entry.id}-${sample}`;
  const system = systemFor(seed);
  const answer = makeAnswer(seed, entry);
  const steps: Array<Step> = [];
  // A seeded canvas is linked to the chat, so the turn carries Matter's hidden canvas context.
  const prompt =
    entry.seed === undefined
      ? entry.prompt
      : [
          "<matter_design_context>",
          canvasLinkedContextLine("work_1", "page_1"),
          CANVAS_CONTEXT_UNTRUSTED,
          "</matter_design_context>",
          "",
          entry.prompt,
        ].join("\n");
  const messages: Array<Message> = [{ role: "user", content: prompt }];
  const usage: Usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  let stop = "max-steps";
  for (let turn = 0; turn < Number(values["max-steps"]); turn++) {
    const response = yield* callModel(apiKey, {
      model,
      max_tokens: 32_000,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: values.effort },
      cache_control: { type: "ephemeral" },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools: apiTools,
      messages,
    });
    usage.input += response.usage.input_tokens;
    usage.output += response.usage.output_tokens;
    usage.cacheWrite += response.usage.cache_creation_input_tokens ?? 0;
    usage.cacheRead += response.usage.cache_read_input_tokens ?? 0;
    messages.push({ role: "assistant", content: response.content });
    const results: Array<unknown> = [];
    for (const block of response.content) {
      if (block.type === "text" && block.text) steps.push({ kind: "text", text: block.text });
      if (block.type !== "tool_use" || block.id === undefined || block.name === undefined) continue;
      const tool = bareToolName(block.name);
      steps.push({ kind: "call", tool, input: block.input });
      const result = answer(tool, block.input);
      results.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: result.content,
        ...(result.isError ? { is_error: true } : {}),
      });
    }
    if (results.length === 0) {
      stop = response.stop_reason ?? "end";
      break;
    }
    const written = steps.filter(
      (step) =>
        step.kind === "call" &&
        (step.tool === "design_put_frame" || step.tool === "design_edit_layers"),
    ).length;
    if (entry.stopAfterWrites !== undefined && written >= entry.stopAfterWrites) {
      stop = "write-cap";
      break;
    }
    messages.push({ role: "user", content: results });
  }
  return { ...gradeCase(entry, steps), stop, usage, cost: costOf(model, usage), transcript: steps };
});

if (dryRun) {
  const answer = makeAnswer("dry-run");
  const lines = [
    `system prompt: ${systemFor("dry-run").length} chars (primer ${matterDesignPrimer("dry-run").length})`,
    `guide topics: ${Object.entries(guideTopicsFor("dry-run"))
      .map(([topic, body]) => `${topic} ${body.length} chars`)
      .join(", ")}`,
    `tools (${apiTools.length}, ${encodeJson(apiTools).length} chars): ${sourceTools.map((tool) => tool.name).join(", ")}`,
    "",
    "Reference run through the fake canvas and the real schemas:",
  ];
  for (const step of passingRun) {
    if (step.kind !== "call") continue;
    const result = answer(step.tool, step.input);
    const summary = result.content
      .map((part) =>
        part.type === "text" ? part.text.slice(0, 160).replace(/\s+/g, " ") : "[image]",
      )
      .join(" ");
    lines.push(`- ${step.tool}: ${result.isError ? "ERROR " : ""}${summary}`);
  }
  const graded = grade(passingRun);
  lines.push("", `Reference grade: ${graded.pass ? "pass" : "FAIL"}`);
  for (const check of graded.checks)
    lines.push(`- ${check.id}: ${check.pass ? "pass" : "FAIL"} (${check.reason})`);
  process.stdout.write(lines.join("\n") + "\n");
} else {
  const outDirectory = values.out!;
  const summary = await Effect.runPromise(
    Effect.gen(function* () {
      NodeFS.mkdirSync(outDirectory, { recursive: true });
      const samples = Number(values.samples);
      // --regrade grades an earlier run's transcripts with the current graders, for free.
      const recorded =
        values.regrade === undefined
          ? undefined
          : NodeFS.readFileSync(values.regrade, "utf8")
              .trim()
              .split("\n")
              .map((line) => decodeRecorded(line))
              .filter((row) => selected.some((entry) => entry.id === row.case))
              .map((row) => ({
                ...row,
                ...gradeCase(
                  selected.find((entry) => entry.id === row.case)!,
                  row.transcript,
                ),
              }));
      // oxlint-disable-next-line t3code/prefer-redacted-config -- the key is read once and passed straight to the provider's request headers
      const apiKey = yield* Config.String("ANTHROPIC_API_KEY").pipe(Config.withDefault(""));
      if (apiKey === "" && recorded === undefined)
        return yield* Effect.die(
          new Error("Set MATTER_EVALS_ANTHROPIC_API_KEY in the repo root .env."),
        );
      const rows =
        recorded ??
        (yield* Effect.forEach(
          models.flatMap((model) =>
            selected.flatMap((entry) =>
              Array.from({ length: samples }, (_, sample) => ({ model, entry, sample })),
            ),
          ),
          ({ model, entry, sample }) =>
            runSample(apiKey, model, entry, sample).pipe(
              Effect.map((result) => ({ model, case: entry.id, sample, ...result })),
              Effect.catchCause((cause) =>
                Effect.succeed({ model, case: entry.id, sample, error: String(cause) }),
              ),
            ),
          { concurrency: Number(values.concurrency) },
        ));
      NodeFS.writeFileSync(
        NodePath.join(outDirectory, "results.ndjson"),
        rows.map((row) => encodeJson(row)).join("\n") + "\n",
      );

      const lines = [
        `primer ${matterDesignPrimer("0").length} chars, ${apiTools.length} tools, ${samples} samples per case, effort ${values.effort}`,
        "",
        "| model | case | kind | samples passed | verdict | checks | cost |",
        "|---|---|---|---|---|---|---|",
      ];
      const graded = rows.flatMap((row) => ("checks" in row ? [row] : []));
      const ranModels = [...new Set(rows.map((row) => row.model))];
      const ranCases = selected.filter((entry) => rows.some((row) => row.case === entry.id));
      for (const model of ranModels) {
        for (const entry of ranCases) {
          const own = rows.filter((row) => row.model === model && row.case === entry.id);
          const done = graded.filter((row) => row.model === model && row.case === entry.id);
          const passed = done.filter((row) => row.pass).length;
          const spread = diversity(done.map((row) => row.fingerprint));
          // A sample that errored counts as failed: half or more failing fails the case. A
          // diversity case also fails when one font or accent hue takes over its samples.
          const verdict =
            own.length - passed < own.length / 2 && (entry.kind !== "diversity" || spread.pass)
              ? "pass"
              : "FAIL";
          const ids = [...new Set(done.flatMap((row) => row.checks.map((check) => check.id)))];
          const perCheck = ids.map(
            (id) =>
              `${id} ${done.filter((row) => row.checks.some((check) => check.id === id && check.pass)).length}/${own.length}`,
          );
          const cost = done.reduce((sum, row) => sum + row.cost, 0);
          lines.push(
            `| ${model} | ${entry.id} | ${entry.kind} | ${passed}/${own.length} | ${verdict} | ${perCheck.join(", ")} | $${cost.toFixed(2)} |`,
          );
        }
      }
      const total = graded.reduce((sum, row) => sum + row.cost, 0);
      lines.push("", `Total cost: $${total.toFixed(2)}`);
      for (const entry of ranCases.filter((entry) => entry.kind === "diversity")) {
        for (const model of ranModels) {
          const done = graded.filter((row) => row.model === model && row.case === entry.id);
          const spread = diversity(done.map((row) => row.fingerprint));
          const share = (metric: { value: string | undefined; share: number; distinct: number }) =>
            `${metric.value ?? "none"} in ${Math.round(metric.share * 100)}% (${metric.distinct} distinct)`;
          lines.push(
            "",
            `## Diversity: ${entry.id} on ${model}`,
            "",
            `- font: ${share(spread.metrics.font)}`,
            `- accent hue: ${share(spread.metrics.hue)}`,
            `- ground: ${share(spread.metrics.ground)}`,
            `- over ${MAX_MODE_SHARE * 100}% of samples: ${spread.flagged.join(", ") || "none"}`,
            "",
            "| sample | fonts | ground | accent | hue |",
            "|---|---|---|---|---|",
            ...done.map(
              (row) =>
                `| ${row.sample} | ${row.fingerprint.fonts.join(", ")} | ${row.fingerprint.ground} | ${row.fingerprint.accent ?? "none"} | ${row.fingerprint.hue} |`,
            ),
          );
        }
      }
      lines.push("", "## Failures", "");
      for (const row of rows) {
        if ("error" in row) {
          lines.push(`- ${row.model} ${row.case} #${row.sample}: did not run: ${row.error}`);
          continue;
        }
        for (const check of row.checks.filter((check) => !check.pass))
          lines.push(`- ${row.model} ${row.case} #${row.sample} ${check.id}: ${check.reason}`);
        if (row.stop !== "end_turn" && row.stop !== "write-cap")
          lines.push(`- ${row.model} ${row.case} #${row.sample}: stopped on ${row.stop}`);
      }
      const report = lines.join("\n") + "\n";
      NodeFS.writeFileSync(NodePath.join(outDirectory, "summary.md"), report);
      return report;
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  );
  process.stdout.write(summary);
}
