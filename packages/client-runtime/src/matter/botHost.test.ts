import { describe, expect, it } from "vite-plus/test";

import { awayBotHosts, defaultBotHost, isAwayBotHost } from "./botHost.ts";

const mac = { environmentId: "mac", machine: "laptop", alwaysOn: true } as const;
const studio = { environmentId: "studio", machine: "mac-studio", alwaysOn: true } as const;
const box = { environmentId: "box", machine: "cloud" } as const;
const rack = { environmentId: "rack", machine: "server", alwaysOn: true } as const;

describe("bot host", () => {
  it("never counts the person's own computer as away, however long it stays on", () => {
    expect(isAwayBotHost(mac)).toBe(false);
    expect(isAwayBotHost(studio)).toBe(false);
    expect(isAwayBotHost({ environmentId: "x", machine: "server" })).toBe(false);
    expect(isAwayBotHost({ ...box, alwaysOn: false })).toBe(false);
    expect(isAwayBotHost(box)).toBe(true);
    expect(isAwayBotHost(rack)).toBe(true);
  });

  it("puts new bots on a cloud machine before this one", () => {
    expect(defaultBotHost([mac, box], null)).toBe("box");
    expect(defaultBotHost([mac, rack, box], null)).toBe("box");
    expect(awayBotHosts([mac, rack, box]).map((host) => host.environmentId)).toEqual([
      "box",
      "rack",
    ]);
  });

  it("keeps today's first host when no away host can take bots", () => {
    expect(defaultBotHost([mac, studio], null)).toBe("mac");
    expect(defaultBotHost([], null)).toBeNull();
  });

  it("follows the person's choice only while that computer can take bots", () => {
    expect(defaultBotHost([mac, box], "mac")).toBe("mac");
    expect(defaultBotHost([mac, box], "gone")).toBe("box");
    expect(defaultBotHost([box], "mac")).toBe("box");
  });
});
