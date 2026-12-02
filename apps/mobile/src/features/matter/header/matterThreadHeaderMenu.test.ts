import { describe, expect, it } from "vite-plus/test";

import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";
import { withMatterThreadMenuItems } from "./matterThreadHeaderMenu";

const recap: AppBarMenuItem = { id: "matter-recap", title: "Recap thread…", onPress: () => {} };
const row = (id: string): AppBarMenuItem => ({ id, title: id, onPress: () => {} });
const ids = (menu: AppBarMenu | null) =>
  menu?.items.map((item) => ("items" in item ? [item.id, item.items.map((i) => i.id)] : item.id));

describe("withMatterThreadMenuItems", () => {
  it("closes the ribbon's section of the git menu", () => {
    const git: AppBarMenu = {
      title: "Git",
      icon: "arrow.triangle.branch",
      items: [
        { id: "matter-ribbon", inline: true, items: [row("changes"), row("agents")] },
        row("commit"),
      ],
    };
    const result = withMatterThreadMenuItems(git, [recap], "More");
    expect(ids(result.gitMenu)).toEqual([
      ["matter-ribbon", ["changes", "agents", "matter-recap"]],
      "commit",
    ]);
    expect(result.moreMenu).toBeNull();
  });

  it("starts the ribbon's section when the git menu has none", () => {
    const git: AppBarMenu = { title: "Git", icon: "arrow.triangle.branch", items: [row("commit")] };
    expect(ids(withMatterThreadMenuItems(git, [recap], "More").gitMenu)).toEqual([
      ["matter-ribbon", ["matter-recap"]],
      "commit",
    ]);
  });

  it("puts them under More when the thread has no git menu", () => {
    const result = withMatterThreadMenuItems(null, [recap], "More");
    expect(result.gitMenu).toBeNull();
    expect(result.moreMenu?.title).toBe("More");
    expect(ids(result.moreMenu)).toEqual(["matter-recap"]);
  });
});
