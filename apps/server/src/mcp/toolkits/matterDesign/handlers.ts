import { DESIGN_CANVAS_DISABLED_MESSAGE } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isDesignCanvasEnabled } from "../../../matter/design/designCanvasAccess.ts";
import * as MatterDesignService from "../../../matter/design/MatterDesignService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";
import { assertLiveCaller, loadCaller, unavailable } from "../../threadAccess.ts";
import type { DesignCall, DesignToolOperations } from "./canvasLibraryTools.ts";
import { compareDesignWithBuild, renderDesignForCompare } from "./designCompare.ts";
import { loadDesignIconSets, searchDesignIcons } from "./designIcons.ts";
import { handoffToLinkedChat, handoffToNewThread } from "./designHandoff.ts";
import { capturePreviewSnapshot, nextSnapshotKey } from "./previewImport.ts";
import { MatterDesignImageToolkit, MatterDesignToolkit } from "./tools.ts";

const isFailure = Schema.is(OrchestratorMcpFailure);

const toFailure = (error: unknown) =>
  isFailure(error)
    ? error
    : new OrchestratorMcpFailure({
        code: "invalid_request",
        message: error instanceof Error && error.message ? error.message : "Matter Design failed.",
      });

const disabled = () =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message: DESIGN_CANVAS_DISABLED_MESSAGE,
  });

/** The calling thread's identity, run and checkout, plus a recheck for just before a commit. */
const designCall = Effect.gen(function* () {
  if (!isDesignCanvasEnabled()) return yield* disabled();
  const loaded = yield* loadCaller().pipe(Effect.mapError(() => unavailable()));
  const shell = loaded.caller;
  const projects = yield* ProjectService.ProjectService;
  const workspaceRoot =
    shell === undefined
      ? null
      : (shell.worktreePath ??
        (yield* projects.getShell(shell.projectId).pipe(
          Effect.map(
            Option.match({ onNone: () => null, onSome: (project) => project.workspaceRoot }),
          ),
          Effect.orElseSucceed(() => null),
        )));
  const context = yield* Effect.context<Effect.Services<ReturnType<typeof loadCaller>>>();
  // A write commits only while the add-on is on and the caller still owns a live run.
  const recheck = Effect.gen(function* () {
    if (!isDesignCanvasEnabled()) return yield* disabled();
    yield* assertLiveCaller(yield* loadCaller());
  });
  return {
    threadId: shell?.id,
    projectId: shell?.projectId ?? null,
    runId: shell?.activeRunId ?? null,
    workspaceRoot,
    authorize: () => Effect.runPromiseWith(context)(recheck),
  };
});

type Operation<A> = (operations: DesignToolOperations, call: DesignCall) => A | Promise<A>;

const run = Effect.fn("MatterDesign.tool")(function* <A>(operation: Operation<A>) {
  const design = yield* MatterDesignService.MatterDesignService;
  const call = yield* designCall;
  return yield* Effect.tryPromise({
    try: async (signal) =>
      operation(design.tools, {
        ...call,
        signal,
        // A request cancelled while queued must not commit when its turn comes.
        authorize: () => {
          signal.throwIfAborted();
          return call.authorize();
        },
      }),
    catch: toFailure,
  });
});

const json = <A extends object>(operation: Operation<A>) =>
  run(operation).pipe(
    Effect.map((result): Record<string, unknown> => Object.fromEntries(Object.entries(result))),
  );

