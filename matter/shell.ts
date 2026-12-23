import type { Plugin } from "vite-plus";

import { isMatterHighlightsSource, scopeMatterHighlights } from "./highlights";
import { bucketSelectorLists } from "./selectorBuckets";

const CLASSIC_SIDEBAR_PARTS =
  /\/apps\/web\/src\/components\/(?:sidebar\/SidebarProjectScopeMenu|VirtualizedComboboxList)\.tsx$/;

// Loads the Matter shell stylesheet after the app's own CSS, from the web entry, so no upstream
// file imports it. The UI font and composer appearance calls go first in the entry's body (imports
// are hoisted), so saved picks apply before the first render. Tests skip it, like the rebrand.
export function matterShellPlugin(): Plugin[] {
  return [
    {
      name: "matter:shell",
      transform(code, id) {
        if (process.env.VITEST) return null;
        const path = id.split("?")[0] ?? id;
        if (!path.endsWith("/apps/web/src/main.tsx")) return null;
        return {
          code:
            `import { silenceAnimationLaps } from "./lib/matterAnimationLaps";\nsilenceAnimationLaps();\n` +
            `import { startMatterUiFont } from "./matterUiFont";\nstartMatterUiFont();\n` +
            `import { startMatterComposerAppearance } from "./matterComposerAppearance";\nstartMatterComposerAppearance();\n` +
            `import { startMatterPanelAnimations } from "./matterPanelAnimations";\nstartMatterPanelAnimations();\n` +
            `import { startMatterAppIcon } from "./lib/matterAppIcon";\nstartMatterAppIcon();\n` +
            `document.documentElement.dataset.matterNative = "";\n` +
            `if (/mac/i.test(navigator.platform)) document.documentElement.dataset.matterMac = "";\n` +
            `${code}\nimport "../../../matter/shell.css";\nimport "../../../matter/kit-buttons.css";\nimport "../../../matter/ink.css";\n`,
          map: null,
        };
      },
    },
    {
      name: "matter:highlights",
      // Before Tailwind compiles index.css, so it reads upstream's source.
      enforce: "pre",
      transform(code, id) {
        if (process.env.VITEST || !isMatterHighlightsSource(id)) return null;
        return { code: scopeMatterHighlights(code).css, map: null };
      },
    },
    {
      name: "matter:classic-sidebar",
      // Only upstream's sidebar body uses these at start, and builds drop that body. Without this
      // the bundler keeps their list library in the first download for the import's sake.
      apply: "build",
      transform(code, id) {
        if (process.env.VITEST || !CLASSIC_SIDEBAR_PARTS.test(id)) return null;
        return { code, map: null, moduleSideEffects: false };
      },
    },
    {
      name: "matter:selector-buckets",
      // On the minified bundle, so it sees every rule as the browser will.
      apply: "build",
      generateBundle(_options, bundle) {
        if (process.env.VITEST) return;
        for (const file of Object.values(bundle)) {
          if (file.type !== "asset" || !file.fileName.endsWith(".css")) continue;
          if (typeof file.source !== "string") continue;
          file.source = bucketSelectorLists(file.source).css;
        }
      },
    },
  ];
}
