import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError } from "../auth.ts";
import {
  CanvasAddFontInput,
  CanvasAssetData,
  CanvasAssetInput,
  CanvasBindChatInput,
  CanvasChatSelectionInput,
  CanvasCommentChangeInput,
  CanvasCopyAssetsInput,
  CanvasCopyAssetsResult,
  CanvasCreateInput,
  CanvasDuplicateInput,
  CanvasEditLayersInput,
  CanvasEditResult,
  CanvasFolder,
  CanvasFontCatalog,
  CanvasImportImageInput,
  CanvasListInput,
  CanvasListResult,
  CanvasPageChangeInput,
  CanvasPageLayoutInput,
  CanvasResource,
  CanvasResourceUpdateInput,
  CanvasRestoreFramesInput,
  CanvasRestoreTurnInput,
  CanvasStreamEvent,
  CanvasSubmitRenderInput,
  CanvasSubmitRenderResult,
  CanvasTurnActivityInput,
  CanvasTurnActivityResult,
  CanvasWork,
  CanvasWorkInput,
} from "./canvasLibrary.ts";

/** Wire names of Matter Design (ported from Synara Design, MIT). New wire values, so they say matterDesign. */
export const MATTER_DESIGN_WS_METHODS = {
  subscribe: "matterDesign.subscribe",
  list: "matterDesign.list",
  get: "matterDesign.get",
  getAsset: "matterDesign.getAsset",
  copyAssets: "matterDesign.copyAssets",
  create: "matterDesign.create",
  createFolder: "matterDesign.createFolder",
  update: "matterDesign.update",
  duplicate: "matterDesign.duplicate",
  changePages: "matterDesign.changePages",
  bindChat: "matterDesign.bindChat",
  layout: "matterDesign.layout",
  editLayers: "matterDesign.editLayers",
  restoreFrames: "matterDesign.restoreFrames",
  changeComments: "matterDesign.changeComments",
  importImage: "matterDesign.importImage",
  fontCatalog: "matterDesign.fontCatalog",
  addFont: "matterDesign.addFont",
  turnActivity: "matterDesign.turnActivity",
  restoreTurn: "matterDesign.restoreTurn",
  submitRender: "matterDesign.submitRender",
  setChatSelection: "matterDesign.setChatSelection",
} as const;

/** Every Matter Design refusal: `code` is `DESIGN_CANVAS_DISABLED_CODE` while the add-on is off. */
export class MatterDesignRpcError extends Schema.TaggedError<MatterDesignRpcError>()(
  "MatterDesignRpcError",
  {
    message: Schema.String,
    code: Schema.optional(Schema.String),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {}

const MatterDesignError = Schema.Union([MatterDesignRpcError, EnvironmentAuthorizationError]);

export const MatterDesignSubscribeRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.subscribe, {
  payload: Schema.Struct({}),
  success: CanvasStreamEvent,
  error: MatterDesignError,
  stream: true,
});
export const MatterDesignListRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.list, {
  payload: CanvasListInput,
  success: CanvasListResult,
  error: MatterDesignError,
});
export const MatterDesignGetRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.get, {
  payload: CanvasWorkInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignGetAssetRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.getAsset, {
  payload: CanvasAssetInput,
  success: CanvasAssetData,
  error: MatterDesignError,
});
export const MatterDesignCopyAssetsRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.copyAssets, {
  payload: CanvasCopyAssetsInput,
  success: CanvasCopyAssetsResult,
  error: MatterDesignError,
});
export const MatterDesignCreateRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.create, {
  payload: CanvasCreateInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignCreateFolderRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.createFolder, {
  payload: CanvasCreateInput,
  success: CanvasFolder,
  error: MatterDesignError,
});
export const MatterDesignUpdateRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.update, {
  payload: CanvasResourceUpdateInput,
  success: CanvasResource,
  error: MatterDesignError,
});
export const MatterDesignDuplicateRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.duplicate, {
  payload: CanvasDuplicateInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignChangePagesRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.changePages, {
  payload: CanvasPageChangeInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignBindChatRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.bindChat, {
  payload: CanvasBindChatInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignLayoutRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.layout, {
  payload: CanvasPageLayoutInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignEditLayersRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.editLayers, {
  payload: CanvasEditLayersInput,
  success: CanvasEditResult,
  error: MatterDesignError,
});
export const MatterDesignRestoreFramesRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.restoreFrames, {
  payload: CanvasRestoreFramesInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignChangeCommentsRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.changeComments, {
  payload: CanvasCommentChangeInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignImportImageRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.importImage, {
  payload: CanvasImportImageInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignFontCatalogRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.fontCatalog, {
  payload: Schema.Struct({}),
  success: CanvasFontCatalog,
  error: MatterDesignError,
});
export const MatterDesignAddFontRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.addFont, {
  payload: CanvasAddFontInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignTurnActivityRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.turnActivity, {
  payload: CanvasTurnActivityInput,
  success: CanvasTurnActivityResult,
  error: MatterDesignError,
});
export const MatterDesignRestoreTurnRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.restoreTurn, {
  payload: CanvasRestoreTurnInput,
  success: CanvasWork,
  error: MatterDesignError,
});
export const MatterDesignSubmitRenderRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.submitRender, {
  payload: CanvasSubmitRenderInput,
  success: CanvasSubmitRenderResult,
  error: MatterDesignError,
});
export const MatterDesignSetChatSelectionRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.setChatSelection, {
  payload: CanvasChatSelectionInput,
  success: Schema.Struct({}),
  error: MatterDesignError,
});

/** Spread into `WsRpcGroup` (one line in rpc.ts). */
export const MATTER_DESIGN_RPCS = [
  MatterDesignSubscribeRpc,
  MatterDesignListRpc,
  MatterDesignGetRpc,
  MatterDesignGetAssetRpc,
  MatterDesignCopyAssetsRpc,
  MatterDesignCreateRpc,
  MatterDesignCreateFolderRpc,
  MatterDesignUpdateRpc,
  MatterDesignDuplicateRpc,
  MatterDesignChangePagesRpc,
  MatterDesignBindChatRpc,
  MatterDesignLayoutRpc,
  MatterDesignEditLayersRpc,
  MatterDesignRestoreFramesRpc,
  MatterDesignChangeCommentsRpc,
  MatterDesignImportImageRpc,
  MatterDesignFontCatalogRpc,
  MatterDesignAddFontRpc,
  MatterDesignTurnActivityRpc,
  MatterDesignRestoreTurnRpc,
  MatterDesignSubmitRenderRpc,
  MatterDesignSetChatSelectionRpc,
] as const;
