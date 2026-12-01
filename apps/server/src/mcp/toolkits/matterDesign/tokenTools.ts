import {
  CanvasId,
  CanvasSetTokensInput,
  CanvasTokenTheme,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Prompt, Tool } from "effect/ai";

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

export const GetTokensTool = Tool.make("design_get_tokens", {
  ...shared,
  description: `Read a work's design tokens (colour, font family, font size, spacing, radius, shadow, other): name, kind, light and dark values, what each alias resolves to, and the tokens hash. format "css" gives :root/.dark blocks, "tailwind" a Tailwind v4 @theme stylesheet. When a work has tokens, style layers with var(--name), not literals. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    workId: CanvasId,
    format: Schema.optional(Schema.Literals(["json", "css", "tailwind"])),
  }),
  success: Schema.Struct({ text: Schema.String }),
  toModelOutput: (result) => [Prompt.makePart("text", { text: result.text })],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

export const SetTokensTool = Tool.make("design_set_tokens", {
  ...shared,
  description: `Create, update, rename or delete a work's design tokens in one batch, all or nothing, and set the theme frames render in. Each token is a CSS custom property declared at every frame's root, so layers use var(--name); a value may alias another token with var(--other); dark is its value in the dark theme. set creates (value required) or updates the fields given; rename rewrites var() references in every frame. Starting fresh, create the brief's palette, type and spacing as tokens before the first frame. Returns the new tokens hash. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    workId: CanvasId,
    operations: CanvasSetTokensInput.fields.operations,
    theme: Schema.optional(CanvasTokenTheme),
  }),
  success: Schema.Record(Schema.String, Schema.Unknown),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ImportProjectTokensTool = Tool.make("design_import_project_tokens", {
  ...shared,
  description: `Import this chat's project (its worktree when it has one) design system into a work as tokens, before designing for that product: CSS custom properties on :root, .dark and [data-theme] in globals.css, app.css, index.css and style folders; Tailwind v4 @theme blocks; tailwind.config theme and extend (read as text, never run); DTCG design-tokens.json. Reads the project only, never writes it; creates or updates the work's tokens and reports what it found in which files, or that no design system was found. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({ workId: CanvasId }),
  success: Schema.Record(Schema.String, Schema.Unknown),
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
