import type { Plugin } from "vite-plus";

import { isMatterHighlightsSource, scopeMatterHighlights } from "./highlights";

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
            `import { startMatterUiFont } from "./matterUiFont";\nstartMatterUiFont();\n` +
            `import { startMatterComposerAppearance } from "./matterComposerAppearance";\nstartMatterComposerAppearance();\n` +
            `document.documentElement.dataset.matterNative = "";\n` +
            `if (/mac/i.test(navigator.platform)) document.documentElement.dataset.matterMac = "";\n` +
            `${code}\nimport "../../../matter/shell.css";\n`,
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
  ];
}
