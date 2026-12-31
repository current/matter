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

/** One environment's Matter Design methods. The Shell's RPC client implements it per environment. */
export interface MatterDesignApi {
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
  readonly fontCatalog: () => Promise<CanvasFontCatalog>;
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

let installed: MatterDesignApi | null = null;

/** The mounted design surface installs its environment's API; `null` uninstalls it. */
export function installMatterDesignApi(api: MatterDesignApi | null): void {
  installed = api;
}

export function ensureMatterDesignApi(): MatterDesignApi {
  if (!installed) throw new Error("Matter Design is not connected to a machine.");
  return installed;
}
