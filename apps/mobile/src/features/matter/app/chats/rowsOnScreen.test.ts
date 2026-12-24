import { expect, it, vi } from "vite-plus/test";

import { createRowsOnScreen } from "./rowsOnScreen";

it("counts only the chats a list shows, by the chat's own key", () => {
  const rows = createRowsOnScreen<{ readonly id: string }>((entry) => entry.id);
  const changed = vi.fn();
  const release = rows.subscribe(changed);
  const shows = (...ids: string[]) =>
    rows.update({ viewableItems: ids.map((id) => ({ key: `chat:${id}`, item: { id } })) });

  expect(rows.has("a")).toBe(false);
  shows("a", "b");
  shows("b", "c");
  expect(["a", "b", "c"].map(rows.has)).toEqual([false, true, true]);
  release();
  shows();
  expect(changed).toHaveBeenCalledTimes(2);
});
