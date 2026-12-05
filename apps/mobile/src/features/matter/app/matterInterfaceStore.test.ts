import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../../lib/atomic-file", () => ({ writeFileAtomically: vi.fn() }));

const { MATTER_INTERFACE_STORAGE_KEY, parseStoredMatterInterface } =
  await import("./matterInterfaceStore");

describe("parseStoredMatterInterface", () => {
  it("defaults to the new interface", () => {
    expect(parseStoredMatterInterface(null)).toBe("matter");
    expect(parseStoredMatterInterface("not json")).toBe("matter");
    expect(parseStoredMatterInterface("[]")).toBe("matter");
    expect(parseStoredMatterInterface(JSON.stringify({ other: "classic" }))).toBe("matter");
  });

  it("reads a saved switch to the classic interface", () => {
    expect(
      parseStoredMatterInterface(JSON.stringify({ [MATTER_INTERFACE_STORAGE_KEY]: "classic" })),
    ).toBe("classic");
    expect(
      parseStoredMatterInterface(JSON.stringify({ [MATTER_INTERFACE_STORAGE_KEY]: "matter" })),
    ).toBe("matter");
  });
});
