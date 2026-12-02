import { describe, expect, it } from "vite-plus/test";

import { MATTER_MARK_READ_MENU_ID, withMatterMarkRead } from "./threadMenu.ts";

const markRead = { id: MATTER_MARK_READ_MENU_ID };
const ids = (entries: ReadonlyArray<{ readonly id: string }>) => entries.map((entry) => entry.id);

describe("withMatterMarkRead", () => {
  it("leaves a read thread's menu as upstream made it", () => {
    const entries = [{ id: "rename" }, { id: "mark-unread" }];
    expect(withMatterMarkRead(entries, false, markRead)).toBe(entries);
  });

  it("swaps Mark unread for Mark as read on an unread thread", () => {
    expect(
      ids(
        withMatterMarkRead(
          [{ id: "rename" }, { id: "mark-unread" }, { id: "copy" }],
          true,
          markRead,
        ),
      ),
    ).toEqual(["rename", MATTER_MARK_READ_MENU_ID, "copy"]);
  });

  it("puts it after Rename when upstream offers no Mark unread", () => {
    expect(ids(withMatterMarkRead([{ id: "rename" }, { id: "copy" }], true, markRead))).toEqual([
      "rename",
      MATTER_MARK_READ_MENU_ID,
      "copy",
    ]);
  });
});
