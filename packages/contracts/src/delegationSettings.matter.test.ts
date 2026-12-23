import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  ClientServerSettingsPatch,
  DEFAULT_SERVER_SETTINGS,
  ServerSettings,
  ServerSettingsPatch,
} from "./settings.ts";

const decodeServerSettings = Schema.decodeUnknownSync(ServerSettings);
const decodePatch = Schema.decodeUnknownSync(ServerSettingsPatch);
const decodeClientPatch = Schema.decodeUnknownSync(ClientServerSettingsPatch);

describe("Matter delegation settings", () => {
  it("turns delegation on with an empty exclusion list and safe defaults for new installs", () => {
    const decoded = decodeServerSettings({});
    expect(decoded.mattrMultiProviderDelegation).toBe(true);
    expect(decoded.mattrDelegationExcludedInstanceIds).toEqual([]);
    expect(decoded.mattrDelegationAllowPayPerUse).toBe(false);
    expect(decoded.mattrDelegationAllowedPayPerUseInstanceIds).toEqual([]);
    expect(decoded.mattrDelegationBalanceByPace).toBe(true);
    expect(DEFAULT_SERVER_SETTINGS.mattrMultiProviderDelegation).toBe(true);
    expect(DEFAULT_SERVER_SETTINGS.mattrDelegationExcludedInstanceIds).toEqual([]);
    expect(DEFAULT_SERVER_SETTINGS.mattrDelegationAllowPayPerUse).toBe(false);
    expect(DEFAULT_SERVER_SETTINGS.mattrDelegationAllowedPayPerUseInstanceIds).toEqual([]);
    expect(DEFAULT_SERVER_SETTINGS.mattrDelegationBalanceByPace).toBe(true);
    expect(decoded.mattrDelegationMaxPerAccount).toBe(3);
    expect(DEFAULT_SERVER_SETTINGS.mattrDelegationMaxPerAccount).toBe(3);
  });

  it("keeps a saved choice", () => {
    const decoded = decodeServerSettings({
      mattrMultiProviderDelegation: false,
      mattrDelegationExcludedInstanceIds: ["claude-alt"],
      mattrDelegationBalanceByPace: false,
      mattrDelegationMaxPerAccount: 0,
    });
    expect(decoded.mattrDelegationMaxPerAccount).toBe(0);
    expect(decoded.mattrMultiProviderDelegation).toBe(false);
    expect(decoded.mattrDelegationExcludedInstanceIds).toEqual(["claude-alt"]);
    expect(decoded.mattrDelegationBalanceByPace).toBe(false);
  });

  it("accepts every field in server and client patches", () => {
    const patch = {
      mattrMultiProviderDelegation: false,
      mattrDelegationExcludedInstanceIds: ["codex"],
      mattrDelegationBalanceByPace: false,
      mattrDelegationMaxPerAccount: 2,
    };
    expect(decodePatch(patch)).toEqual(patch);
    expect(decodeClientPatch(patch)).toEqual(patch);
    expect(() => decodePatch({ mattrDelegationExcludedInstanceIds: ["not an id!"] })).toThrow();
    expect(() => decodePatch({ mattrDelegationMaxPerAccount: 9 })).toThrow();
    expect(() => decodePatch({ mattrDelegationMaxPerAccount: 1.5 })).toThrow();
  });
});
