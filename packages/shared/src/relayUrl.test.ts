import { describe, expect, it } from "vite-plus/test";

import {
  isRelayUrlMismatch,
  isSecureRelayUrl,
  normalizeSecureRelayUrl,
  relayUrlHost,
} from "./relayUrl.ts";

describe("normalizeSecureRelayUrl", () => {
  it("normalizes secure relay origins", () => {
    expect(normalizeSecureRelayUrl(" https://relay.example.test/// ")).toBe(
      "https://relay.example.test",
    );
    expect(normalizeSecureRelayUrl("https://relay.example.test:8443/")).toBe(
      "https://relay.example.test:8443",
    );
  });

  it.each([
    "http://relay.example.test",
    "https://user:password@relay.example.test",
    "https://relay.example.test/path",
  ])("rejects unsafe relay URL %s", (value) => {
    expect(normalizeSecureRelayUrl(value)).toBeNull();
    expect(isSecureRelayUrl(value)).toBe(false);
  });
});

describe("isRelayUrlMismatch", () => {
  it("returns true when two valid secure relay URLs have different origins", () => {
    expect(
      isRelayUrlMismatch("https://relay.t3.codes", "https://connect.christopherdahl.dev"),
    ).toBe(true);
    expect(isRelayUrlMismatch("https://relay.t3.codes:8443", "https://relay.t3.codes")).toBe(true);
  });

  it("returns false when origins match after normalization", () => {
    expect(
      isRelayUrlMismatch(
        " https://CONNECT.CHRISTOPHERDAHL.DEV/// ",
        "https://connect.christopherdahl.dev",
      ),
    ).toBe(false);
    expect(
      isRelayUrlMismatch(
        "https://connect.christopherdahl.dev:443",
        "https://connect.christopherdahl.dev",
      ),
    ).toBe(false);
  });

  it.each([
    [null, "https://connect.christopherdahl.dev"],
    ["https://relay.t3.codes", null],
    [undefined, "https://connect.christopherdahl.dev"],
    ["https://relay.t3.codes", undefined],
    ["http://relay.t3.codes", "https://connect.christopherdahl.dev"],
    ["https://relay.t3.codes/path", "https://connect.christopherdahl.dev"],
    ["not-a-url", "https://connect.christopherdahl.dev"],
  ])("returns false for missing or invalid URLs (%s vs %s)", (linked, configured) => {
    expect(isRelayUrlMismatch(linked, configured)).toBe(false);
  });
});

describe("relayUrlHost", () => {
  it("extracts host from valid secure relay URLs", () => {
    expect(relayUrlHost("https://relay.t3.codes/")).toBe("relay.t3.codes");
    expect(relayUrlHost("https://relay.example.test:8443/")).toBe("relay.example.test:8443");
    expect(relayUrlHost("http://relay.t3.codes")).toBeNull();
    expect(relayUrlHost(null)).toBeNull();
  });
});
