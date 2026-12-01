import { describe, expect, it } from "vite-plus/test";

import {
  islandProjectIconColor,
  resolveIslandProjectIcon,
  sanitizeIslandSvgMarkup,
} from "./islandProjectIcon";

describe("islandProjectIconColor", () => {
  it("uses the light shade every project colour shows on the black notch", () => {
    expect(islandProjectIconColor("gray")).toBe("#9ca3af");
    expect(islandProjectIconColor("emerald")).toBe("#34d399");
    expect(islandProjectIconColor("rose")).toBe("#fb7185");
  });
});

describe("sanitizeIslandSvgMarkup", () => {
  it("keeps shapes and stroke attributes and drops everything else", () => {
    expect(
      sanitizeIslandSvgMarkup(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="currentColor" class="lucide" onload="x()"><script>alert(1)</script><path d="M4 4h16" stroke-width="2" style="fill:url(javascript:x)"></path><image href="https://x"/><circle cx="12" cy="12" r="3"/></svg>',
      ),
    ).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="currentColor"><path d="M4 4h16" stroke-width="2"></path><circle cx="12" cy="12" r="3"/></svg>',
    );
  });

  it("rejects markup that is not one whole svg", () => {
    expect(sanitizeIslandSvgMarkup("<path d='M0 0'/>")).toBeNull();
    expect(sanitizeIslandSvgMarkup("<svg><g>")).toBeNull();
  });
});

describe("resolveIslandProjectIcon", () => {
  const project = { title: "Matter", projectIcon: null };

  it("prefers the chosen icon, then the favicon, then the derived monogram", () => {
    expect(
      resolveIslandProjectIcon(
        { title: "Matter", projectIcon: { kind: "monogram", text: "MT", color: "blue" } },
        { faviconUrl: "data:image/png;base64,AA", lucideMarkup: undefined },
      ),
    ).toEqual({ kind: "monogram", text: "MT", color: "#60a5fa" });
    expect(
      resolveIslandProjectIcon(project, {
        faviconUrl: "data:image/png;base64,AA",
        lucideMarkup: undefined,
      }),
    ).toEqual({ kind: "image", src: "data:image/png;base64,AA" });
    expect(
      resolveIslandProjectIcon(project, {
        faviconUrl: "blob:https://app/1",
        lucideMarkup: undefined,
      }).kind,
    ).toBe("monogram");
  });

  it("shows the monogram until a lucide icon has rendered", () => {
    const lucide = {
      title: "Matter",
      projectIcon: { kind: "lucide", name: "rocket", color: "red" },
    } as const;
    expect(
      resolveIslandProjectIcon(lucide, { faviconUrl: null, lucideMarkup: undefined }).kind,
    ).toBe("monogram");
    expect(
      resolveIslandProjectIcon(lucide, { faviconUrl: null, lucideMarkup: "<svg></svg>" }),
    ).toEqual({ kind: "svg", markup: "<svg></svg>", color: "#f87171" });
  });
});
