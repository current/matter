import { describe, expect, it } from "vite-plus/test";

import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";
import { withMatterThreadMenuItems } from "./matterThreadHeaderMenu";

const recap: AppBarMenuItem = { id: "matter-recap", title: "Recap thread…", onPress: () => {} };
const row = (id: string): AppBarMenuItem => ({ id, title: id, onPress: () => {} });
const ids = (menu: AppBarMenu | null) =>
  menu?.items.map((item) => ("items" in item ? [item.id, item.items.map((i) => i.id)] : item.id));
const titles = { thread: "Thread", more: "More" };
const ribbonGit: AppBarMenu = {
  title: "Git controls",
  icon: "arrow.triangle.branch",
  items: [
    { id: "matter-ribbon", inline: true, items: [row("changes"), row("agents")] },
    row("commit"),
  ],
};

describe("withMatterThreadMenuItems", () => {
  it("leads the git menu with an untitled thread section and heads the git rows", () => {
    const result = withMatterThreadMenuItems(ribbonGit, [recap], titles, false);
    expect(result.gitMenu?.title).toBe("Thread");
    expect(ids(result.gitMenu)).toEqual([
      ["matter-thread", ["matter-recap"]],
      ["matter-ribbon", ["changes", "agents"]],
      ["matter-git", ["commit"]],
    ]);
    const [thread, , git] = result.gitMenu?.items ?? [];
    expect(thread && "items" in thread ? thread.title : null).toBeUndefined();
    expect(git && "items" in git ? git.title : null).toBe("Git controls");
    expect(result.moreMenu).toBeNull();
  });

  it("heads the git rows when the git menu has no ribbon section", () => {
    const git: AppBarMenu = {
      title: "Git controls",
      icon: "arrow.triangle.branch",
      items: [row("commit")],
    };
    expect(ids(withMatterThreadMenuItems(git, [recap], titles, false).gitMenu)).toEqual([
      ["matter-thread", ["matter-recap"]],
      ["matter-git", ["commit"]],
    ]);
  });

  it("puts them under More when the thread has no git menu", () => {
    const result = withMatterThreadMenuItems(null, [recap], titles, false);
    expect(result.gitMenu).toBeNull();
    expect(result.moreMenu?.title).toBe("More");
    expect(ids(result.moreMenu)).toEqual(["matter-recap"]);
  });

  it("swaps a non-repository's git menu for More, keeping the ribbon's rows", () => {
    const result = withMatterThreadMenuItems(ribbonGit, [recap], titles, true);
    expect(result.gitMenu).toBeNull();
    expect(ids(result.moreMenu)).toEqual([
      ["matter-thread", ["matter-recap"]],
      ["matter-ribbon", ["changes", "agents"]],
    ]);
  });

  it("leaves the git menu alone without thread actions", () => {
    expect(withMatterThreadMenuItems(ribbonGit, [], titles, true)).toEqual({
      gitMenu: ribbonGit,
      moreMenu: null,
    });
  });
});
