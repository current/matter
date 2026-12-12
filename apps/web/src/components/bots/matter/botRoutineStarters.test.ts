import { expect, it } from "vite-plus/test";

import { gmailWatchAccounts } from "./botRoutineStarters";

it("suggests only host Gmail connections granted to this bot, even when its own session has send access", () => {
  const botId = "coach";
  const grants = [{ botId, mode: "send" }] as const;
  const host = { email: "host@example.com", connector: "Claude Code", grants };
  const mcp = {
    email: "work@example.com",
    connector: "gmail-work",
    grants: [{ botId, mode: "read" }],
  } as const;
  const accounts = [
    { ...host, email: "session@example.com", botId, maxMode: "send" },
    { email: "inactive@example.com", grants },
    { ...host, email: "other@example.com", grants: [{ botId: "other", mode: "read" }] },
    host,
    mcp,
  ] as const;
  expect(gmailWatchAccounts({ mcp: true, accounts }, botId)).toEqual([host, mcp]);
});
