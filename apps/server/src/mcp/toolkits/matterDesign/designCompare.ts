import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  designCompareViewport,
  resolveDesignFrameLiveUrl,
} from "@t3tools/contracts/matterDesign/designLiveUrl";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { PreviewTabId } from "@t3tools/contracts/preview";
import type {
  PreviewAutomationError,
  PreviewAutomationOperation,
  PreviewAutomationResizeResult,
  PreviewAutomationSnapshot,
  PreviewAutomationStatus,
} from "@t3tools/contracts/previewAutomation";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import { requestCanvasRender } from "../../../matter/design/canvasRenderRequests.ts";
import * as MatterDesignService from "../../../matter/design/MatterDesignService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";

const DESIGN_MAX_SIDE = 1600;

export interface DesignCompareArgs {
  readonly workId: string;
  readonly pageId: string;
  readonly frameId: string;
  readonly url?: string | undefined;
  readonly tabId?: PreviewTabId | undefined;
}

interface CompareImage {
  readonly mimeType: "image/png" | "image/jpeg";
  readonly data: string;
  readonly width: number;
  readonly height: number;
}

export interface DesignRender {
  readonly frame: DesignFrame;
  readonly image: CompareImage;
}

const failure = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** The frame as an open Matter window renders it, at its own size up to the cap. */
export async function renderDesignForCompare(
  store: Pick<ReturnType<typeof makeCanvasLibraryStore>, "get" | "publish">,
  args: Pick<DesignCompareArgs, "workId" | "pageId" | "frameId">,
  signal: AbortSignal,
): Promise<DesignRender> {
  const work = await store.get(args.workId);
  const page = work.pages.find((item) => item.id === args.pageId);
  if (!page) throw new Error("Canvas page not found.");
  const frame = page.frames.find((item) => item.id === args.frameId);
  if (!frame) throw new Error("Canvas view not found.");
  const image = await requestCanvasRender(
    store.publish,
    {
      workId: args.workId,
      pageId: args.pageId,
      frameId: frame.id,
      maxSide: DESIGN_MAX_SIDE,
      format: "jpeg",
    },
    signal,
  );
  return { frame, image };
}

const previewFailure = (error: PreviewAutomationError) =>
  failure(
    error._tag === "PreviewAutomationNoAvailableHostError"
      ? "No preview browser is connected, so the live page cannot be captured. Open Matter (or its server browser), then retry."
      : `The preview could not capture the live page: ${error.message}`,
  );

/**
 * Opens (or navigates) the agent's preview tab on the live page, sizes its viewport like the
 * frame where the host can, and captures it.
 */
const captureLivePage = Effect.fn("MatterDesign.captureLivePage")(function* (input: {
  readonly link: string;
  readonly tabId: PreviewTabId | undefined;
  readonly viewport: { readonly width: number; readonly height: number };
}) {
  const scope = yield* McpInvocationContext.requireThreadMcpCapability("preview").pipe(
    Effect.mapError(() =>
      failure(
        "This chat cannot use the preview browser, so the live page cannot be captured. Compare only works from an agent running inside Matter.",
      ),
    ),
  );
  const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
  const invoke = <A>(
    operation: PreviewAutomationOperation,
    operationInput: object,
    tabId?: PreviewTabId,
  ) =>
    broker
      .invoke<A>({
        scope,
        operation,
        input: operationInput,
        ...(tabId === undefined ? {} : { tabId }),
      })
      .pipe(Effect.mapError(previewFailure));
  const status = yield* invoke<PreviewAutomationStatus>("status", {}, input.tabId);
  const base = status.url ?? status.tabs?.find((tab) => tab.url)?.url ?? null;
  const url = resolveDesignFrameLiveUrl(input.link, base);
  if (url === null)
    return yield* failure(
      `"${input.link}" is a route, and no preview tab shows the running app to resolve it against. Pass a full URL (e.g. http://localhost:5173${input.link}), or open the app with preview_open first.`,
    );
  // Hosts without viewport control still capture, at the panel's own width.
  const resize = (tabId: PreviewTabId | undefined) =>
    invoke<PreviewAutomationResizeResult>(
      "resize",
      { mode: "freeform", ...input.viewport },
      tabId,
    ).pipe(Effect.option);
  // Like preview_navigate, the agent's current tab unless it named one, sized before it loads.
  let resized: Option.Option<PreviewAutomationResizeResult>;
  let tabId: PreviewTabId | null;
  if (status.tabId === null) {
    tabId = (yield* invoke<PreviewAutomationStatus>("open", { url })).tabId;
    if (tabId === null) return yield* failure("The preview opened no tab for the live page.");
    resized = yield* resize(tabId);
  } else {
    resized = yield* resize(input.tabId);
    const navigated = yield* invoke<PreviewAutomationStatus>(
      "navigate",
      { url, readiness: "load" },
      input.tabId,
    );
    tabId = navigated.tabId ?? status.tabId;
  }
  const snapshot = yield* invoke<PreviewAutomationSnapshot>("snapshot", {}, tabId);
  if (snapshot.screenshot.mimeType !== "image/png" || !snapshot.screenshot.data)
    return yield* failure("The preview returned no image of the live page.");
  return {
    url: snapshot.url,
    tabId,
    viewport: Option.match(resized, {
      onNone: () => null,
      onSome: (result) => result.viewport ?? null,
    }),
    image: {
      mimeType: "image/png" as const,
      data: snapshot.screenshot.data,
      width: snapshot.screenshot.width,
      height: snapshot.screenshot.height,
    },
  };
});

/**
 * design_compare: the frame rendered by an open window, then the live page it is linked to (or
 * `url`) in the agent's preview tab, both as images.
 */
export const compareDesignWithBuild = Effect.fn("MatterDesign.compare")(function* <E, R>(
  args: DesignCompareArgs,
  render: (
    store: MatterDesignService.MatterDesignService["Service"]["store"],
  ) => Effect.Effect<DesignRender, E, R>,
) {
  const { store } = yield* MatterDesignService.MatterDesignService;
  const design = yield* render(store);
  const link = args.url ?? design.frame.liveUrl;
  if (link === undefined)
    return yield* failure(
      `Frame ${design.frame.id} is not linked to a live page. Pass url, or link it with design_update_layout's liveUrl.`,
    );
  const live = yield* captureLivePage({
    link,
    tabId: args.tabId,
    viewport: designCompareViewport(design.frame),
  });
  const hugs = design.frame.heightMode === "hug";
  return {
    workId: args.workId,
    pageId: args.pageId,
    frameId: design.frame.id,
    title: design.frame.title,
    frameSize: { width: design.frame.width, height: design.frame.height },
    url: live.url,
    tabId: live.tabId,
    viewport: live.viewport,
    review: `The first image is the design frame (${design.frame.width}×${design.frame.height}), the second the live page at ${live.url}${live.viewport ? ` in a ${live.viewport.width}×${live.viewport.height} viewport` : ""}${hugs ? "; the frame is the whole page, the capture its first screen" : ""}. Compare layout, spacing, type, colour, icons and copy, then fix the build where it differs from the design.`,
    design: design.image,
    live: live.image,
  };
});
