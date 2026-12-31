import { CanvasId, CanvasSetTokensInput } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Prompt from "effect/ai/Prompt";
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

export const GetTokensTool = Tool.make("design_get_tokens", {
  ...shared,
  description: `Read a work's design tokens (colour, font family, font size, spacing, radius, shadow, other): name, kind, the default value and each mode's (modes such as light, dark, high-contrast; the first is the default), what each alias resolves to in the work's mode, linked libraries, and the tokens hash. format "css" gives :root and [data-mode="…"] blocks, "tailwind" a Tailwind v4 stylesheet, "libraries" the linked token libraries (outdated ones flagged) and the other works whose tokens can be linked. When a work has tokens, style layers with var(--name), not literals. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    workId: CanvasId,
    format: Schema.optional(Schema.Literals(["json", "css", "tailwind", "libraries"])),
  }),
  success: Schema.Struct({ text: Schema.String }),
  toModelOutput: (result) => [Prompt.makePart("text", { text: result.text })],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

export const SetTokensTool = Tool.make("design_set_tokens", {
  ...shared,
  description: `Create, update, rename or delete a work's design tokens in one batch, all or nothing, and set the mode frames render in. Each token is a CSS custom property declared at every frame's root, so layers use var(--name); a value may alias another token with var(--other). value is the default mode's value; modes {"dark": "…"} sets other modes' values (null clears one; dark is shorthand for modes.dark). A work starts with modes light (default) and dark; add_mode, rename_mode, delete_mode and default_mode manage them. theme picks the mode the whole work renders in; frameModes [{frameId, mode}] puts single frames in another mode (a light and a dark version side by side). link_library {workId} links another work's tokens read-only (find them with design_get_tokens format "libraries"), update_library takes its newer version, unlink_library drops it; the work's own token of the same name wins. set creates (value required) or updates the fields given; rename rewrites var() references in every frame. Starting fresh, create the brief's palette, type and spacing as tokens before the first frame. Returns the new tokens hash. ${GUIDE_FIRST}`,
  parameters: Schema.Struct({
    workId: CanvasId,
    operations: CanvasSetTokensInput.fields.operations,
    theme: CanvasSetTokensInput.fields.theme,
    frameModes: CanvasSetTokensInput.fields.frameModes,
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
