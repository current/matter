// oxlint-disable effecttsgo/node-builtin-import -- Temp state and attachment dirs.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasStreamEvent } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../../../config.ts";
import { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import {
  registerCanvasRenderClient,
  submitCanvasRender,
} from "../../../matter/design/canvasRenderRequests.ts";
import { setDesignCanvasEnabled } from "../../../matter/design/designCanvasAccess.ts";
import * as MatterDesignService from "../../../matter/design/MatterDesignService.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as DocumentText from "../../../provider/DocumentText.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as GitVcsDriver from "../../../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { handoffToLinkedChat, handoffToNewThread } from "./designHandoff.ts";

const callerId = ThreadId.make("thread:designer");
const linkedId = ThreadId.make("thread:builder");
const modes = {
  runtimeMode: "full-access",
  interactionMode: "default",
  linkOrigin: undefined,
} as const;

type Sent = ThreadManagement.ThreadManagementSendInput;

/** One temp state dir with a work holding one frame, linked to `chats`, and the services the tool reads. */
const setup = (options: { projectId: ProjectId | null; chats: readonly ThreadId[] }) =>
  Effect.gen(function* () {
    setDesignCanvasEnabled(true);
    const root = yield* Effect.promise(() =>
      NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-design-handoff-")),
    );
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => NodeFSP.rm(root, { recursive: true, force: true })),
    );
    const attachmentsDir = NodePath.join(root, "attachments");
    yield* Effect.promise(() => NodeFSP.mkdir(attachmentsDir));
    const store = makeCanvasLibraryStore(NodePath.join(root, "state"));
    yield* Effect.promise(async () => {
      await store.create({ id: "work", title: "Shop", projectId: options.projectId });
      await store.putFrame({
        workId: "work",
        pageId: "page-main",
        frame: {
          id: "home",
          title: "Home",
          html: "<main><h1>Hello</h1></main>",
          width: 390,
          height: 844,
          expectedRevision: 0,
        },
      });
      for (const threadId of options.chats)
        await store.bindChat({ workId: "work", pageId: "page-main", threadId });
    });
    const sent: Sent[] = [];
    const layer = Layer.mergeAll(
      NodeServices.layer,
      SecureRandom.layerWebCrypto,
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment:design"),
        requestNamespace: "provider:design",
        thread: {
          threadId: callerId,
          providerSessionId: "provider:design",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
        sendToThread: (input) =>
          Effect.sync(() => {
            sent.push(input);
            return {
              delivery: "queued",
              message: { attachments: input.attachments },
            } as unknown as ThreadManagement.ThreadManagementSendResult;
          }),
      }),
      Layer.succeed(MatterDesignService.MatterDesignService, {
        store,
      } as unknown as MatterDesignService.MatterDesignService["Service"]),
      Layer.succeed(ServerConfig.ServerConfig, {
        attachmentsDir,
      } as unknown as ServerConfig.ServerConfig["Service"]),
      Layer.mock(ProjectService.ProjectService)({}),
      Layer.mock(ServerSettings.ServerSettingsService)({}),
      Layer.mock(ThreadLaunch.ThreadLaunchService)({}),
      Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      Layer.mock(DocumentText.DocumentText)({}),
      Layer.mock(GitVcsDriver.GitVcsDriver)({}),
    );
    return { store, sent, layer, attachmentsDir };
  });

/** An open Matter window that answers every render request with a tiny JPEG. */
const openWindow = (store: ReturnType<typeof makeCanvasLibraryStore>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const release = registerCanvasRenderClient();
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0, 10, 0, 20]);
      const unsubscribe = store.subscribe((event: CanvasStreamEvent) => {
        if (event.type !== "render") return;
        queueMicrotask(() =>
          submitCanvasRender({
            requestId: event.requestId,
            result: { jpeg: jpeg.toString("base64"), width: 20, height: 10 },
          }),
        );
      });
      return () => {
        unsubscribe();
        release();
      };
    }),
    (close) => Effect.sync(close),
  );

