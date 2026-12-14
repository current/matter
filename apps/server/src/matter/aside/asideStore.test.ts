// oxlint-disable effecttsgo/node-builtin-import -- builds a throwaway Aside data folder on disk.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";

import { makeAsideStore } from "./asideStore.ts";

const roots: Array<string> = [];
afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

function account() {
  const root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "aside-")));
  roots.push(root);
  const write = (path: string, text: string) => {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, path), text);
    return NodePath.join(root, path);
  };
  return { root, write, store: makeAsideStore(() => root) };
}

describe("sessionFile", () => {
  it("serves only files inside the chat's own folder", () => {
    const { root, write, store } = account();
    const shot = write("sessions/2026-01-01_ChatA/.internal/shot.png", "png bytes");
    const other = write("sessions/2026-01-01_ChatB/artifacts/b.csv", "b");
    const outside = write("secret.txt", "secret");
    NodeFS.symlinkSync(outside, NodePath.join(root, "sessions/2026-01-01_ChatA/link.txt"));

    expect(store.sessionFile("ChatA", shot)).toEqual({
      path: shot,
      name: "shot.png",
      hash: NodeCrypto.createHash("sha256").update("png bytes").digest("hex"),
    });
    expect(store.sessionFile("ChatA", other)).toBeNull();
    expect(store.sessionFile("ChatA", outside)).toBeNull();
    expect(
      store.sessionFile("ChatA", `${root}/sessions/2026-01-01_ChatA/../../secret.txt`),
    ).toBeNull();
    expect(
      store.sessionFile("ChatA", NodePath.join(root, "sessions/2026-01-01_ChatA/link.txt")),
    ).toBeNull();
    expect(store.sessionFile("ChatA", NodePath.join(root, "sessions/2026-01-01_ChatA"))).toBeNull();
    expect(store.sessionFile("ChatA", "relative/shot.png")).toBeNull();
  });

  it("reads a file only while it still has the hash it was served under", () => {
    const { write, store } = account();
    const path = write("sessions/2026-01-01_ChatA/artifacts/a.txt", "first");
    const file = store.sessionFile("ChatA", path)!;
    expect(new TextDecoder().decode(store.readSessionFile(file)!)).toBe("first");
    NodeFS.writeFileSync(path, "second");
    expect(store.readSessionFile(file)).toBeNull();
  });
});
