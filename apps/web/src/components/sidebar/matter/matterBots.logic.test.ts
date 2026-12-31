import {
  BearerConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { botPinKey, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import { revisionedQuery } from "@t3tools/client-runtime/state/revisionedQuery";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BotIdentity, BotPendingRequest } from "@t3tools/contracts/matterBots";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import * as api from "../../../addons/matterApi";
import { createRemoteBotRoster, matterBotLink } from "../../bots/matter/matterBotHosts";
import {
  botKey,
  botNeedsAttention,
  hostDotTone,
  crewRows,
  shortHostLabel,
} from "./matterBots.logic";

const bot = (overrides: Partial<BotIdentity> & Pick<BotIdentity, "remoteBotId">): BotIdentity => ({
  providerId: "grok-bot",
  accountScopeId: "acct",
  name: overrides.remoteBotId,
  avatar: null,
  status: "idle",
  unreadCount: 0,
  defaultConversationId: null,
  officialAppUrl: null,
  metadata: {},
  ...overrides,
});

const request = (botId: string): BotPendingRequest => ({
  requestId: `r-${botId}`,
  providerId: "grok-bot",
  accountScopeId: "acct",
  botId,
  conversationId: null,
  kind: "question",
  title: "Which branch?",
  detail: null,
  options: [],
  allowFreeText: true,
  createdAt: "2026-11-25T12:00:00.000Z",
  expiresAt: null,
});

describe("botNeedsAttention", () => {
  it("ignores unread alone", () => {
    expect(botNeedsAttention(bot({ remoteBotId: "a", unreadCount: 4 }), [])).toBe(false);
  });

  it("counts waiting states, pending requests and provider asks", () => {
    expect(botNeedsAttention(bot({ remoteBotId: "a", status: "waiting_for_user" }), [])).toBe(true);
    expect(botNeedsAttention(bot({ remoteBotId: "a" }), [request("a")])).toBe(true);
    expect(botNeedsAttention(bot({ remoteBotId: "a" }), [request("b")])).toBe(false);
    expect(botNeedsAttention(bot({ remoteBotId: "a", metadata: { pendingAsks: 2 } }), [])).toBe(
      true,
    );
  });
});

it("lets the inbox raise a bot's mark, or quiet it when the user snoozed all it waits on", () => {
  const card = bot({ remoteBotId: "card" });
  const asking = bot({ remoteBotId: "asking", status: "waiting_for_user" });
  const plan = bot({ remoteBotId: "plan", status: "waiting_for_user" });
  const inbox = { card: true, asking: false } as Record<string, boolean | undefined>;
  const rows = crewRows(
    [card, asking, plan],
    [],
    "local",
    [],
    (row) => inbox[row.remoteBotId],
  ).rows;
  expect(Object.fromEntries(rows.map((row) => [row.bot.remoteBotId, row.needsYou]))).toEqual({
    card: true,
    asking: false,
    plan: true,
  });
});

it("keeps same-id bots, links and requests separate across hosts", () => {
  const local = bot({ providerId: "matter", accountScopeId: "local", remoteBotId: "a" });
  const environmentId = EnvironmentId.make("remote");
  const remote = { ...local, accountScopeId: environmentId, environmentId };
  const key = botPinKey(environmentId, "a");
  expect(botKey(local, "local")).not.toBe(botKey(remote, "local"));
  const waiting = { ...local, status: "waiting_for_approval" as const };
  const disconnected = { ...remote, disconnected: true, status: "offline" as const };
  const pins = withBotPin([key, "removed"], key, true);
  const ranked = crewRows([waiting, disconnected, disconnected], [], "local", pins);
  expect(ranked.needsCount).toBe(1);
  expect(ranked.rows).toMatchObject([
    { bot: disconnected, pinned: true, needsYou: false },
    { bot: waiting, pinned: false, needsYou: true },
  ]);
  expect(crewRows([waiting, remote], [], "local", withBotPin(pins, key, false)).rows[0]?.bot).toBe(
    waiting,
  );
  expect(
    botNeedsAttention(remote, [{ ...request("a"), providerId: "matter", accountScopeId: "local" }]),
  ).toBe(false);
  expect(matterBotLink(remote, "computer")).toMatchObject({
    params: { botId: "a" },
    search: { environmentId, tab: "computer" },
  });
});

it("keeps the latest remote roster through a late reload and disconnect, clearing it on disable", async () => {
  const environmentId = EnvironmentId.make("remote");
  const connection: PreparedConnection = {
    environmentId,
    label: "Remote",
    httpBaseUrl: "https://remote.example.test",
    socketUrl: "wss://remote.example.test/ws",
    httpAuthorization: null,
    target: new BearerConnectionTarget({
      environmentId,
      label: "Remote",
      connectionId: environmentId,
    }),
  };
  const access = Atom.make<PreparedConnection | "disconnected">(connection);
  const registry = AtomRegistry.make();
  const roster = createRemoteBotRoster(access);
  const native = bot({ providerId: "matter", accountScopeId: environmentId, remoteBotId: "a" });
  const started = Promise.withResolvers<void>();
  const stale = Promise.withResolvers<{ bots: BotIdentity[] }>();
  const loaded = Promise.withResolvers<void>();
  const disabled = Promise.withResolvers<void>();
  let enabled = true;
  let lists = 0;
  using _request = vi.spyOn(api, "matterApiRequest").mockImplementation((config, path) => {
    if (config.baseUrl !== connection.httpBaseUrl) throw new Error("Wrong host");
    if (path === "/api/mattr/addons") {
      return Promise.resolve({ addons: [{ manifest: { id: "matter-bots" }, state: { enabled } }] });
    }
    if (++lists === 1) {
      started.resolve();
      return stale.promise;
    }
    return Promise.resolve({
      bots: [native, { ...native, accountScopeId: "local" }, bot({ remoteBotId: "other" })],
    });
  });
  try {
    registry.mount(revisionedQuery(roster, "before create"));
    await started.promise;
    registry.subscribe(
      revisionedQuery(roster, "after create"),
      (value) => {
        if (value.bots.length > 0) loaded.resolve();
        if (value.status === "disabled") disabled.resolve();
      },
      { immediate: true },
    );
    await loaded.promise;
    stale.resolve({ bots: [] });
    await stale.promise;
    expect(registry.get(roster)).toEqual({ status: "enabled", bots: [native] });
    registry.set(access, "disconnected");
    expect(registry.get(roster)).toEqual({ status: "disconnected", bots: [native] });
    enabled = false;
    registry.set(access, connection);
    await disabled.promise;
    expect(registry.get(roster)).toEqual({ status: "disabled", bots: [] });
    expect(lists).toBe(2);
  } finally {
    registry.dispose();
  }
});

describe("crewRows", () => {
  it("labels matching names by local handle and separates paused from disconnected", () => {
    const river = bot({
      providerId: "matter",
      accountScopeId: "linux",
      name: "River",
      remoteBotId: "one",
      status: "offline",
      metadata: { handle: "river", activity: "offline" },
    });
    const copy = {
      ...river,
      remoteBotId: "two",
      metadata: { ...river.metadata, handle: "fieldwork" },
    };
    const other = { ...river, accountScopeId: "mac", disconnected: true };
    expect(
      crewRows([river, copy, other, other], [], "mac", []).rows.map(({ displayName, paused }) => [
        displayName,
        paused,
      ]),
    ).toEqual([
      ["River @river", true],
      ["River @fieldwork", true],
      ["River", false],
    ]);
    const lone = { ...river, remoteBotId: "lone", name: "Juniper" };
    expect(
      crewRows([river, other, lone], [], "mac", []).rows.map(({ bot, sharesName }) => [
        bot.accountScopeId + ":" + bot.name,
        sharesName,
      ]),
    ).toEqual([
      ["linux:River", true],
      ["mac:River", true],
      ["linux:Juniper", false],
    ]);
  });
  it("lifts working and unread Bots and keeps the rest in order", () => {
    const ranked = crewRows(
      [
        bot({ remoteBotId: "idle-1" }),
        bot({ remoteBotId: "unread", unreadCount: 1 }),
        bot({ remoteBotId: "idle-2" }),
        bot({ remoteBotId: "working", status: "working" }),
      ],
      [],
      "local",
      [],
    );
    expect(ranked.rows.map((entry) => entry.bot.remoteBotId)).toEqual([
      "working",
      "unread",
      "idle-1",
      "idle-2",
    ]);
  });
});

describe("hostDotTone", () => {
  it("shows no dot while connected and up to date", () => {
    expect(hostDotTone("connected", "up-to-date")).toBeNull();
    expect(hostDotTone(undefined, undefined)).toBeNull();
  });

  it("is blue for an update and red only when the connection is lost", () => {
    expect(hostDotTone("connected", "available")).toBe("update");
    expect(hostDotTone("connected", "downloaded")).toBe("update");
    expect(hostDotTone("connecting", undefined)).toBe("connecting");
    expect(hostDotTone("offline", "available")).toBe("error");
    expect(hostDotTone("backoff", undefined)).toBe("error");
  });
});

describe("shortHostLabel", () => {
  it("drops a possessive owner prefix", () => {
    expect(shortHostLabel("Alex’s MacBook Pro")).toBe("MacBook Pro");
    expect(shortHostLabel("Chris's Mac mini")).toBe("Mac mini");
    expect(shortHostLabel("build-server")).toBe("build-server");
  });
});
