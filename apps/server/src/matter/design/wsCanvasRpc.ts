import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { CanvasHandoffInput } from "@t3tools/contracts/matterDesign/canvasHandoff";
import type {
  CanvasAddFontInput,
  CanvasAssetInput,
  CanvasChatSelectionInput,
  CanvasCopyAssetsInput,
  CanvasImportImageInput,
  CanvasImportProjectTokensInput,
  CanvasSetTokensInput,
  CanvasStreamEvent,
  CanvasSubmitRenderInput,
  CanvasTurnActivityInput,
  CanvasWorkInput,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  MATTER_DESIGN_WS_METHODS,
  MatterDesignRpcError,
} from "@t3tools/contracts/matterDesign/matterDesignRpc";
import type { CanvasImportSnapshotInput } from "@t3tools/contracts/matterDesign/previewSnapshot";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { canvasImageAsset } from "./canvasAssets.ts";
import { canvasCommentAsk, type CanvasCommentAsk } from "./canvasCommentAsk.ts";
import { buildDesignHandoff } from "./canvasHandoff.ts";
import { setCanvasChatSelection } from "./canvasChatSelection.ts";
import { scheduleHugFit } from "./canvasFrameHug.ts";
import { importProjectTokens } from "./projectTokens.ts";
import { importPreviewSnapshot } from "./previewSnapshotImport.ts";
import { makeCanvasFontService } from "./canvasFonts.ts";
import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { registerCanvasRenderClient, submitCanvasRender } from "./canvasRenderRequests.ts";
import {
  designCanvasDisabledError,
  isDesignCanvasEnabled,
  onDesignCanvasAccessChange,
} from "./designCanvasAccess.ts";

type CanvasLibraryStore = ReturnType<typeof makeCanvasLibraryStore>;

/** Events a subscriber may fall behind by before its backlog becomes one full invalidation. */
const EVENT_BUFFER = 256;
const FAILED = "Matter Design failed.";

export interface MatterDesignRpcHandlerDeps {
  readonly stateDir: string;
  /** Whether the project a work names exists; a missing one refuses the write. */
  readonly projectExists: (
    projectId: ProjectId,
  ) => Effect.Effect<boolean, { readonly message: string }>;
  /** The folder of the project a work is linked to, for importing its design tokens. */
  readonly projectRoot: (
    projectId: ProjectId,
  ) => Effect.Effect<string | null, { readonly message: string }>;
  /** Sends a comment the user asked the agent about into its chat, running or not. */
  readonly askChat: (ask: CanvasCommentAsk) => Effect.Effect<void, { readonly message: string }>;
}

const isRpcError = Schema.is(MatterDesignRpcError);

const toMatterDesignRpcError = (cause: unknown, fallbackMessage: string) =>
  isRpcError(cause)
    ? cause
    : new MatterDesignRpcError({
        message: cause instanceof Error && cause.message ? cause.message : fallbackMessage,
        cause,
      });

/**
 * Every `matterDesign.*` handler, as one gated unit: each asks the add-on gate before it does
 * any work, and the tests iterate this record, so a method added here is gated by construction.
 */
