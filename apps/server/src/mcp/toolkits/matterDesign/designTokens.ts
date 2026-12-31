import type {
  CanvasSetTokensInput,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  designTokenModes,
  designTokensCss,
  designTokensTailwindTheme,
  designWorkTokens,
  resolveDesignToken,
} from "@t3tools/shared/matterDesign/designCanvasTokens";

import type { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import { canvasTokensHash } from "../../../matter/design/canvasTokens.ts";
import { importProjectTokens } from "../../../matter/design/projectTokens.ts";
import type { DesignCall } from "./canvasLibraryTools.ts";

/** What a design_read_canvas answer says about tokens. */
export const tokenSummary = (work: CanvasWork) => {
  const count = designWorkTokens(work).length;
  const modes = designTokenModes(work);
  return {
    count,
    theme: activeMode(work),
    modes: modes.map((mode) => mode.id),
    ...(work.tokenLibraries?.length
      ? { libraries: work.tokenLibraries.map((library) => library.title) }
      : {}),
    hash: canvasTokensHash(work),
    ...(count > 0 ? { use: "Style with var(--name); read them with design_get_tokens." } : {}),
  };
};

const activeMode = (work: CanvasWork) => work.tokenTheme ?? designTokenModes(work)[0]!.id;

/** The token tools' logic; `makeDesignToolOperations` spreads it in. */
export function makeDesignTokenOperations(store: ReturnType<typeof makeCanvasLibraryStore>) {
  /** Linked libraries with their update state, and other works offering tokens. */
  const libraries = async (work: CanvasWork) => {
    const offers = new Map<string, { title: string; count: number; hash: string }>();
    for (let offset = 0; ; offset += 100) {
      const page = await store.list({ offset, limit: 100 });
      for (const summary of page.works)
        if (summary.tokenLibrary)
          offers.set(summary.id, { title: summary.title, ...summary.tokenLibrary });
      if (page.works.length < 100 || offset + 100 >= page.total) break;
    }
    const linked = (work.tokenLibraries ?? []).map((library) => {
      const current = offers.get(library.workId);
      return {
        workId: library.workId,
        title: library.title,
        hash: library.hash,
        tokens: library.tokens.length,
        state: !current
          ? "source unavailable"
          : current.hash === library.hash
            ? "current"
            : "outdated: update_library takes the new version",
      };
    });
    const available = [...offers]
      .filter(([id]) => id !== work.id && !linked.some((library) => library.workId === id))
      .slice(0, 30)
      .map(([workId, offer]) => ({ workId, ...offer }));
    return {
      workId: work.id,
      linked,
      available,
      use: 'Link with design_set_tokens operations [{"type":"link_library","workId":"…"}].',
    };
  };
  return {
    async getTokens(args: {
      workId: string;
      format?: "json" | "css" | "tailwind" | "libraries" | undefined;
    }) {
      const work = await store.get(args.workId);
      const theme = activeMode(work);
      const hash = canvasTokensHash(work);
      const tokens = designWorkTokens(work);
      const modes = designTokenModes(work);
      if (args.format === "libraries")
        return { text: JSON.stringify(await libraries(work), null, 1) };
      if (args.format === "css" || args.format === "tailwind") {
        const body =
          args.format === "css"
            ? designTokensCss(tokens, modes)
            : designTokensTailwindTheme(tokens, modes);
        return {
          text: `/* ${work.title}: ${tokens.length} tokens, mode ${theme}, hash ${hash} */\n${body}`,
        };
      }
      const own = new Set((work.tokens ?? []).map((token) => token.name));
      const libraryOf = new Map(
        (work.tokenLibraries ?? []).flatMap((library) =>
          library.tokens.map((token) => [token.name, library.title] as const),
        ),
      );
      return {
        text: JSON.stringify(
          {
            workId: work.id,
            hash,
            theme,
            modes,
            ...(work.tokenLibraries?.length
              ? {
                  libraries: work.tokenLibraries.map(({ workId, title, hash: version }) => ({
                    workId,
                    title,
                    hash: version,
                  })),
                }
              : {}),
            tokens: tokens.map((token) => {
              const resolved = resolveDesignToken(tokens, token.name, theme);
              return {
                ...token,
                ...(resolved !== null && resolved !== token.value ? { resolved } : {}),
                ...(own.has(token.name) ? {} : { library: libraryOf.get(token.name) }),
              };
            }),
            ...(tokens.length === 0
              ? {
                  hint: "No tokens yet: import the project's with design_import_project_tokens, link another work's with design_get_tokens format \"libraries\", or create the brief's with design_set_tokens.",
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
        theme: activeMode(work),
        modes: designTokenModes(work).map((mode) => mode.id),
        count: work.tokens?.length ?? 0,
        ...(work.tokenLibraries?.length
          ? { libraryTokens: designWorkTokens(work).length - (work.tokens?.length ?? 0) }
          : {}),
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
