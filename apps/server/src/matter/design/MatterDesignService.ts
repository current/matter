import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { setAddonRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as AddonConfigService from "../../bots/AddonConfigService.ts";
import * as ServerConfig from "../../config.ts";
import {
  makeDesignToolOperations,
  type DesignToolOperations,
} from "../../mcp/toolkits/matterDesign/canvasLibraryTools.ts";
import { matterDesignPrimer } from "../../mcp/toolkits/matterDesign/guide.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../../serverActivation.ts";
import { makeCanvasFontService } from "./canvasFonts.ts";
import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { registerMatterDesignTurnContext } from "./canvasTurnContext.ts";
import {
  MATTER_DESIGN_ADDON_ID,
  isDesignCanvasEnabled,
  setDesignCanvasEnabled,
} from "./designCanvasAccess.ts";

/** A run that leaves one of these ends its turn, so its canvas activity is cleared. */
const ENDED_RUN_STATUSES: ReadonlySet<string> = new Set([
  "waiting",
  "completed",
  "interrupted",
  "failed",
  "cancelled",
  "rolled_back",
]);

export class MatterDesignService extends Context.Service<
  MatterDesignService,
  {
    readonly stateDir: string;
    readonly store: ReturnType<typeof makeCanvasLibraryStore>;
    readonly fonts: ReturnType<typeof makeCanvasFontService>;
    /** The design_* tools' logic, shared by both toolkits so review state is one per server. */
    readonly tools: DesignToolOperations;
    /** Whether agents are offered the design tools: only while the add-on is on. */
    readonly agentToolsListed: Effect.Effect<boolean>;
    /** Clears the agent activity a thread's run left on canvases when its turn ends. */
    readonly observe: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/matter/design/MatterDesignService") {}

const make = Effect.gen(function* () {
  const addons = yield* AddonConfigService.AddonConfigService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const store = makeCanvasLibraryStore(stateDir);
  const fonts = makeCanvasFontService({ stateDir });

  // The store, RPCs, tools and turn context read the gate synchronously, so it is kept here.
  setDesignCanvasEnabled(yield* addons.isEnabled(MATTER_DESIGN_ADDON_ID));
  yield* addons.changes.pipe(
    Stream.filter((change) => change.id === MATTER_DESIGN_ADDON_ID),
    Stream.runForEach((change) => Effect.sync(() => setDesignCanvasEnabled(change.enabled))),
    Effect.forkScoped,
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      registerMatterDesignTurnContext(stateDir);
      // Sessions don't pass a thread id here; each session start takes the next example order.
      let sessions = 0;
      setAddonRuntimeInstructions(MATTER_DESIGN_ADDON_ID, () =>
        isDesignCanvasEnabled() ? matterDesignPrimer(String(sessions++)) : "",
      );
    }),
    () =>
      Effect.sync(() => {
        registerMatterDesignTurnContext(null);
        setAddonRuntimeInstructions(MATTER_DESIGN_ADDON_ID, null);
        setDesignCanvasEnabled(false);
      }),
  );

  const observe = (event: OrchestrationV2DomainEvent) =>
    Effect.sync(() => {
      if (event.type !== "run.created" && event.type !== "run.updated") return;
      if (ENDED_RUN_STATUSES.has(event.payload.status)) {
        store.endAgentActivity(event.payload.threadId);
      }
    });

  return MatterDesignService.of({
    stateDir,
    store,
    fonts,
    tools: makeDesignToolOperations({ store, fonts }),
    agentToolsListed: Effect.sync(isDesignCanvasEnabled),
    observe,
  });
});

/** One reference for /ws and /mcp, so layer memoization builds the service once. */
export const layer = Layer.effect(MatterDesignService, make).pipe(
  Layer.provide(AddonConfigService.layer),
);

/** Follows run ends to clear agent activity; clearing writes nothing, so it runs add-on or not. */
export const layerTurnEnds = Layer.effectDiscard(
  Effect.gen(function* () {
    const design = yield* MatterDesignService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, design.observe).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Matter Design stopped following run ends", cause),
        ),
      ),
    );
  }),
);
