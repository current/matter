import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";

export interface MatterThreadMenuTitles {
  /** The git menu's title once it carries thread actions; its git rows keep their own heading. */
  readonly thread: string;
  readonly more: string;
}

/**
 * Thread actions (Next that needs you, Recap) lead the phone's git menu in their own untitled
 * section, so no git heading sits over them; the menu takes the thread's title and its git rows
 * move under their own. A thread with no git menu, or one that isn't a repository, gets a More
 * menu instead, keeping the ribbon's items (its Agents row) rather than a block of disabled rows.
 */
export function withMatterThreadMenuItems(
  gitMenu: AppBarMenu | null,
  items: ReadonlyArray<AppBarMenuItem>,
  titles: MatterThreadMenuTitles,
  notARepo: boolean,
): { readonly gitMenu: AppBarMenu | null; readonly moreMenu: AppBarMenu | null } {
  if (items.length === 0) return { gitMenu, moreMenu: null };
  const threadSection: AppBarMenuItem = { id: "matter-thread", inline: true, items };
  const [first, ...rest] = gitMenu?.items ?? [];
  const ribbon = first !== undefined && first.id === "matter-ribbon" ? first : null;
  if (gitMenu === null || notARepo) {
    return {
      gitMenu: null,
      moreMenu: {
        title: titles.more,
        icon: "ellipsis.circle",
        items: ribbon === null ? items : [threadSection, ribbon],
      },
    };
  }
  const gitItems = ribbon === null ? gitMenu.items : rest;
  return {
    gitMenu: {
      ...gitMenu,
      title: titles.thread,
      items: [
        threadSection,
        ...(ribbon === null ? [] : [ribbon]),
        { id: "matter-git", inline: true, title: gitMenu.title, items: gitItems },
      ],
    },
    moreMenu: null,
  };
}