const target = { workId: "work", pageId: "page-main", frameId: "home" };

describe("design_handoff", () => {
  it.effect("queues the build in the most recent linked chat, with the screenshot attached", () =>
    Effect.gen(function* () {
      const { store, sent, layer, attachmentsDir } = yield* setup({
        projectId: null,
        chats: [linkedId, callerId],
      });
      yield* Effect.promise(() =>
        store.bindChat({ workId: "work", pageId: "page-main", threadId: linkedId }),
      );
      yield* openWindow(store);
      const result = yield* handoffToLinkedChat({ ...target, target: "linked_chat" }).pipe(
        Effect.provide(layer),
      );
      assert.strictEqual(result.threadId, linkedId);
      assert.strictEqual(result.screenshotAttached, true);
      assert.strictEqual(sent.length, 1);
      const message = sent[0]!;
      assert.strictEqual(message.threadId, linkedId);
      assert.strictEqual(message.senderThreadId, callerId);
      assert.strictEqual(message.mode, "queue");
      assert.include(message.text, 'Build this design in code: "Home"');
      assert.include(message.text, "The attached image is the design as drawn");
      assert.strictEqual(message.attachments.length, 1);
      const files = yield* Effect.promise(() =>
        NodeFSP.readdir(attachmentsDir, { recursive: true }),
      );
      assert.strictEqual(files.length, 1);
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(() => setDesignCanvasEnabled(false)))),
  );

  it.effect("sends without an image, and says how to see it, while no window is open", () =>
    Effect.gen(function* () {
      const { sent, layer } = yield* setup({ projectId: null, chats: [linkedId] });
      const result = yield* handoffToLinkedChat({
        ...target,
        target: "linked_chat",
        threadId: linkedId,
      }).pipe(Effect.provide(layer));
      assert.strictEqual(result.screenshotAttached, false);
      assert.deepStrictEqual(sent[0]!.attachments, []);
      assert.include(sent[0]!.text, "No image of the design is attached: call design_screenshot");
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(() => setDesignCanvasEnabled(false)))),
  );

  it.effect("refuses a chat that is not linked to the work, sending nothing", () =>
    Effect.gen(function* () {
      const { sent, layer } = yield* setup({ projectId: null, chats: [linkedId] });
      const exit = yield* handoffToLinkedChat({
        ...target,
        target: "linked_chat",
        threadId: ThreadId.make("thread:stranger"),
      }).pipe(Effect.provide(layer), Effect.exit);
      assert.isTrue(Exit.isFailure(exit));
      if (Exit.isFailure(exit)) assert.include(String(exit.cause), "is not linked to the work");
      assert.strictEqual(sent.length, 0);
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(() => setDesignCanvasEnabled(false)))),
  );

  it.effect("refuses a new thread for a work with no project", () =>
    Effect.gen(function* () {
      const { layer } = yield* setup({ projectId: null, chats: [] });
      const exit = yield* handoffToNewThread({ ...target, target: "new_thread" }, modes).pipe(
        Effect.provide(layer),
        Effect.exit,
      );
      assert.isTrue(Exit.isFailure(exit));
      if (Exit.isFailure(exit)) assert.include(String(exit.cause), "is not linked to a project");
    }).pipe(Effect.scoped, Effect.ensuring(Effect.sync(() => setDesignCanvasEnabled(false)))),
  );

  it.effect("refuses everything while the add-on is off", () =>
    Effect.gen(function* () {
      const { sent, layer } = yield* setup({
        projectId: ProjectId.make("project"),
        chats: [linkedId],
      });
      setDesignCanvasEnabled(false);
      const exit = yield* handoffToLinkedChat({ ...target, target: "linked_chat" }).pipe(
        Effect.provide(layer),
        Effect.exit,
      );
      assert.isTrue(Exit.isFailure(exit));
      if (Exit.isFailure(exit)) assert.include(String(exit.cause), "Matter Design is off");
      assert.strictEqual(sent.length, 0);
    }).pipe(Effect.scoped),
  );
});
