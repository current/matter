import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { artifactFile, artifactShareUrl } from "./artifactSharing";

import { botArtifacts } from "./matterBotArtifacts";
import { botComputerOrigin, matterBotsRequest } from "./matterBots";

vi.mock("./matterBots", () => ({
  botComputerOrigin: vi.fn(),
  matterBotsRequest: vi.fn(),
}));

const path = `/api/mattr/shared-artifact?token=${"a".repeat(43)}`;

describe("artifact sharing", () => {
  it("rejects older host responses and never shares a different saved version or a changed origin", async () => {
    const owner = { environmentId: EnvironmentId.make("host"), botId: "notes" };
    const origin = "https://machine.ts.net";
    const send = vi.mocked(matterBotsRequest);
    send.mockResolvedValueOnce({ bot: { id: owner.botId } });
    await expect(botArtifacts.shareStatus(owner, "doc")).rejects.toMatchObject({
      _tag: "ArtifactsUnavailable",
    });

    vi.mocked(botComputerOrigin).mockReturnValueOnce("http://localhost:3000");
    await expect(botArtifacts.createShare(owner, "doc", 2, origin)).rejects.toThrow("host changed");
    expect(send).toHaveBeenCalledTimes(1);

    vi.mocked(botComputerOrigin).mockReturnValueOnce(origin);
    send.mockResolvedValueOnce({ path, version: 3, expiresAt: "2030-01-01T00:00:00Z" });
    await expect(botArtifacts.createShare(owner, "doc", 2, origin)).rejects.toMatchObject({
      _tag: "ArtifactsUnavailable",
    });
    expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
      method: "POST",
      path: "/api/mattr/native-bots/notes/artifacts/doc/share",
      body: { expectedVersion: 2 },
    });
  });

  it("shares only the reader capability on the machine’s origin", () => {
    const base = "https://name:pw@machine.ts.net:4443/pair?session=private#key";
    expect(artifactShareUrl(base, path)).toBe(`https://machine.ts.net:4443${path}`);
    for (const other of [
      `//other.test${path}`,
      `${path}&session=private`,
      "/api/mattr/native-bots",
    ]) {
      expect(artifactShareUrl(base, other)).toBeNull();
    }
  });

  it("never hands a recipient a loopback or wildcard address", () => {
    for (const host of [
      "localhost",
      "machine.localhost.",
      "127.0.0.2",
      "[::1]",
      "[::ffff:127.0.0.1]",
      "0.0.0.0",
      "[::]",
    ]) {
      expect(artifactShareUrl(`http://${host}:7777`, path)).toBeNull();
    }
  });

  it("keeps the extension and selected revision under the file name limit even for untrusted titles", () => {
    const file = artifactFile({
      kind: "doc",
      title: `../notes/\u202e${"文".repeat(128)}.html`,
      version: 4,
    });
    expect(file.name).toMatch(/ v4\.md$/);
    expect(file.name).not.toMatch(/[/\u202e]/);
    expect(new TextEncoder().encode(file.name).length).toBeLessThanOrEqual(255);
  });
});
