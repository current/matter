import { expect, it } from "vite-plus/test";
import { parseTurnCap, turnCapDay, turnCapState } from "./botTurnCap";

const bot = { id: "scout", usageCap: 10, enabled: true };
const row = { botId: bot.id, cap: 10, turns: 0, parked: [] };

it("only removes the cap for an empty field and never truncates invalid input", () => {
  expect(parseTurnCap("")).toBeNull();
  expect(parseTurnCap(" 12 ")).toBe(12);
  for (const invalid of ["0", "-1", "1.5", "1e3", "10abc", "9007199254740992"]) {
    expect(parseTurnCap(invalid)).toBeUndefined();
  }
});

it("distinguishes a fresh UTC count from unavailable or inconsistent host data", () => {
  expect(turnCapDay(Date.parse("2026-12-31T17:59:59.999-06:00"))).toBe("2026-12-31");
  expect(turnCapDay(Date.parse("2026-12-31T18:00:00-06:00"))).toBe("2027-01-01");
  expect(turnCapState(bot, [row])).toMatchObject({ used: 0, left: 10 });
  expect(turnCapState(bot, undefined)).toMatchObject({ used: null, left: null });
  expect(turnCapState(bot, [{ ...row, botId: "other" }]).used).toBeNull();
  expect(turnCapState(bot, [{ ...row, turns: -1 }]).used).toBeNull();
  expect(turnCapState(bot, [{ ...row, cap: 1 }])).toMatchObject({ changed: true, left: null });
});

it("keeps all counted turns when the cap is lowered, cleared or the bot is paused", () => {
  const today = { ...row, turns: 9 };
  expect(turnCapState(bot, [today]).left).toBe(1);
  expect(turnCapState(bot, [{ ...row, turns: 10 }]).left).toBe(0);
  expect(
    turnCapState({ ...bot, usageCap: 5, enabled: false }, [{ ...today, cap: 5 }]),
  ).toMatchObject({ used: 9, left: 0, paused: true });
  expect(turnCapState({ ...bot, usageCap: null }, [{ ...today, cap: null }])).toMatchObject({
    used: 9,
    left: null,
    cap: null,
  });
  expect(turnCapState({ ...bot, enabled: false }, undefined)).toMatchObject({
    paused: true,
    used: null,
    left: null,
  });
});

it("keeps waiting routines separate from the daily cap", () => {
  const parked = [{ id: "digest", title: "Digest", resume: "2027-01-01T13:00:00Z" }];
  expect(turnCapState(bot, [{ ...row, parked }])).toMatchObject({ waiting: true, left: 10 });
});
