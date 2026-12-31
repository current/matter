// oxlint-disable effecttsgo/node-builtin-import -- Temp dirs for the canvas store.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { PreviewTabId } from "@t3tools/contracts/preview";
import {
  PREVIEW_AUTOMATION_SERVER_OPERATIONS,
  type PreviewAutomationRequest,
} from "@t3tools/contracts/previewAutomation";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { makeCanvasFontService } from "../../../matter/design/canvasFonts.ts";
import { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import {
  registerCanvasRenderClient,
  submitCanvasRender,
} from "../../../matter/design/canvasRenderRequests.ts";
import { setDesignCanvasEnabled } from "../../../matter/design/designCanvasAccess.ts";
import * as MatterDesignService from "../../../matter/design/MatterDesignService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import { makeDesignToolOperations } from "./canvasLibraryTools.ts";
import { compareDesignWithBuild, renderDesignForCompare } from "./designCompare.ts";

/** Only the header matters: the server reads the size from SOF0. */
function jpegBase64(width: number, height: number) {
  const bytes = Buffer.alloc(21);
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]).copy(bytes, 0);
  bytes.writeUInt16BE(height, 7);
  bytes.writeUInt16BE(width, 9);
  return bytes.toString("base64");
}

const frame = {
  id: "settings",
  title: "Settings",
  html: "<main><h1>Settings</h1></main>",
  width: 1280,
  height: 800,
  expectedRevision: 0,
};
const args = { workId: "work", pageId: "page-main", frameId: "settings" };

/** A store with one linked frame, served as the design service. */
const designService = (liveUrl: string | null) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      setDesignCanvasEnabled(true);
      const stateDir = await NodeFSP.mkdtemp(
        NodePath.join(NodeOS.tmpdir(), "matter-design-compare-"),
      );
      const store = makeCanvasLibraryStore(stateDir);
      const fonts = makeCanvasFontService({ stateDir });
      await store.create({ id: "work", title: "Work" });
      await store.putFrame({ workId: "work", pageId: "page-main", frame });
      if (liveUrl !== null)
        await store.layout({
          workId: "work",
          pageId: "page-main",
          frames: [{ id: "settings", liveUrl }],
        });
      return MatterDesignService.MatterDesignService.of({
        stateDir,
        store,
        fonts,
        tools: makeDesignToolOperations({ store, fonts }),
        agentToolsListed: Effect.succeed(true),
        observe: () => Effect.void,
      });
    }),
    (service) =>
      Effect.promise(async () => {
        setDesignCanvasEnabled(false);
        await NodeFSP.rm(service.stateDir, { recursive: true, force: true });
      }),
  );

