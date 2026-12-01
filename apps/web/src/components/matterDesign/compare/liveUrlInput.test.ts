import { describe, expect, it } from "vite-plus/test";

import { liveUrlFromInput } from "./liveUrlInput";

describe("liveUrlFromInput", () => {
  it("keeps links and routes as typed, trimmed", () => {
    expect(liveUrlFromInput("  https://app.example.com/settings ")).toBe(
      "https://app.example.com/settings",
    );
    expect(liveUrlFromInput("/settings")).toBe("/settings");
  });

  it("gives a bare local host http, as an address bar would", () => {
    expect(liveUrlFromInput("localhost:5742")).toBe("http://localhost:5742");
    expect(liveUrlFromInput("localhost/pair")).toBe("http://localhost/pair");
    expect(liveUrlFromInput("127.0.0.1:3000/x")).toBe("http://127.0.0.1:3000/x");
    expect(liveUrlFromInput("my-mac.local:8080")).toBe("http://my-mac.local:8080");
  });

  it("gives any other bare host https", () => {
    expect(liveUrlFromInput("example.com/pricing")).toBe("https://example.com/pricing");
  });

  it("refuses what cannot be a page", () => {
    expect(liveUrlFromInput("settings")).toBeNull();
    expect(liveUrlFromInput("//example.com")).toBeNull();
    expect(liveUrlFromInput("ftp://example.com")).toBeNull();
    expect(liveUrlFromInput("two words")).toBeNull();
    expect(liveUrlFromInput("")).toBeNull();
  });
});
