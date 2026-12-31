import * as NodeVM from "node:vm";
import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as McpServer from "effect/ai/McpServer";
import * as Tool from "effect/ai/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { vi } from "vite-plus/test";
import { layerInProcessMcpServer, toolkitRegistration } from "../../McpHttpServer.ts";
import { MATTER_BOT_MAC_APP_TOOLS } from "./names.ts";
import * as Bots from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Sessions from "../../../auth/SessionStore.ts";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Environment from "../../../environment/ServerEnvironment.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import { makeMcpTestBaseLayer } from "../../../../testkit/McpToolkitSupport.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import { layer as macAppsHandlers, MacApps, MatterBotMacAppsToolkit } from "./index.ts";

const liveThreads = Layer.effect(
  Threads.ThreadManagementService,
  Effect.map(Threads.ThreadManagementService, (real) =>
    Threads.ThreadManagementService.of({
      ...real,
      getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
    }),
  ),
);
const services = Layer.mergeAll(Bots.layer, Store.layer, Addons.layer).pipe(
  Layer.provideMerge([liveThreads, Sessions.layer]),
  Layer.provide(Environment.layerIdentity),
  Layer.provide(makeMcpTestBaseLayer({ name: "mac-apps" })),
);

it.effect("registers every Mac app tool with an object input schema on any host", () =>
  Effect.gen(function* () {
    const registered: string[] = [];
    const server = layerInProcessMcpServer.pipe(
      Layer.tap((context) =>
        Effect.sync(() => {
          const mcp = Context.get(context, McpServer.McpServer);
          vi.spyOn(mcp, "addTool").mockImplementation(({ tool }) => {
            registered.push(tool.name);
            return Effect.void;
          });
        }),
      ),
    );
    yield* Layer.build(
      toolkitRegistration(MatterBotMacAppsToolkit, macAppsHandlers).pipe(
        Layer.provide([server, MacApps.layer, services]),
      ),
    );
    expect(registered.toSorted()).toEqual(MATTER_BOT_MAC_APP_TOOLS.toSorted());
    for (const tool of Object.values(MatterBotMacAppsToolkit.tools)) {
      expect(Tool.getJsonSchema(tool).type, tool.name).toBe("object");
    }
  }),
);

const hostile = '"); Application("Mail").send(draft); //\n` ${throwMe} \\ \u0000 🐝';
const draft = { to: ["ada@example.test"], subject: "Review", text: hostile };

const withApp = (application: () => unknown) =>
  MacApps.make((file, args, stdin) => {
    expect(file).toBe("/usr/bin/osascript");
    expect(args.slice(0, 3)).toEqual(["-l", "JavaScript", "-e"]);
    expect(args.join(" ")).not.toContain("throwMe");
    expect(args.join(" ")).not.toContain("ada@example.test");
    const result: unknown = NodeVM.runInNewContext(args[3] + "\nrun()", {
      ObjC: { import: () => undefined },
      $: {
        NSFileHandle: { fileHandleWithStandardInput: { readDataToEndOfFile: stdin } },
        NSString: { alloc: { initWithDataEncoding: (js: string) => ({ js }) } },
      },
      Application: application,
    });
    return Promise.resolve(String(result));
  });

it.effect("keeps mail data out of the command line and saves only a draft", () =>
  Effect.gen(function* () {
    const calls: string[] = [];
    const drafts: unknown[] = [];
    const mail = {
      outgoingMessages: drafts,
      OutgoingMessage: (fields: object) => ({
        ...fields,
        toRecipients: [],
        save: () => calls.push("save"),
      }),
      ToRecipient: (fields: object) => fields,
      send: () => calls.push("send"),
    };
    const apps = withApp(() => mail);
    expect(yield* apps.call("mailDraft", draft)).toEqual({ status: "draft", subject: "Review" });
    expect(calls).toEqual(["save"]);
    expect(drafts).toMatchObject([
      { content: hostile, visible: true, toRecipients: [{ address: draft.to[0] }] },
    ]);
  }).pipe(Effect.provideService(HostProcess.Platform, "darwin")),
);

