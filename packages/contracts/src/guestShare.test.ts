import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { GuestShareId } from "./baseSchemas.ts";
import {
  GuestRedeemRequest,
  ThreadGuestShare,
  guestShareParticipants,
  isGuestShareExpired,
} from "./guestShare.ts";

const isRedeem = Schema.is(GuestRedeemRequest);
const decodeShare = Schema.decodeUnknownSync(ThreadGuestShare);

describe("GuestRedeemRequest", () => {
  it("accepts a one-line name, allows omitting name for view links, and rejects breaking names", () => {
    expect(isRedeem({ credential: "invite" })).toBe(true);
    expect(isRedeem({ credential: "invite", name: "Maya Chen" })).toBe(true);
    expect(isRedeem({ credential: "invite", name: "" })).toBe(false);
    for (const name of [
      "Maya\nowner",
      "Maya\u2028owner",
      "Maya\u2029owner",
      "Maya\u0007",
      "Theo\u202E (owner)",
      "Theo\u2066x",
    ]) {
      expect(isRedeem({ credential: "invite", name })).toBe(false);
    }
  });
});

describe("ThreadGuestShare", () => {
  it("decodes both legacy expiring single-guest rows and new multi-guest no-expiry rows", () => {
    const legacy = decodeShare({
      id: GuestShareId.make("legacy-1"),
      host: "env.matter.test",
      createdAt: "2026-10-23T10:00:00.000Z",
      expiresAt: "2026-10-24T10:00:00.000Z",
      guestName: "Sam",
      messages: [],
    });
    expect(guestShareParticipants(legacy)).toEqual(["Sam"]);
    expect(isGuestShareExpired(legacy, Date.parse("2026-10-23T12:00:00.000Z"))).toBe(false);
    expect(isGuestShareExpired(legacy, Date.parse("2026-10-24T10:00:00.000Z"))).toBe(true);

    const evergreen = decodeShare({
      id: GuestShareId.make("multi-1"),
      access: "full",
      host: "env.matter.test",
      createdAt: "2026-10-23T10:00:00.000Z",
      expiresAt: null,
      guestName: "Sam",
      guestNames: ["Sam", "Alex"],
      messages: [],
    });
    expect(guestShareParticipants(evergreen)).toEqual(["Sam", "Alex"]);
    expect(isGuestShareExpired(evergreen, Date.parse("2099-01-01T00:00:00.000Z"))).toBe(false);
  });
});
