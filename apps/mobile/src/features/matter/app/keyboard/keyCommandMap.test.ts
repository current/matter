import { describe, expect, it } from "vite-plus/test";

import {
  adjacentChatKey,
  enabledMatterKeyCommands,
  matterBackTarget,
  shownSectionStack,
  type MatterKeyState,
} from "./keyCommandMap";

const HOME: MatterKeyState = {
  drawerRevealed: false,
  canToggleSidebar: true,
  sectionDepth: 0,
  textFocused: false,
  onHome: true,
  canWalkChats: true,
};

describe("enabledMatterKeyCommands", () => {
  it("offers new chat, search, next waiting chat, the sidebar and the chat walk on Home", () => {
    expect(enabledMatterKeyCommands(HOME)).toEqual([
      "newTask",
      "focusSearch",
      "commandPalette",
      "nextAttention",
      "toggleSidebar",
      "paletteNext",
      "palettePrevious",
    ]);
  });

  it("leaves the arrow keys to a focused field", () => {
    const commands = enabledMatterKeyCommands({ ...HOME, textFocused: true });
    expect(commands).not.toContain("paletteNext");
    expect(commands).not.toContain("palettePrevious");
    expect(commands).toContain("newTask");
  });

  it("walks chats only on Home, and only with a list to walk", () => {
    expect(enabledMatterKeyCommands({ ...HOME, onHome: false })).not.toContain("paletteNext");
    expect(enabledMatterKeyCommands({ ...HOME, canWalkChats: false })).not.toContain(
      "palettePrevious",
    );
  });

  it("closes the open drawer with Esc and ⌘[", () => {
    const commands = enabledMatterKeyCommands({ ...HOME, drawerRevealed: true });
    expect(commands).toContain("paletteDismiss");
    expect(commands).toContain("back");
  });

  it("lists Back only with something to go back to", () => {
    expect(enabledMatterKeyCommands(HOME)).not.toContain("back");
    expect(enabledMatterKeyCommands({ ...HOME, onHome: false, sectionDepth: 1 })).toContain("back");
  });

  it("drops the sidebar toggle where there is none (the phone's Tab Bar)", () => {
    expect(enabledMatterKeyCommands({ ...HOME, canToggleSidebar: false })).not.toContain(
      "toggleSidebar",
    );
  });
});

describe("matterBackTarget", () => {
  it("closes the drawer before popping the page under it", () => {
    expect(matterBackTarget({ ...HOME, drawerRevealed: true, sectionDepth: 2 })).toBe("drawer");
  });

  it("pops a page pushed in the shown section, and nothing on its first page", () => {
    expect(matterBackTarget({ ...HOME, sectionDepth: 1 })).toBe("section");
    expect(matterBackTarget(HOME)).toBeNull();
  });
});

describe("adjacentChatKey", () => {
  const keys = ["a", "b", "c"];

  it("steps through the list and stops at its ends", () => {
    expect(adjacentChatKey(keys, "b", "next")).toBe("c");
    expect(adjacentChatKey(keys, "b", "previous")).toBe("a");
    expect(adjacentChatKey(keys, "c", "next")).toBeNull();
    expect(adjacentChatKey(keys, "a", "previous")).toBeNull();
  });

  it("starts at the top going down and at the bottom going up without a listed chat", () => {
    expect(adjacentChatKey(keys, null, "next")).toBe("a");
    expect(adjacentChatKey(keys, null, "previous")).toBe("c");
    expect(adjacentChatKey(keys, "gone", "next")).toBe("a");
  });

  it("does nothing with no chats", () => {
    expect(adjacentChatKey([], null, "next")).toBeNull();
  });
});

describe("shownSectionStack", () => {
  it("reads the shown section's stack through the shell", () => {
    const root = {
      index: 0,
      routes: [
        {
          name: "Main",
          state: {
            index: 1,
            routes: [
              { name: "HomeTab" },
              { name: "TasksTab", state: { key: "tasks-stack", index: 2, routes: [] } },
            ],
          },
        },
      ],
    };
    expect(shownSectionStack(root as never)).toEqual({ key: "tasks-stack", depth: 2 });
  });

  it("has no stack for Home or before the shell has state", () => {
    expect(shownSectionStack(undefined)).toBeNull();
    const root = {
      index: 0,
      routes: [{ name: "Main", state: { index: 0, routes: [{ name: "HomeTab" }] } }],
    };
    expect(shownSectionStack(root as never)).toBeNull();
  });
});
