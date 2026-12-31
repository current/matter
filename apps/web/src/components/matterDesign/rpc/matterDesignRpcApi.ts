import {
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  CanvasHandoffInput,
  CanvasHandoffPrompt,
} from "@t3tools/contracts/matterDesign/canvasHandoff";
import type {
  CanvasAddFontInput,
  CanvasAssetData,
  CanvasAssetInput,
  CanvasBindChatInput,
  CanvasChatSelectionInput,
  CanvasCommentChangeInput,
  CanvasComponentChangeInput,
  CanvasCopyAssetsInput,
  CanvasCopyAssetsResult,
  CanvasCreateInput,
  CanvasDuplicateInput,
  CanvasEditLayersInput,
  CanvasEditResult,
  CanvasFolder,
  CanvasFontCatalog,
  CanvasImportImageInput,
  CanvasImportProjectTokensInput,
  CanvasImportProjectTokensResult,
  CanvasListInput,
  CanvasListResult,
  CanvasPageChangeInput,
  CanvasPageLayoutInput,
  CanvasResource,
  CanvasResourceUpdateInput,
  CanvasRestoreFramesInput,
  CanvasRestoreTurnInput,
  CanvasSetTokensInput,
  CanvasStreamEvent,
  CanvasSubmitRenderInput,
  CanvasSubmitRenderResult,
  CanvasTurnActivityInput,
  CanvasTurnActivityResult,
  CanvasWork,
  CanvasWorkInput,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  CanvasImportSnapshotInput,
  CanvasImportSnapshotResult,
} from "@t3tools/contracts/matterDesign/previewSnapshot";

import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { matterDesignCommands } from "./matterDesignCommands";

/** Synara's `NativeApi["canvas"]`, scoped to one environment. */
export interface MatterDesignRpcApi {
  readonly onEvent: (listener: (event: CanvasStreamEvent) => void) => () => void;
  readonly list: (input: CanvasListInput) => Promise<CanvasListResult>;
  readonly get: (input: CanvasWorkInput) => Promise<CanvasWork>;
  readonly getAsset: (input: CanvasAssetInput) => Promise<CanvasAssetData>;
  readonly copyAssets: (input: CanvasCopyAssetsInput) => Promise<CanvasCopyAssetsResult>;
  readonly create: (input: CanvasCreateInput) => Promise<CanvasWork>;
  readonly createFolder: (input: CanvasCreateInput) => Promise<CanvasFolder>;
  readonly update: (input: CanvasResourceUpdateInput) => Promise<CanvasResource>;
  readonly duplicate: (input: CanvasDuplicateInput) => Promise<CanvasWork>;
  readonly changePages: (input: CanvasPageChangeInput) => Promise<CanvasWork>;
  readonly bindChat: (input: CanvasBindChatInput) => Promise<CanvasWork>;
  readonly layout: (input: CanvasPageLayoutInput) => Promise<CanvasWork>;
  readonly editLayers: (input: CanvasEditLayersInput) => Promise<CanvasEditResult>;
  readonly restoreFrames: (input: CanvasRestoreFramesInput) => Promise<CanvasWork>;
  readonly changeComments: (input: CanvasCommentChangeInput) => Promise<CanvasWork>;
  readonly importImage: (input: CanvasImportImageInput) => Promise<CanvasWork>;
  readonly fontCatalog: (input?: Record<string, never>) => Promise<CanvasFontCatalog>;
  readonly addFont: (input: CanvasAddFontInput) => Promise<CanvasWork>;
  readonly turnActivity: (input: CanvasTurnActivityInput) => Promise<CanvasTurnActivityResult>;
  readonly restoreTurn: (input: CanvasRestoreTurnInput) => Promise<CanvasWork>;
  readonly submitRender: (input: CanvasSubmitRenderInput) => Promise<CanvasSubmitRenderResult>;
  readonly setChatSelection: (input: CanvasChatSelectionInput) => Promise<void>;
  readonly setTokens: (input: CanvasSetTokensInput) => Promise<CanvasWork>;
  readonly importProjectTokens: (
    input: CanvasImportProjectTokensInput,
  ) => Promise<CanvasImportProjectTokensResult>;
  readonly changeComponents: (input: CanvasComponentChangeInput) => Promise<CanvasWork>;
  readonly handoffPrompt: (input: CanvasHandoffInput) => Promise<CanvasHandoffPrompt>;
  readonly importSnapshot: (
    input: CanvasImportSnapshotInput,
  ) => Promise<CanvasImportSnapshotResult>;
}

type Listener = (event: CanvasStreamEvent) => void;
const listeners = new Map<EnvironmentId, Set<Listener>>();

/** Called by the event bridge for each event of an environment's stream. */
export function emitMatterDesignEvent(environmentId: EnvironmentId, event: CanvasStreamEvent) {
  for (const listener of listeners.get(environmentId) ?? []) listener(event);
}

async function call<I, A, E>(
  environmentId: EnvironmentId,
  command: AtomCommand<{ readonly environmentId: EnvironmentId; readonly input: I }, A, E>,
  input: I,
): Promise<A> {
  // Failures surface as the caller's toast, so the command layer stays quiet about them.
  const result = await runAtomCommand(
    appAtomRegistry,
    command,
    { environmentId, input },
    { reportFailure: false },
  );
  if (result._tag === "Success") return result.value;
  throw squashAtomCommandFailure(result);
}

const apis = new Map<EnvironmentId, MatterDesignRpcApi>();

/** The canvas API of one environment: a canvas belongs to the host that serves it. */
export function matterDesignApiFor(environmentId: EnvironmentId): MatterDesignRpcApi {
  const existing = apis.get(environmentId);
  if (existing) return existing;
  const c = matterDesignCommands;
  const run =
    <I, A, E>(
      command: AtomCommand<{ readonly environmentId: EnvironmentId; readonly input: I }, A, E>,
    ) =>
    (input: I) =>
      call(environmentId, command, input);
  const api: MatterDesignRpcApi = {
    onEvent: (listener) => {
      let set = listeners.get(environmentId);
      if (!set) listeners.set(environmentId, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    list: run(c.list),
    get: run(c.get),
    getAsset: run(c.getAsset),
    copyAssets: run(c.copyAssets),
    create: run(c.create),
    createFolder: run(c.createFolder),
    update: run(c.update),
    duplicate: run(c.duplicate),
    changePages: run(c.changePages),
    bindChat: run(c.bindChat),
    layout: run(c.layout),
    editLayers: run(c.editLayers),
    restoreFrames: run(c.restoreFrames),
    changeComments: run(c.changeComments),
    importImage: run(c.importImage),
    fontCatalog: () => call(environmentId, c.fontCatalog, {}),
    addFont: run(c.addFont),
    turnActivity: run(c.turnActivity),
    restoreTurn: run(c.restoreTurn),
    submitRender: run(c.submitRender),
    setChatSelection: async (input) => {
      await call(environmentId, c.setChatSelection, input);
    },
    setTokens: run(c.setTokens),
    importProjectTokens: run(c.importProjectTokens),
    changeComponents: run(c.changeComponents),
    handoffPrompt: run(c.handoffPrompt),
    importSnapshot: run(c.importSnapshot),
  };
  apis.set(environmentId, api);
  return api;
}
