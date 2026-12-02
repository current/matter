import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";

/**
 * The phone's git button carries desktop's ribbon (diff, PR, Agents), so the ribbon's More items
 * (Recap) close that section. A thread with no git menu gets them under a More menu instead.
 */
export function withMatterThreadMenuItems(
  gitMenu: AppBarMenu | null,
  items: ReadonlyArray<AppBarMenuItem>,
  moreTitle: string,
): { readonly gitMenu: AppBarMenu | null; readonly moreMenu: AppBarMenu | null } {
  if (items.length === 0) return { gitMenu, moreMenu: null };
  if (gitMenu === null) {
    return { gitMenu, moreMenu: { title: moreTitle, icon: "ellipsis.circle", items } };
  }
  const [first, ...rest] = gitMenu.items;
  if (first !== undefined && first.id === "matter-ribbon" && "items" in first) {
    return {
      gitMenu: { ...gitMenu, items: [{ ...first, items: [...first.items, ...items] }, ...rest] },
      moreMenu: null,
    };
  }
  return {
    gitMenu: {
      ...gitMenu,
      items: [{ id: "matter-ribbon", inline: true, items }, ...gitMenu.items],
    },
    moreMenu: null,
  };
}
