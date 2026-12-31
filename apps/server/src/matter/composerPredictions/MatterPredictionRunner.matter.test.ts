import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { writeFakeCli } from "@t3tools/provider-testing/fakeCli";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";

import * as ProviderInstanceRegistry from "../../provider/ProviderInstanceRegistry.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as MatterPredictionRunner from "./MatterPredictionRunner.ts";

const instanceId = ProviderInstanceId.make("gateway");
const task = {
  systemPrompt: "Predict the next message.",
  prompt: "USER: add dark mode\nASSISTANT: Done. Default to system?",
  jsonSchema: JSON.stringify({ type: "object" }),
  codexPrompt: "unused",
};

// Like Claude Code under `--setting-sources ""`: no settings file is read, so the only settings are
// the `--settings` argument, and a gateway signing in through `apiKeyHelper` is logged out without it.
const FAKE_CLAUDE = `
import * as NodeFS from "node:fs";
const argv = process.argv.slice(2);
const settingsValue = argv[argv.indexOf("--settings") + 1] ?? "{}";
const settings = JSON.parse(
  settingsValue.startsWith("{") ? settingsValue : NodeFS.readFileSync(settingsValue, "utf8"),
);
const sources = argv.indexOf("--setting-sources");
const userSettings = sources !== -1 && argv[sources + 1] === ""
  ? {}
  : JSON.parse(NodeFS.readFileSync(process.env.CLAUDE_CONFIG_DIR + "/settings.json", "utf8"));
const merged = { ...userSettings, ...settings };
if (merged.disableAllHooks !== true) process.exit(10);
if (merged.apiKeyHelper === undefined || merged.env?.ANTHROPIC_BASE_URL === undefined) {
  process.stderr.write("[claude-code:unrecognized_model] {}\\n");
  process.stdout.write(JSON.stringify({ type: "result", is_error: true, result: "Not logged in · Please run /login" }));
  process.exit(1);
}
process.stdout.write(JSON.stringify({ type: "result", is_error: false, structured_output: { suggestion: "yes" } }));
`;

const runOnGateway = Effect.fn("runOnGateway")(function* (userSettings: Record<string, unknown>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "matter-prediction-runner-" });
  const home = path.join(root, "home");
  yield* fs.makeDirectory(home);
  yield* fs.writeFileString(path.join(home, "settings.json"), JSON.stringify(userSettings));
  const binary = writeFakeCli({
    directory: path.join(root, "bin"),
    name: "claude",
    platform: yield* HostProcess.Platform,
    source: FAKE_CLAUDE,
  });
  const layer = MatterPredictionRunner.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        ServerSettings.ServerSettingsService.layerTest({
          providerInstances: {
            [instanceId]: {
              driver: "claudeAgent",
              enabled: true,
              config: { homePath: home, binaryPath: binary },
            },
          },
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({}),
        Layer.mock(ProviderInstanceRegistry.ProviderInstanceRegistry)({}),
      ),
    ),
  );
  return yield* Effect.gen(function* () {
    const runner = yield* MatterPredictionRunner.MatterPredictionRunner;
    return yield* runner
      .run({
        route: { kind: "claude", instanceId, model: "claude-sonnet-5-5" },
        threadId: ThreadId.make("thread:predict"),
        task,
      })
      .pipe(Effect.result);
  }).pipe(Effect.provide(layer), Effect.orDie);
});

it.layer(NodeServices.layer)("MatterPredictionRunner", (it) => {
  it.effect("signs in with the Claude home's credential settings", () =>
    Effect.gen(function* () {
      const result = yield* runOnGateway({
        apiKeyHelper: "echo key",
        env: { ANTHROPIC_BASE_URL: "https://gateway.invalid" },
        hooks: { Stop: [] },
      });
      assert.deepStrictEqual(Result.getOrNull(result), { suggestion: "yes" });
    }).pipe(Effect.scoped),
  );

  it.effect("says why the CLI failed", () =>
    Effect.gen(function* () {
      const result = yield* runOnGateway({});
      assert.isTrue(Result.isFailure(result));
      if (!Result.isFailure(result)) return;
      assert.strictEqual(result.failure.stage, "exit");
      assert.include(result.failure.message, "Not logged in");
    }).pipe(Effect.scoped),
  );
});
