import { expect, it } from "vite-plus/test";

import { nextQuietSidebar } from "./matterQuietSidebar";

it("stays quiet from an empty start until a project has been seen, then never again", () => {
  const start = nextQuietSidebar(null, "loading");
  expect(start).toBeNull();
  const empty = nextQuietSidebar(start, "empty");
  expect(empty).toBe(true);
  expect(nextQuietSidebar(empty, "chats")).toBe(true);
  expect(nextQuietSidebar(empty, "project")).toBe(false);
  expect(nextQuietSidebar(false, "empty")).toBe(false);
  expect(nextQuietSidebar(null, "chats")).toBe(false);
});
