import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterRoomThreadId } from "@t3tools/contracts/matterBotRooms";
import type { MatterChatArtifactDetail } from "@t3tools/contracts/matterChatArtifacts";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../../../config.ts";
import * as Artifacts from "../../../matter/artifacts/MatterChatArtifacts.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import { McpInvocationContext } from "../../McpInvocationContext.ts";
import { HandlersLayer } from "../../McpToolAccess.ts";
import { liveThreadsLayer } from "../../McpToolAccess.testkit.ts";
import { botSessionAllowsTool, discussionAllows } from "../matterBots/grants.ts";
import { MatterArtifactsToolkit } from "./tools.ts";
import * as Handlers from "./handlers.ts";

const scope = (sessionProfile: "coding" | "bot") =>
  McpInvocationContext.of({
    environmentId: EnvironmentId.make("host"),
    capabilities: new Set(["orchestration"]),
    issuedAt: 0,
    requestNamespace: "artifacts",
    client: undefined,
    thread: {
      threadId: ThreadId.make("alpha"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerSessionId: "test",
      sessionProfile,
    },
  });
it("allows only private chat operations in coding sessions and none in bot sessions", () => {
  const names = Object.keys(MatterArtifactsToolkit.tools).sort();
  expect(names).toEqual([
    "matter_artifact_create",
    "matter_artifact_list",
    "matter_artifact_read",
    "matter_artifact_update",
  ]);
  const discussionScope = {
    ...scope("coding"),
    thread: {
      ...scope("coding").thread!,
      threadId: matterRoomThreadId(
        "22222222-2222-4222-8222-222222222222",
        "11111111-1111-4111-8111-111111111111",
      ),
    },
  };
  for (const name of names) {
    expect(botSessionAllowsTool(scope("coding"), name)).toBe(true);
    expect(botSessionAllowsTool(scope("bot"), name)).toBe(false);
    expect(discussionAllows(discussionScope, null, name)).toBe(false);
  }
});
it.effect("writes, lists and reads the caller's revisions", () =>
  Effect.gen(function* () {
    const toolkit = yield* MatterArtifactsToolkit;
    const services = yield* Effect.context<
      McpInvocationContext | ThreadManagementService | Artifacts.MatterChatArtifacts
    >();
    const call = (
      name: keyof typeof MatterArtifactsToolkit.tools,
      params: Record<string, unknown>,
    ) =>
      toolkit.handle(name, params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result as { artifact: MatterChatArtifactDetail }),
        Effect.provide(services),
        Effect.orDie,
      );
    const { artifact } = yield* call("matter_artifact_create", {
      kind: "doc",
      title: "Plan",
      content: "one",
    });
    expect(artifact.threadId).toBe("alpha");
    expect(artifact).not.toHaveProperty("content");
    yield* call("matter_artifact_update", {
      artifactId: artifact.id,
      title: "Plan",
      content: "two",
      expectedVersion: 1,
    });
    expect(yield* call("matter_artifact_list", {})).toMatchObject({
      artifacts: [{ id: artifact.id, version: 2 }],
    });
    // The chat's card comes from the save itself, whatever the provider made of the tool call.
    const service = yield* Artifacts.MatterChatArtifacts;
    expect(yield* service.listWithTurns("alpha")).toMatchObject([
      { turns: [{ runId: "run:mcp-test", version: 2, title: "Plan", excerpt: "two" }] },
    ]);
    expect(
      yield* call("matter_artifact_read", { artifactId: artifact.id, version: 1 }),
    ).toMatchObject({ artifact: { content: "one" } });

    // A page made from a file is read back without its pictures' bytes, and keeps them when edited.
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const picture = Buffer.concat([
      Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
      Buffer.alloc(600_000, 1),
    ]);
    yield* fs.writeFile(`${dir}/map.png`, picture);
    yield* fs.writeFileString(`${dir}/trip.html`, `<!doctype html><img src="${dir}/map.png">`);
    const made = yield* call("matter_artifact_create", {
      kind: "html",
      title: "Trip",
      path: `${dir}/trip.html`,
    });
    const page = yield* call("matter_artifact_read", { artifactId: made.artifact.id });
    expect(page.artifact.content.length).toBeLessThan(200);
    yield* call("matter_artifact_update", {
      artifactId: made.artifact.id,
      title: "Trip",
      content: `${page.artifact.content}<p>Day 2</p>`,
      expectedVersion: 1,
    });
    expect((yield* service.read("alpha", made.artifact.id)).content).toBe(
      `<!doctype html><img src="data:image/png;base64,${picture.toString("base64")}"><p>Day 2</p>`,
    );
  }).pipe(
    Effect.provide(
      HandlersLayer.layer(Handlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(McpInvocationContext, scope("coding")),
            liveThreadsLayer,
            ServerConfig.layerTest(process.cwd(), { prefix: "matter-artifact-mcp-" }).pipe(
              Layer.provideMerge(NodeServices.layer),
            ),
            Artifacts.layer.pipe(Layer.provide([Sqlite.layerMemory, NodeCrypto.layer])),
          ),
        ),
      ),
    ),
  ),
);
