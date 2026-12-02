import { expect, it, vi } from "vite-plus/test";

import { highlightCommand } from "./highlights";

vi.mock("react-native-nitro-modules", async () => {
  const { createWasmHighlightsModule } = await import("./highlights.testing");
  const highlights = createWasmHighlightsModule();
  return { NitroModules: { hasHybridObject: () => true, createHybridObject: () => highlights } };
});

it.each(["light", "dark"] as const)(
  "draws a package scope's @ in its name's colour (%s)",
  (scheme) => {
    const [line = []] = highlightCommand("pnpm --filter @t3tools/web build", "shellscript", scheme);
    const at = line.findIndex((token) => token.content === "@");

    expect(at).toBeGreaterThan(0);
    expect(line[at]!.color).toBe(line[at + 1]!.color);
  },
);
