import { describe, expect, it } from "vite-plus/test";

import { mergeMatterWhatsNew, parseMatterWhatsNew } from "./matterWhatsNew.ts";

const block = (entries: unknown) =>
  `- A\n\n\`\`\`matter-whats-new\n${JSON.stringify(entries)}\n\`\`\``;
const groups = {
  slug: "groups",
  title: 'Group by "project" & <status>',
  where: ["mac", "iphone"],
  main: true,
  picture: true,
};

describe("matterWhatsNew", () => {
  it("reads the same entries from a release's Markdown and from the HTML GitHub makes of it", () => {
    const escaped = JSON.stringify([groups])
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    const html = `<ul><li>A</li></ul><pre lang="matter-whats-new" class="notranslate"><code class="notranslate">${escaped}\n</code></pre>`;
    const read = parseMatterWhatsNew(block([groups]), "1.0.0");
    expect(read).toEqual([{ ...groups, version: "1.0.0" }]);
    expect(parseMatterWhatsNew(html, "1.0.0")).toEqual(read);
  });

  it("leaves out whatever is not in shape, and never throws", () => {
    const fine = { slug: "fine", title: "Fine", where: ["mac"] };
    expect(
      parseMatterWhatsNew(
        block([
          fine,
          null,
          { ...fine, slug: "../../evil" },
          { ...fine, title: "x".repeat(500) },
          { ...fine, title: 3 },
          { ...fine, where: ["fridge"] },
        ]),
        "1.0.0",
      ).map((entry) => entry.slug),
    ).toEqual(["fine"]);
    expect(parseMatterWhatsNew("```matter-whats-new\n{oops\n```", "1.0.0")).toEqual([]);
    expect(parseMatterWhatsNew(block([fine]), "1.0.0/../../x")).toEqual([]);
  });

  it("merges skipped releases newest first, once each, and leads with the newest pictured main", () => {
    const entry = (slug: string, version: string, more = {}) => ({
      slug,
      version,
      title: slug,
      where: ["mac"] as const,
      ...more,
    });
    const merged = mergeMatterWhatsNew(
      [
        {
          items: ["Ignored"],
          whatsNew: [
            entry("plain-main", "3.0.0", { main: true }),
            entry("phone", "3.0.0", { where: ["iphone"], main: true, picture: true }),
          ],
        },
        {
          items: [],
          whatsNew: [
            entry("newest", "2.0.0", { main: true, picture: true }),
            entry("shared", "2.0.0"),
          ],
        },
        {
          items: [],
          whatsNew: [
            entry("shared", "1.0.0"),
            entry("older", "1.0.0", { main: true, picture: true }),
          ],
        },
      ],
      "mac",
    );
    expect(merged.main?.slug).toBe("newest");
    expect(merged.changes.map(({ key }) => key)).toEqual(["plain-main", "shared", "older"]);
  });

  it("falls back to the commit titles of older releases, without the upstream lines", () => {
    const merged = mergeMatterWhatsNew(
      [
        { items: ["Pin a chat", "Brings in T3 Code 0.1.18-nightly.1."] },
        { items: ["Pin a chat", "**Faster** lists", "Chats on iPhone stay put"] },
      ],
      "mac",
    );
    expect(merged.main).toBeNull();
    expect(merged.changes.map(({ title }) => title)).toEqual(["Pin a chat", "Faster lists"]);
  });
});
