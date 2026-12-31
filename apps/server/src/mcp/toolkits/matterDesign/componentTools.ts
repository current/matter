import { CanvasComponentPropName, CanvasId } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { DesignFrameId, DesignLayerId } from "@t3tools/contracts/matterDesign/designCanvas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";

import * as MatterDesignService from "../../../matter/design/MatterDesignService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { GUIDE_FIRST } from "./guide.ts";

// Same failure and dependencies as the other design tools (tools.ts imports these).
const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    MatterDesignService.MatterDesignService,
    ProjectService.ProjectService,
  ],
};
const Result = Schema.Record(Schema.String, Schema.Unknown);
const PropValue = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,39}$/));

export const ComponentsTool = Tool.make("design_components", {
  ...shared,
  description: `List a work's components: name, variant (a set is several components with one name and different variants, e.g. size=sm|md), text properties with the main's current text, where each main is and how many instances exist. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({ workId: CanvasId }),
  success: Result,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

export const CreateComponentTool = Tool.make("design_create_component", {
  ...shared,
  description: `Make layers you already built into components (each layer stays in place as the main). Then place instances inside insert_html with <x-instance component="Button" props='{"label":"Save","size":"sm"}' style="placement"></x-instance>: props set text properties and pick a variant; edit the main to change every instance, edit an instance's layers to override it. Variants: give each member the same name and a variant ({"size":"sm"}). textProps maps a prop name to an element inside the main whose text it sets; left out, every text element gets one (named after its data-name, else label, text2…). ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    workId: CanvasId,
    pageId: CanvasId,
    components: Schema.Array(
      Schema.Struct({
        frameId: DesignFrameId,
        layerId: DesignLayerId,
        name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
        variant: Schema.optional(Schema.Record(CanvasComponentPropName, PropValue)),
        textProps: Schema.optional(Schema.Record(CanvasComponentPropName, DesignLayerId)),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  }),
  success: Result,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