export function makeMatterDesignRpcHandlers(deps: MatterDesignRpcHandlerDeps) {
  const library = makeCanvasLibraryStore(deps.stateDir);
  const fonts = makeCanvasFontService({ stateDir: deps.stateDir });
  // Read when each request runs, so turning the add-on off applies to the next call.
  const gate = Effect.suspend(() =>
    isDesignCanvasEnabled() ? Effect.void : Effect.fail(designCanvasDisabledError()),
  );
  const attempt = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: (cause) => toMatterDesignRpcError(cause, FAILED) });
  const rpc = <A>(run: () => Promise<A>) => gate.pipe(Effect.andThen(attempt(run)));
  /** A work that names a project is written only while that project exists. */
  const withProject = <A>(projectId: ProjectId | null | undefined, run: () => Promise<A>) =>
    gate.pipe(
      Effect.andThen(
        projectId
          ? deps.projectExists(projectId).pipe(
              Effect.mapError((cause) => toMatterDesignRpcError(cause, FAILED)),
              Effect.flatMap((exists) =>
                exists
                  ? attempt(run)
                  : Effect.fail(new MatterDesignRpcError({ message: "Project not found." })),
              ),
            )
          : attempt(run),
      ),
    );

  const events = Stream.callback<CanvasStreamEvent>(
    (queue) =>
      Effect.gen(function* () {
        const offer = (event: CanvasStreamEvent) => {
          if (Queue.offerUnsafe(queue, event)) return;
          // A subscriber that fell behind gets one full invalidation instead of the backlog.
          // oxlint-disable-next-line effecttsgo/run-effect-inside-effect -- a sync clear inside a plain callback
          Effect.runSync(Queue.clear(queue));
          Queue.offerUnsafe(queue, { type: "changed" });
        };
        // Turning the add-on off silences an open subscription rather than failing it.
        const publish = (event: CanvasStreamEvent) => {
          if (isDesignCanvasEnabled()) offer(event);
        };
        const unsubscribe = library.subscribe(publish);
        // Each live editor window can answer agent screenshot and measure requests.
        const releaseRenderer = registerCanvasRenderClient();
        // Turning it back on repairs whatever changed meanwhile with a full refetch.
        const unwatch = onDesignCanvasAccessChange((enabled) => {
          if (enabled) offer({ type: "changed" });
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            unwatch();
            unsubscribe();
            releaseRenderer();
          }),
        );
        // A fresh subscription repairs changes missed while disconnected.
        publish({ type: "changed" });
      }),
    { bufferSize: EVENT_BUFFER, strategy: "dropping" },
  );

  return {
    [MATTER_DESIGN_WS_METHODS.subscribe]: (_input: unknown) =>
      Stream.unwrap(gate.pipe(Effect.as(events))),
    [MATTER_DESIGN_WS_METHODS.list]: (input: Parameters<CanvasLibraryStore["list"]>[0]) =>
      rpc(() => library.list(input)),
    [MATTER_DESIGN_WS_METHODS.get]: (input: CanvasWorkInput) =>
      rpc(() => library.get(input.workId)),
    [MATTER_DESIGN_WS_METHODS.getAsset]: (input: CanvasAssetInput) =>
      rpc(() => library.getAsset(input.workId, input.assetId)),
    [MATTER_DESIGN_WS_METHODS.copyAssets]: (input: CanvasCopyAssetsInput) =>
      rpc(() => library.copyAssets(input)),
    [MATTER_DESIGN_WS_METHODS.create]: (input: Parameters<CanvasLibraryStore["create"]>[0]) =>
      withProject(input.projectId, () => library.create(input)),
    [MATTER_DESIGN_WS_METHODS.createFolder]: (
      input: Parameters<CanvasLibraryStore["createFolder"]>[0],
    ) => rpc(() => library.createFolder(input)),
    [MATTER_DESIGN_WS_METHODS.update]: (input: Parameters<CanvasLibraryStore["update"]>[0]) =>
      withProject(input.projectId, () => library.update(input)),
    [MATTER_DESIGN_WS_METHODS.duplicate]: (input: Parameters<CanvasLibraryStore["duplicate"]>[0]) =>
      rpc(() => library.duplicate(input)),
    [MATTER_DESIGN_WS_METHODS.changePages]: (
      input: Parameters<CanvasLibraryStore["changePages"]>[0],
    ) => rpc(() => library.changePages(input)),
    [MATTER_DESIGN_WS_METHODS.bindChat]: (input: Parameters<CanvasLibraryStore["bindChat"]>[0]) =>
      rpc(() => library.bindChat(input)),
    [MATTER_DESIGN_WS_METHODS.layout]: (input: Parameters<CanvasLibraryStore["layout"]>[0]) =>
      rpc(async () => {
        const work = await library.layout(input);
        // A new width reflows a hugging frame (new breakpoints too); turning hug on needs its
        // first measurement.
        const reflowed = (input.frames ?? []).filter(
          (patch) =>
            !patch.remove &&
            (patch.width !== undefined ||
              patch.heightMode === "hug" ||
              patch.breakpoints !== undefined),
        );
        scheduleHugFit(library, {
          workId: input.workId,
          pageId: input.pageId,
          frameIds: reflowed.map((patch) => patch.id),
        });
        return work;
      }),
    [MATTER_DESIGN_WS_METHODS.editLayers]: (
      input: Parameters<CanvasLibraryStore["editLayers"]>[0],
    ) =>
      rpc(async () => {
        const result = await library.editLayers(input);
        if (result.frame.heightMode === "hug")
          scheduleHugFit(library, {
            workId: input.workId,
            pageId: input.pageId,
            frameIds: [result.frame.id],
          });
        return {
          work: result.work,
          createdNodeIds: result.createdNodeIds,
          dropped: result.dropped,
        };
      }),
    [MATTER_DESIGN_WS_METHODS.restoreFrames]: (
      input: Parameters<CanvasLibraryStore["restoreFrames"]>[0],
    ) => rpc(() => library.restoreFrames(input)),
    [MATTER_DESIGN_WS_METHODS.changeComments]: (
      input: Parameters<CanvasLibraryStore["changeComments"]>[0],
    ) =>
      rpc(() => library.changeComments(input, { kind: "user" })).pipe(
        Effect.tap((work) => {
          const ask = canvasCommentAsk(work, input);
          return ask === null
            ? Effect.void
            : deps.askChat(ask).pipe(
                Effect.mapError(
                  (cause) =>
                    new MatterDesignRpcError({
                      message: `The comment is saved, but it could not reach the chat: ${cause.message}`,
                      cause,
                    }),
                ),
              );
        }),
      ),
    [MATTER_DESIGN_WS_METHODS.importImage]: (input: CanvasImportImageInput) =>
      rpc(() => library.putAssets(input.workId, [canvasImageAsset(input)])),
    [MATTER_DESIGN_WS_METHODS.fontCatalog]: (_input: unknown) => rpc(() => fonts.catalog()),
    [MATTER_DESIGN_WS_METHODS.addFont]: (input: CanvasAddFontInput) =>
      rpc(async () => library.putAssets(input.workId, await fonts.download(input.family))),
    [MATTER_DESIGN_WS_METHODS.turnActivity]: (input: CanvasTurnActivityInput) =>
      rpc(async () => ({ activities: await library.turnActivity(input.threadId) })),
    [MATTER_DESIGN_WS_METHODS.restoreTurn]: (
      input: Parameters<CanvasLibraryStore["restoreTurn"]>[0],
    ) => rpc(() => library.restoreTurn(input)),
    [MATTER_DESIGN_WS_METHODS.submitRender]: (input: CanvasSubmitRenderInput) =>
      rpc(async () => ({ accepted: submitCanvasRender(input) })),
    [MATTER_DESIGN_WS_METHODS.setTokens]: (input: CanvasSetTokensInput) =>
      rpc(() => library.setTokens(input)),
    [MATTER_DESIGN_WS_METHODS.changeComponents]: (
      input: Parameters<CanvasLibraryStore["changeComponents"]>[0],
    ) => rpc(() => library.changeComponents(input)),
    [MATTER_DESIGN_WS_METHODS.importProjectTokens]: (input: CanvasImportProjectTokensInput) =>
      gate.pipe(
        Effect.andThen(attempt(() => library.get(input.workId))),
        Effect.flatMap((work) =>
          work.projectId
            ? deps
                .projectRoot(work.projectId)
                .pipe(Effect.mapError((cause) => toMatterDesignRpcError(cause, FAILED)))
            : Effect.succeed(null),
        ),
        Effect.flatMap((root) =>
          root
            ? attempt(() => importProjectTokens({ store: library, workId: input.workId, root }))
            : Effect.fail(
                new MatterDesignRpcError({
                  message: "Link this work to a project to import its design tokens.",
                }),
              ),
        ),
      ),
    [MATTER_DESIGN_WS_METHODS.setChatSelection]: (input: CanvasChatSelectionInput) =>
      rpc(async () => {
        setCanvasChatSelection(input);
        return {};
      }),
    [MATTER_DESIGN_WS_METHODS.handoffPrompt]: ({
      screenshotAttached,
      ...target
    }: CanvasHandoffInput) =>
      rpc(async () =>
        buildDesignHandoff(await library.get(target.workId), target, {
          screenshotAttached: screenshotAttached ?? true,
          // oxlint-disable-next-line effecttsgo/global-date -- the code export's header date, in a Promise body.
          now: new Date(),
        }),
      ),
    [MATTER_DESIGN_WS_METHODS.importSnapshot]: (input: CanvasImportSnapshotInput) =>
      rpc(() => importPreviewSnapshot({ store: library, fonts, request: input })),
  };
}
