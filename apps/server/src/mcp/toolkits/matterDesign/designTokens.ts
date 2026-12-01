import type { CanvasSetTokensInput, CanvasWork } from "@t3tools/contracts";
import {
  designTokensCss,
  designTokensTailwindTheme,
  resolveDesignToken,
} from "@t3tools/shared/matterDesign/designCanvasTokens";

import type { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import { canvasTokensHash } from "../../../matter/design/canvasTokens.ts";
import { importProjectTokens } from "../../../matter/design/projectTokens.ts";
import type { DesignCall } from "./canvasLibraryTools.ts";

/** What a design_read_canvas answer says about tokens. */
export const tokenSummary = (work: CanvasWork) => ({
  count: work.tokens?.length ?? 0,
  theme: work.tokenTheme ?? "light",
  hash: canvasTokensHash(work),
  ...((work.tokens?.length ?? 0) > 0
    ? { use: "Style with var(--name); read them with design_get_tokens." }
    : {}),
});

/** The token tools' logic; `makeDesignToolOperations` spreads it in. */
export function makeDesignTokenOperations(store: ReturnType<typeof makeCanvasLibraryStore>) {
  return {
    async getTokens(args: { workId: string; format?: "json" | "css" | "tailwind" | undefined }) {
      const work = await store.get(args.workId);
      const theme = work.tokenTheme ?? "light";
      const hash = canvasTokensHash(work);
      const tokens = work.tokens ?? [];
      if (args.format === "css" || args.format === "tailwind") {
        const body =
          args.format === "css" ? designTokensCss(tokens) : designTokensTailwindTheme(tokens);
        return {
          text: `/* ${work.title}: ${tokens.length} tokens, theme ${theme}, hash ${hash} */\n${body}`,
        };
      }
      return {
        text: JSON.stringify(
          {
            workId: work.id,
            hash,
            theme,
            tokens: tokens.map((token) => {
              const resolved = resolveDesignToken(tokens, token.name, theme);
              return {
                ...token,
                ...(resolved !== null && resolved !== token.value ? { resolved } : {}),
              };
            }),
            ...(tokens.length === 0
              ? {
                  hint: "No tokens yet: import the project's with design_import_project_tokens, or create the brief's with design_set_tokens.",
                }
              : {}),
          },
          null,
          1,
        ),
      };
    },

    async setTokens(args: CanvasSetTokensInput, call: DesignCall) {
      const before = await store.get(args.workId);
      const work = await store.setTokens(args, call.authorize);
      const names = new Set((before.tokens ?? []).map((token) => token.name));
      return {
        workId: work.id,
        hash: canvasTokensHash(work),
        theme: work.tokenTheme ?? "light",
        count: work.tokens?.length ?? 0,
        created: (work.tokens ?? [])
          .filter((token) => !names.has(token.name))
          .map((token) => token.name),
      };
    },

    async importProjectTokens(args: { workId: string }, call: DesignCall) {
      if (!call.workspaceRoot)
        throw new Error("This chat has no project folder to import design tokens from.");
      const { work, report } = await importProjectTokens({
        store,
        workId: args.workId,
        root: call.workspaceRoot,
        authorize: call.authorize,
        signal: call.signal,
      });
      return {
        workId: work.id,
        hash: canvasTokensHash(work),
        count: work.tokens?.length ?? 0,
        ...report,
      };
    },
  };
}
