import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "../auth.ts";
import {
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
} from "./canvasLibrary.ts";
import { CanvasHandoffInput, CanvasHandoffPrompt } from "./canvasHandoff.ts";
import { CanvasImportSnapshotInput, CanvasImportSnapshotResult } from "./previewSnapshot.ts";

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
  setTokens: "matterDesign.setTokens",
  importProjectTokens: "matterDesign.importProjectTokens",
  changeComponents: "matterDesign.changeComponents",
  handoffPrompt: "matterDesign.handoffPrompt",
  importSnapshot: "matterDesign.importSnapshot",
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

const MatterDesignSubscribeRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.subscribe, {
  payload: Schema.Struct({}),
  success: CanvasStreamEvent,
  error: MatterDesignError,
  stream: true,
});
const MatterDesignListRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.list, {
  payload: CanvasListInput,
  success: CanvasListResult,
  error: MatterDesignError,
});
const MatterDesignGetRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.get, {
  payload: CanvasWorkInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignGetAssetRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.getAsset, {
  payload: CanvasAssetInput,
  success: CanvasAssetData,
  error: MatterDesignError,
});
const MatterDesignCopyAssetsRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.copyAssets, {
  payload: CanvasCopyAssetsInput,
  success: CanvasCopyAssetsResult,
  error: MatterDesignError,
});
const MatterDesignCreateRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.create, {
  payload: CanvasCreateInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignCreateFolderRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.createFolder, {
  payload: CanvasCreateInput,
  success: CanvasFolder,
  error: MatterDesignError,
});
const MatterDesignUpdateRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.update, {
  payload: CanvasResourceUpdateInput,
  success: CanvasResource,
  error: MatterDesignError,
});
const MatterDesignDuplicateRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.duplicate, {
  payload: CanvasDuplicateInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignChangePagesRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.changePages, {
  payload: CanvasPageChangeInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignBindChatRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.bindChat, {
  payload: CanvasBindChatInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignLayoutRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.layout, {
  payload: CanvasPageLayoutInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignEditLayersRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.editLayers, {
  payload: CanvasEditLayersInput,
  success: CanvasEditResult,
  error: MatterDesignError,
});
const MatterDesignRestoreFramesRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.restoreFrames, {
  payload: CanvasRestoreFramesInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignChangeCommentsRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.changeComments, {
  payload: CanvasCommentChangeInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignImportImageRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.importImage, {
  payload: CanvasImportImageInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignFontCatalogRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.fontCatalog, {
  payload: Schema.Struct({}),
  success: CanvasFontCatalog,
  error: MatterDesignError,
});
const MatterDesignAddFontRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.addFont, {
  payload: CanvasAddFontInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignTurnActivityRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.turnActivity, {
  payload: CanvasTurnActivityInput,
  success: CanvasTurnActivityResult,
  error: MatterDesignError,
});
const MatterDesignRestoreTurnRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.restoreTurn, {
  payload: CanvasRestoreTurnInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignSubmitRenderRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.submitRender, {
  payload: CanvasSubmitRenderInput,
  success: CanvasSubmitRenderResult,
  error: MatterDesignError,
});
const MatterDesignSetChatSelectionRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.setChatSelection, {
  payload: CanvasChatSelectionInput,
  success: Schema.Struct({}),
  error: MatterDesignError,
});

const MatterDesignSetTokensRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.setTokens, {
  payload: CanvasSetTokensInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignImportProjectTokensRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.importProjectTokens, {
  payload: CanvasImportProjectTokensInput,
  success: CanvasImportProjectTokensResult,
  error: MatterDesignError,
});

const MatterDesignChangeComponentsRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.changeComponents, {
  payload: CanvasComponentChangeInput,
  success: CanvasWork,
  error: MatterDesignError,
});
const MatterDesignHandoffPromptRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.handoffPrompt, {
  payload: CanvasHandoffInput,
  success: CanvasHandoffPrompt,
  error: MatterDesignError,
});
const MatterDesignImportSnapshotRpc = Rpc.make(MATTER_DESIGN_WS_METHODS.importSnapshot, {
  payload: CanvasImportSnapshotInput,
  success: CanvasImportSnapshotResult,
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
  MatterDesignSetTokensRpc,
  MatterDesignImportProjectTokensRpc,
  MatterDesignChangeComponentsRpc,
  MatterDesignHandoffPromptRpc,
  MatterDesignImportSnapshotRpc,
] as const;

const read = AuthOrchestrationReadScope;
const operate = AuthOrchestrationOperateScope;

/** Writes, gated in clients through `CLIENT_GUARDED_RPC_SCOPES`; the server checks every method. */
export const MATTER_DESIGN_GUARDED_RPC_SCOPES = {
  [MATTER_DESIGN_WS_METHODS.copyAssets]: operate,
  [MATTER_DESIGN_WS_METHODS.create]: operate,
  [MATTER_DESIGN_WS_METHODS.createFolder]: operate,
  [MATTER_DESIGN_WS_METHODS.update]: operate,
  [MATTER_DESIGN_WS_METHODS.duplicate]: operate,
  [MATTER_DESIGN_WS_METHODS.changePages]: operate,
  [MATTER_DESIGN_WS_METHODS.bindChat]: operate,
  [MATTER_DESIGN_WS_METHODS.layout]: operate,
  [MATTER_DESIGN_WS_METHODS.editLayers]: operate,
  [MATTER_DESIGN_WS_METHODS.restoreFrames]: operate,
  [MATTER_DESIGN_WS_METHODS.changeComments]: operate,
  [MATTER_DESIGN_WS_METHODS.importImage]: operate,
  [MATTER_DESIGN_WS_METHODS.addFont]: operate,
  [MATTER_DESIGN_WS_METHODS.restoreTurn]: operate,
  [MATTER_DESIGN_WS_METHODS.setTokens]: operate,
  [MATTER_DESIGN_WS_METHODS.changeComponents]: operate,
  // Reads the project's files, but writes what it finds into the work.
  [MATTER_DESIGN_WS_METHODS.importProjectTokens]: operate,
  // Answers feed agents' screenshots and the selection feeds their turns.
  [MATTER_DESIGN_WS_METHODS.submitRender]: operate,
  [MATTER_DESIGN_WS_METHODS.setChatSelection]: operate,
  [MATTER_DESIGN_WS_METHODS.importSnapshot]: operate,
} as const;

export const MATTER_DESIGN_RPC_SCOPES = {
  ...MATTER_DESIGN_GUARDED_RPC_SCOPES,
  [MATTER_DESIGN_WS_METHODS.subscribe]: read,
  [MATTER_DESIGN_WS_METHODS.list]: read,
  [MATTER_DESIGN_WS_METHODS.get]: read,
  [MATTER_DESIGN_WS_METHODS.getAsset]: read,
  [MATTER_DESIGN_WS_METHODS.fontCatalog]: read,
  [MATTER_DESIGN_WS_METHODS.turnActivity]: read,
  [MATTER_DESIGN_WS_METHODS.handoffPrompt]: read,
} as const;
