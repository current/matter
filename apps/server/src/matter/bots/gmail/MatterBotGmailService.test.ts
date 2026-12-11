// @effect-diagnostics globalJsonInEffect:off -- Test the JSON wire format with an in-memory CLI double.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { MatterBot } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as ProcessRunner from "../../../processRunner.ts";
import * as Store from "../MatterBotStore.ts";
import * as Gmail from "./MatterBotGmailService.ts";

it.effect("keeps access per inbox and bot, including when a mailbox is reconnected", () =>
  Effect.gen(function* () {
    const email = "one@example.test",
      other = "two@example.test";
    const calls: string[] = [];
    const deps = Layer.mergeAll(
      Layer.mock(Store.MatterBotStore)({
        get: (id) => Effect.succeed({ id, enabled: true } as MatterBot),
      }),
      Layer.mock(Addons.AddonConfigService)({
        manifests: [],
        isEnabled: () => Effect.succeed(true),
      }),
      FileSystem.layerNoop({ exists: () => Effect.succeed(true) }),
      Layer.mock(ProcessRunner.ProcessRunner)({
        run: ({ stdin }) =>
          Effect.sync(() => {
            const op = JSON.parse(stdin!.split("\n")[0]!.slice("const input = ".length, -1))
              .op as string;
            calls.push(op);
            const result =
              op === "discover"
                ? { emails: [email, other] }
                : op === "search"
                  ? { email, results: [], nextOffset: null }
                  : { status: op === "draft" ? "draft" : "sent" };
            return {
              code: ChildProcessSpawner.ExitCode(0),
              stderr: "",
              stdout: JSON.stringify({
                run: {
                  content: [{ type: "text", text: "matter-gmail:" + JSON.stringify(result) }],
                  error: null,
                },
              }),
              timedOut: false,
              stdoutTruncated: false,
              stderrTruncated: false,
              stdoutInvalidUtf8: false,
              stderrInvalidUtf8: false,
            };
          }),
      }),
    );
    const service = yield* Gmail.make.pipe(Effect.provide(deps));
    const message = { email, to: "recipient@example.test", subject: "Review", text: "For review" };
    const botId = "a";
    yield* service.connect(email);
    yield* service.connect(other);
    expect((yield* Effect.flip(service.search(botId, { email, query: "in:inbox" }))).reason).toBe(
      "forbidden",
    );
    yield* service.access({ email, botId, mode: "read" });
    yield* service.access({ email: other, botId, mode: "send" });
    expect((yield* Effect.flip(service.search(botId, { query: "in:inbox" }))).reason).toBe(
      "invalid_request",
    );
    expect((yield* Effect.flip(service.send(botId, message))).reason).toBe("forbidden");
    expect((yield* Effect.flip(service.draft(botId, message))).reason).toBe("forbidden");
    expect((yield* Effect.flip(service.read("b", { email, threadId: "thread-f:12" }))).reason).toBe(
      "forbidden",
    );
    yield* service.search(botId, { email, query: "in:inbox" });
    yield* service.access({ email, botId, mode: "draft" });
    yield* service.draft(botId, message);
    expect((yield* Effect.flip(service.send(botId, message))).reason).toBe("forbidden");
    yield* service.send(botId, { ...message, email: other });
    yield* service.access({ email: other, botId, mode: "off" });
    expect((yield* Effect.flip(service.send(botId, { ...message, email: other }))).reason).toBe(
      "forbidden",
    );
    yield* service.disconnect(email);
    yield* service.connect(email);
    expect((yield* service.accounts(botId)).accounts).toEqual([]);
    expect(calls).toEqual(["discover", "discover", "search", "draft", "send", "discover"]);
  }).pipe(Effect.provide(Sqlite.layerMemory.pipe(Layer.provideMerge(NodeServices.layer)))),
);