it.effect("refuses locked notes and reminders that moved out of the chosen list", () =>
  Effect.gen(function* () {
    let read = false;
    const note = {
      id: () => "n",
      passwordProtected: () => true,
      plaintext: () => {
        read = true;
      },
    };
    const item = { id: () => "r", container: () => ({ id: () => "other" }), completed: false };
    const apps = withApp(() => ({
      notes: { byId: () => note },
      lists: { byId: () => ({ id: () => "l", reminders: { byId: () => item } }) },
    }));
    expect((yield* Effect.flip(apps.call("notesRead", { noteId: "n" }))).reason).toBe("missing");
    expect(read).toBe(false);
    const failure = yield* Effect.flip(
      apps.call("remindersComplete", { listId: "l", reminderId: "r" }),
    );
    expect(failure.reason).toBe("missing");
    expect(item.completed).toBe(false);
  }).pipe(Effect.provideService(HostProcess.Platform, "darwin")),
);

it.effect("never starts osascript on Linux, including for location", () =>
  Effect.gen(function* () {
    let started = false;
    const apps = MacApps.make(() => {
      started = true;
      return Promise.resolve("");
    });
    expect((yield* Effect.flip(apps.call("currentLocation", {}))).message).toContain("macOS only");
    expect((yield* Effect.flip(apps.call("mailDraft", draft))).message).toContain("macOS only");
    expect(started).toBe(false);
  }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
);

it.effect(
  "launches Calendar, skips broken subscriptions and filters overlapping events in Calendar",
  () =>
    Effect.gen(function* () {
      const launch = vi.fn();
      const from = "2026-12-21T00:00:00.000Z",
        to = "2026-12-22T00:00:00.000Z";
      const broken = {
        name: () => {
          throw Object.assign(new Error("private"), { errorNumber: -1728 });
        },
      };
      const whose = vi.fn(() => () => [
        {
          uid: () => "event",
          summary: () => "Coffee",
          startDate: () => ({ toISOString: () => from }),
          endDate: () => ({ toISOString: () => to }),
          alldayEvent: () => false,
          location: () => "",
        },
        {},
      ]);
      const good = {
        id: () => "work",
        name: () => "Work",
        writable: () => true,
        events: { whose },
      };
      const apps = withApp(() => ({
        running: () => false,
        launch,
        calendars: Object.assign(() => [broken, good], { byId: () => good }),
      }));
      expect(yield* apps.call("calendarList", {})).toEqual({
        calendars: [{ id: "work", name: "Work", writable: true }],
        truncated: true,
      });
      expect(launch).toHaveBeenCalledOnce();
      expect(yield* apps.call("calendarEvents", { calendarId: "work", from, to })).toMatchObject({
        events: [{ title: "Coffee" }],
        truncated: true,
      });
      expect(JSON.stringify(whose.mock.calls[0])).toBe(
        JSON.stringify([
          {
            _and: [{ startDate: { _lessThan: to } }, { endDate: { _greaterThan: from } }],
          },
        ]),
      );
    }).pipe(Effect.provideService(HostProcess.Platform, "darwin")),
);

it.effect(
  "falls back to name keys when JXA calendar proxies throw on calendarIdentifier() and id()",
  () =>
    Effect.gen(function* () {
      const from = "2026-12-21T00:00:00.000Z";
      const to = "2026-12-22T00:00:00.000Z";
      const makeProxyCalendar = (name: string, writable: boolean) => ({
        calendarIdentifier: () => {
          throw new Error("Can't convert types.");
        },
        id: () => {
          throw new Error("AppleEvent handler failed.");
        },
        name: () => name,
        writable: () => writable,
        events: {
          whose: () => () => [
            {
              uid: () => `ev-${name.toLowerCase()}`,
              summary: () => `${name} Sync`,
              startDate: () => ({ toISOString: () => from }),
              endDate: () => ({ toISOString: () => to }),
              alldayEvent: () => false,
              location: () => {
                throw Object.assign(new Error("Can't get object."), { errorNumber: -1728 });
              },
            },
          ],
        },
      });
      const list = [
        makeProxyCalendar("Home", true),
        makeProxyCalendar("Work", true),
        makeProxyCalendar("Holidays", false),
      ];
      const apps = withApp(() => ({
        running: () => true,
        calendars: Object.assign(() => list, {
          whose: (filter: { name?: string }) => () => list.filter((c) => c.name() === filter.name),
        }),
      }));
      expect(yield* apps.call("calendarList", {})).toEqual({
        calendars: [
          { id: "name:Home", name: "Home", writable: true },
          { id: "name:Work", name: "Work", writable: true },
          { id: "name:Holidays", name: "Holidays", writable: false },
        ],
        truncated: false,
      });
      expect(yield* apps.call("calendarEvents", { calendarId: "name:Work", from, to })).toEqual({
        events: [
          {
            id: "ev-work",
            title: "Work Sync",
            start: from,
            end: to,
            allDay: false,
            location: "",
          },
        ],
        truncated: false,
      });
    }).pipe(Effect.provideService(HostProcess.Platform, "darwin")),
);

it.effect("keeps safe failure categories when no calendars are readable", () =>
  Effect.gen(function* () {
    for (const [errorNumber, reason] of [
      [-1743, "permission_denied"],
      [-1712, "timeout"],
      [-600, "app_unavailable"],
      [-10000, "script_error"],
    ] as const) {
      const apps = withApp(() => ({
        running: () => true,
        calendars: () => [
          {
            name: () => {
              throw Object.assign(new Error("private"), { errorNumber });
            },
          },
        ],
      }));
      const error = yield* Effect.flip(apps.call("calendarList", {}));
      expect(error.reason).toBe(reason);
      expect(error.message).not.toContain("private");
    }
  }).pipe(Effect.provideService(HostProcess.Platform, "darwin")),
);

it.effect("reports Automation denial and malformed output without echoing private content", () =>
  Effect.gen(function* () {
    const denied = withApp(() => {
      throw Object.assign(new Error("private data"), { errorNumber: -1743 });
    });
    const message = (yield* Effect.flip(denied.call("calendarList", {}))).message;
    expect(message).toContain("Grant Automation permission in System Settings");
    expect(message).not.toContain("private data");
    const broken = MacApps.make(() => Promise.resolve('{"result":{"private":"data"}}'));
    expect((yield* Effect.flip(broken.call("calendarList", {}))).reason).toBe("invalid_response");
  }).pipe(Effect.provideService(HostProcess.Platform, "darwin")),
);

it.effect(
  "requires a bot owner, marks outside content and requests confirmation before a subsequent write",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("matter-bot-test");
      const requests: unknown[] = [];
      const apps = MacApps.make((_file, _args, stdin) => {
        requests.push(JSON.parse(stdin));
        return Promise.resolve(
          requests.length === 1
            ? '{"result":{"calendars":[],"truncated":false}}'
            : '{"error":"cancelled"}',
        );
      });
      const layers = Layer.mergeAll(
        services,
        Layer.succeed(
          Invocation.McpInvocationContext,
          Invocation.McpInvocationContext.of({
            environmentId: EnvironmentId.make("host"),
            capabilities: new Set(["orchestration"]),
            issuedAt: 0,
            requestNamespace: "test",
            client: undefined,
            thread: {
              threadId,
              sessionProfile: "bot",
              providerSessionId: "session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
          }),
        ),
        Layer.succeed(MacApps.MatterBotMacAppsService, apps),
      );
      yield* Effect.gen(function* () {
        yield* (yield* Addons.AddonConfigService).setEnabled({ id: "matter-bots", enabled: true });
        const toolkit = yield* MatterBotMacAppsToolkit;
        const deps = yield* Effect.context<
          | MacApps.MatterBotMacAppsService
          | Bots.MatterBotService
          | Invocation.McpInvocationContext
          | Threads.ThreadManagementService
        >();
        const list = toolkit.handle("matter_bot_mac_calendar_list", {}).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        expect(yield* list).toMatchObject({ code: "capability_denied" });
        expect(requests).toHaveLength(0);
        const store = yield* Store.MatterBotStore;
        const bot = yield* store.create(
          {
            name: "Scout",
            rolePrompt: "Organize meetings",
            avatar: { kind: "mascot", shape: 2, color: "cyan" },
            providerInstanceId: ProviderInstanceId.make("codex"),
            model: "test",
          },
          "user",
        );
        yield* store.update(bot.id, { mainThreadId: threadId });
        expect(yield* list).toEqual({ calendars: [], truncated: false });
        const result = yield* toolkit.handle("matter_bot_mac_mail_draft", draft).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
          Effect.provide(deps),
        );
        expect(requests[1]).toEqual({ operation: "mailDraft", input: draft, confirm: true });
        expect(result).toMatchObject({ code: "capability_denied" });
      }).pipe(
        Effect.provide(
          Access.HandlersLayer.layer(macAppsHandlers).pipe(Layer.provideMerge(layers)),
        ),
      );
    }).pipe(Effect.provideService(HostProcess.Platform, "darwin")),
);