export const layer = McpToolAccess.toLayer(MatterDesignToolkit, {
  design_guide: McpToolAccess.reads(({ topic }) => run((tools, call) => tools.guide(topic, call))),
  design_list: McpToolAccess.reads((args) => json((tools) => tools.list(args))),
  design_read_canvas: McpToolAccess.reads((args) => json((tools) => tools.readCanvas(args))),
  design_read_layers: McpToolAccess.reads((args) =>
    run((tools, call) => tools.readLayers(args, call)),
  ),
  design_find_layers: McpToolAccess.reads((args) =>
    json((tools, call) => tools.findLayers(args, call)),
  ),
  design_read_code: McpToolAccess.reads((args) => run((tools, call) => tools.readCode(args, call))),
  design_read_styles: McpToolAccess.reads((args) =>
    json((tools, call) => tools.readStyles(args, call)),
  ),
  design_read_selection: McpToolAccess.readsAsCaller(() =>
    json((tools, call) => tools.readSelection(call)),
  ),
  design_font_info: McpToolAccess.reads((args) => json((tools) => tools.fontInfo(args))),
  design_export: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.exportFiles(args, call)),
  ),
  design_list_comments: McpToolAccess.reads((args) => json((tools) => tools.listComments(args))),
  design_icons: McpToolAccess.reads((args) =>
    run(async () => ({ text: searchDesignIcons(await loadDesignIconSets(), args) })),
  ),
  design_create_canvas: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.createCanvas(args, call)),
  ),
  design_open_canvas: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.openCanvas(args, call)),
  ),
  design_get_tokens: McpToolAccess.reads((args) => run((tools) => tools.getTokens(args))),
  design_set_tokens: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.setTokens(args, call)),
  ),
  design_import_project_tokens: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.importProjectTokens(args, call)),
  ),
  design_components: McpToolAccess.reads((args) => json((tools) => tools.listComponents(args))),
  design_create_component: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.createComponents(args, call)),
  ),
  design_create_folder: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.createFolder(args, call)),
  ),
  design_update_canvas: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.updateCanvas(args, call)),
  ),
  design_duplicate_canvas: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.duplicateCanvas(args, call)),
  ),
  design_update_pages: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.updatePages(args, call)),
  ),
  design_put_frame: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.putFrame(args, call)),
  ),
  design_edit_layers: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.editLayers(args, call)),
  ),
  design_update_layout: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.updateLayout(args, call)),
  ),
  design_add_font: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.addFont(args, call)),
  ),
  design_import_asset: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.importAsset(args, call)),
  ),
  design_reply_comment: McpToolAccess.actsAsCaller((args) =>
    json((tools, call) => tools.replyComment(args, call)),
  ),
  design_finish: McpToolAccess.readsAsCaller((args) =>
    json((tools, call) => tools.finish(args, call)),
  ),
  design_handoff: McpToolAccess.either(
    (args) => args.target === "new_thread",
    McpToolAccess.startsThreads(() => ({}), handoffToNewThread, {
      refused: "hand designs off to new threads here",
    }),
    McpToolAccess.writesThreads((args) => [args.threadId], handoffToLinkedChat),
  ),
  // Captured through the agent's own preview tab, then imported like the user's Snapshot.
  design_import_preview: McpToolAccess.actsAsCaller(({ tabId, ...args }) =>
    Effect.gen(function* () {
      if (!isDesignCanvasEnabled()) return yield* disabled();
      const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview").pipe(
        Effect.mapError(toFailure),
      );
      const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
      const snapshot = yield* capturePreviewSnapshot(
        (expression, timeoutMs) =>
          broker
            .invoke({
              scope,
              operation: "evaluate",
              input: { expression, awaitPromise: true },
              ...(tabId === undefined ? {} : { tabId }),
              ...(timeoutMs === undefined ? {} : { timeoutMs }),
            })
            .pipe(Effect.mapError(toFailure)),
        nextSnapshotKey(),
      );
      return yield* json((tools, call) => tools.importPreview(args, snapshot, call));
    }),
  ),
});

export const layerImages = McpToolAccess.toLayer(MatterDesignImageToolkit, {
  design_screenshot: McpToolAccess.reads((args) =>
    run((tools, call) => tools.screenshot(args, call)),
  ),
  design_read_image: McpToolAccess.reads((args) =>
    run((tools, call) => tools.readImage(args, call)),
  ),
  design_compare: McpToolAccess.actsAsCaller((args) =>
    compareDesignWithBuild(args, (store) =>
      run((_tools, call) => renderDesignForCompare(store, args, call.signal)),
    ),
  ),
});

/** Lists the tools only while the add-on is on, so it costs agents no context when off. */
export const toolListCheck =
  (design: Pick<MatterDesignService.MatterDesignService["Service"], "agentToolsListed">) =>
  ({ method }: { readonly method: string }) =>
    method === "tools/list" ? design.agentToolsListed : Effect.succeed(true);
