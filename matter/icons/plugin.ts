// oxlint-disable-next-line effecttsgo/node-builtin-import -- Build plugins run before an Effect runtime exists.
import * as NodeFS from "node:fs";
import type { Plugin } from "vite-plus";

import { HUGEICONS } from "./hugeicons";

const VIRTUAL_ID = "\0matter:lucide";
const TITLEBAR_ID = "\0matter:lucide:titlebar";
const CLIENT_SOURCE = /\/(apps\/web\/src|packages\/[^/]+\/src)\//;
const TITLEBAR_IMPORTER = "/apps/web/src/components/sidebar/SidebarChrome.tsx";
// Saved project icons use the full Lucide catalog in a separate, lazy module.
const LAZY_CATALOG_IMPORTER = "/apps/web/src/lib/lucideIconByName.ts";

function iconModule(root: string) {
  const { icons }: { icons: Record<string, { body: string }> } = JSON.parse(
    NodeFS.readFileSync(`${root}/node_modules/@iconify-json/hugeicons/icons.json`, "utf8"),
  );
  const lines = [
    'import { createElement } from "react";',
    `import { createIcon } from ${JSON.stringify(`${import.meta.dirname}/createIcon.ts`)};`,
    'export { createLucideIcon } from "lucide-react";',
  ];
  const bodies = new Map<string, string>();
  for (const [name, glyph] of Object.entries(HUGEICONS)) {
    const rawBody = typeof glyph === "string" ? icons[glyph]?.body : glyph.body;
    if (!rawBody) throw new Error(`Missing Hugeicons glyph for ${name}`);
    const body = rawBody.replace(/\s+fill="none"/g, "");
    let id = bodies.get(body);
    if (!id) {
      id = `svg${bodies.size}`;
      bodies.set(body, id);
      lines.push(`const ${id} = ${JSON.stringify(body)};`);
    }
    lines.push(
      `export const ${name} = /* @__PURE__ */ createIcon(createElement, "${name}", ${id});`,
    );
  }
  return lines.join("\n");
}

export function matterIconsPlugin(): Plugin {
  let root = "";
  return {
    name: "matter:icons",
    enforce: "pre",
    apply: () => !process.env.VITEST,
    configResolved(config) {
      root = config.root;
    },
    resolveId(source, importer) {
      if (source !== "lucide-react" || !importer) return null;
      if (importer === TITLEBAR_ID) return VIRTUAL_ID;
      const path = importer.split("?")[0] ?? importer;
      if (
        path.includes("/node_modules/") ||
        !CLIENT_SOURCE.test(path) ||
        path.endsWith(LAZY_CATALOG_IMPORTER)
      ) {
        return null;
      }
      return path.endsWith(TITLEBAR_IMPORTER) ? TITLEBAR_ID : VIRTUAL_ID;
    },
    load(id) {
      if (id === VIRTUAL_ID) return iconModule(root);
      if (id !== TITLEBAR_ID) return null;
      // Only the titlebar uses browser-style chevrons for history navigation.
      return `export * from "lucide-react";
        export { ChevronLeftIcon as ArrowLeftIcon, ChevronRightIcon as ArrowRightIcon } from "lucide-react";`;
    },
  };
}