/** An open Matter window that renders every frame as a JPEG of its size. */
const openWindow = (store: MatterDesignService.MatterDesignService["Service"]["store"]) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const release = registerCanvasRenderClient();
      const unsubscribe = store.subscribe((event) => {
        if (event.type !== "render") return;
        queueMicrotask(() =>
          submitCanvasRender({
            requestId: event.requestId,
            result: {
              jpeg: jpegBase64(frame.width, frame.height),
              width: frame.width,
              height: frame.height,
            },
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

const PAGE_PNG = Buffer.from("live page").toString("base64");

/** A connected preview host with one tab on the app; it answers like the desktop does. */
const connectHost = (options: { readonly resize: boolean; readonly tabUrl: string | null }) =>
  Effect.gen(function* () {
    const scope = yield* McpInvocationContext.McpInvocationContext;
    const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
    const connected = yield* Deferred.make<void>();
    const requests: PreviewAutomationRequest[] = [];
    const tabId = PreviewTabId.make("app-tab");
    let url = options.tabUrl;
    const events = yield* broker.connect({
      clientId: "client-1",
      environmentId: scope.environmentId,
      ...(options.resize ? { supportedOperations: [...PREVIEW_AUTOMATION_SERVER_OPERATIONS] } : {}),
    });
    yield* Stream.runForEach(events, (event) => {
      if (event.type === "connected") return Deferred.succeed(connected, undefined);
      const { request } = event;
      requests.push(request);
      const input = request.input as { url?: string; width?: number; height?: number };
      if (request.operation === "navigate" || request.operation === "open") url = input.url ?? url;
      const status = {
        available: true,
        visible: true,
        tabId: url === null ? null : tabId,
        url,
        title: "App",
        loading: false,
      };
      const result =
        request.operation === "resize"
          ? {
              tabId,
              setting: { _tag: "freeform", width: input.width, height: input.height },
              viewport: { width: input.width, height: input.height },
            }
          : request.operation === "snapshot"
            ? {
                url,
                title: "App",
                loading: false,
                visibleText: "",
                accessibilityTree: null,
                consoleEntries: [],
                networkEntries: [],
                actionTimeline: [],
                screenshot: { mimeType: "image/png", data: PAGE_PNG, width: 1280, height: 800 },
              }
            : status;
      return broker.respond({
        clientId: "client-1",
        connectionId: event.connectionId,
        requestId: request.requestId,
        ok: true,
        result,
      });
    }).pipe(Effect.forkScoped);
    yield* Deferred.await(connected);
    return requests;
  });

const withScope = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provideService(McpInvocationContext.McpInvocationContext, {
      environmentId: EnvironmentId.make("environment-1"),
      requestNamespace: "provider-session-1",
      thread: {
        threadId: ThreadId.make("thread-1"),
        providerSessionId: "provider-session-1",
        providerInstanceId: ProviderInstanceId.make("claude"),
      },
      client: undefined,
      capabilities: new Set(["preview"] as const),
      issuedAt: 1,
    }),
    Effect.provide(
      PreviewAutomationBroker.layer.pipe(
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
    Effect.scoped,
  );

/** design_compare as handlers.ts runs it, with the design service given. */
const compare = (
  service: MatterDesignService.MatterDesignService["Service"],
  input: Parameters<typeof compareDesignWithBuild>[0] = args,
) =>
  compareDesignWithBuild(input, (store) =>
    Effect.tryPromise({
      try: (signal) => renderDesignForCompare(store, input, signal),
      catch: (error) =>
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: error instanceof Error ? error.message : String(error),
        }),
    }),
  ).pipe(Effect.provideService(MatterDesignService.MatterDesignService, service));

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

it.effect("returns the design and the live page, opened at the frame's link and width", () =>
  withScope(
    Effect.gen(function* () {
      const service = yield* designService("/settings");
      yield* openWindow(service.store);
      const requests = yield* connectHost({
        resize: true,
        tabUrl: "http://localhost:5173/projects",
      });
      const result = yield* compare(service);
      expect(result.design).toMatchObject({ mimeType: "image/jpeg", width: 1280, height: 800 });
      expect(result.live).toEqual({
        mimeType: "image/png",
        data: PAGE_PNG,
        width: 1280,
        height: 800,
      });
      expect(result.url).toBe("http://localhost:5173/settings");
      expect(result.viewport).toEqual({ width: 1280, height: 800 });
      expect(result.review).toContain("The first image is the design frame");
      expect(requests.map(({ operation, input }) => ({ operation, input }))).toEqual([
        { operation: "status", input: {} },
        { operation: "resize", input: { mode: "freeform", width: 1280, height: 800 } },
        {
          operation: "navigate",
          input: { url: "http://localhost:5173/settings", readiness: "load" },
        },
        { operation: "snapshot", input: {} },
      ]);
    }),
  ),
);

it.effect("captures at the panel's width on a host that cannot resize, and takes url", () =>
  withScope(
    Effect.gen(function* () {
      const service = yield* designService(null);
      yield* openWindow(service.store);
      const requests = yield* connectHost({ resize: false, tabUrl: null });
      const result = yield* compare(service, { ...args, url: "http://localhost:3000/" });
      expect(result.viewport).toBeNull();
      expect(result.url).toBe("http://localhost:3000/");
      expect(requests.map(({ operation }) => operation)).toEqual(["status", "open", "snapshot"]);
    }),
  ),
);

it.effect("explains what is missing: a link, a page to resolve a route on, a window, a host", () =>
  withScope(
    Effect.gen(function* () {
      const unlinked = yield* designService(null);
      yield* openWindow(unlinked.store);
      expect(messageOf(yield* Effect.flip(compare(unlinked)))).toContain(
        "is not linked to a live page",
      );

      const linked = yield* designService("/settings");
      yield* openWindow(linked.store);
      expect(messageOf(yield* Effect.flip(compare(linked)))).toContain("No preview browser");

      yield* connectHost({ resize: true, tabUrl: null });
      expect(messageOf(yield* Effect.flip(compare(linked)))).toContain("is a route");
    }),
  ),
);

it.effect("needs an open Matter window to render the frame", () =>
  withScope(
    Effect.gen(function* () {
      const service = yield* designService("/settings");
      const requests = yield* connectHost({ resize: true, tabUrl: "http://localhost:5173/" });
      expect(messageOf(yield* Effect.flip(compare(service)))).toContain("open Matter window");
      expect(requests).toEqual([]);
    }),
  ),
);
