import {
  createEnvironmentRpcCommand,
  createEnvironmentSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { subscribe } from "@t3tools/client-runtime/rpc";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DESIGN_CANVAS_DISABLED_CODE,
  type CanvasStreamEvent,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { MATTER_DESIGN_WS_METHODS } from "@t3tools/contracts/matterDesign/matterDesignRpc";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { connectionAtomRuntime } from "../../../connection/runtime";

const M = MATTER_DESIGN_WS_METHODS;
const command = <TTag extends Exclude<(typeof M)[keyof typeof M], typeof M.subscribe>>(tag: TTag) =>
  createEnvironmentRpcCommand(connectionAtomRuntime, { label: `matter-design:${tag}`, tag });

/** One command per Matter Design RPC; reads go through commands too so every call is scoped. */
export const matterDesignCommands = {
  list: command(M.list),
  get: command(M.get),
  getAsset: command(M.getAsset),
  copyAssets: command(M.copyAssets),
  create: command(M.create),
  createFolder: command(M.createFolder),
  update: command(M.update),
  duplicate: command(M.duplicate),
  changePages: command(M.changePages),
  bindChat: command(M.bindChat),
  layout: command(M.layout),
  editLayers: command(M.editLayers),
  restoreFrames: command(M.restoreFrames),
  changeComments: command(M.changeComments),
  importImage: command(M.importImage),
  fontCatalog: command(M.fontCatalog),
  addFont: command(M.addFont),
  turnActivity: command(M.turnActivity),
  restoreTurn: command(M.restoreTurn),
  submitRender: command(M.submitRender),
  setChatSelection: command(M.setChatSelection),
  setTokens: command(M.setTokens),
  importProjectTokens: command(M.importProjectTokens),
  changeComponents: command(M.changeComponents),
  handoffPrompt: command(M.handoffPrompt),
  importSnapshot: command(M.importSnapshot),
};

type EventSink = {
  readonly onEvent: (environmentId: EnvironmentId, event: CanvasStreamEvent) => void;
  /** The host refused the stream; `disabled` when its add-on is off. */
  readonly onRefused: (environmentId: EnvironmentId, disabled: boolean) => void;
};

let sink: EventSink | null = null;
/** The event bridge installs where every stream event goes (`useCanvasLibrary.ts`). */
export function setMatterDesignEventSink(next: EventSink | null) {
  sink = next;
}

const isDisabledRefusal = (cause: Cause.Cause<unknown>) =>
  cause.reasons.some(
    (reason) =>
      reason._tag === "Fail" &&
      typeof reason.error === "object" &&
      reason.error !== null &&
      "code" in reason.error &&
      reason.error.code === DESIGN_CANVAS_DISABLED_CODE,
  );

/**
 * One canvas stream per environment. Each event goes to the sink as it arrives (an atom keeps
 * only the latest value). A host with the add-on off refuses; the stream retries slowly so
 * turning it on there brings the canvas back.
 */
export const matterDesignEvents = createEnvironmentSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "matter-design:events",
  idleTtlMs: 0,
  subscribe: (environmentId: EnvironmentId) =>
    subscribe(
      M.subscribe,
      {},
      {
        onExpectedFailure: (cause) =>
          Effect.sync(() => sink?.onRefused(environmentId, isDisabledRefusal(cause))),
        retryExpectedFailureAfter: "60 seconds",
      },
    ).pipe(Stream.tap((event) => Effect.sync(() => sink?.onEvent(environmentId, event)))),
});
