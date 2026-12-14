// oxlint-disable effecttsgo/node-builtin-import -- Exercises directory moves and Chromium singleton locks.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import { botProfileDirectory } from "./profile.ts";

it("keeps the named profile on first use and preserves its partition when the bot is renamed", async () => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bot-profile-"));
  try {
    const previous = NodePath.join(root, "profiles", "bot-scout");
    await NodeFSP.mkdir(previous, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(previous, "Preferences"), "{}");
    expect(await botProfileDirectory(root, "b")).toBe(NodePath.join(root, "bot-profiles", "b"));
    await NodeFSP.mkdir(NodePath.join(root, "legacy-bot-owners"));
    await NodeFSP.writeFile(NodePath.join(root, "legacy-bot-owners", "a"), "scout");
    expect(await botProfileDirectory(root, "b")).toBe(NodePath.join(root, "bot-profiles", "b"));
    await NodeFSP.symlink("active-host-123", NodePath.join(previous, "SingletonLock"));
    await expect(botProfileDirectory(root, "a")).rejects.toThrow("present and closed");
    await NodeFSP.unlink(NodePath.join(previous, "SingletonLock"));
    const directory = await botProfileDirectory(root, "a");
    expect(await NodeFSP.readFile(NodePath.join(directory, "Preferences"), "utf8")).toBe("{}");
    expect(await botProfileDirectory(root, "a")).toBe(directory);
    expect(await botProfileDirectory(root, "b")).not.toBe(directory);
  } finally {
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
});
