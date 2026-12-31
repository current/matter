import { expect, it } from "@effect/vitest";
import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_PHONE_SETTINGS } from "@t3tools/contracts/matterPhone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";

import * as Auth from "../auth/EnvironmentAuth.ts";
import * as ClaudeCloud from "../cloud/ClaudeCloudService.ts";
import * as Aside from "../matter/aside/AsideService.ts";
import * as Calendar from "../matter/bots/calendar/MatterBotCalendarService.ts";
import * as CalendarHttp from "../matter/bots/calendar/matterBotCalendarHttp.ts";
import * as Cards from "../matter/bots/cards/MatterBotCardService.ts";
import * as Gmail from "../matter/bots/gmail/MatterBotGmailService.ts";
import * as GmailHttp from "../matter/bots/gmail/matterBotGmailHttp.ts";
import * as Phone from "../matter/phone/PhoneCallService.ts";
import * as PhoneHttp from "../matter/phone/phoneHttp.ts";
import * as Addons from "./AddonConfigService.ts";
import * as BotsHttp from "./botsHttp.ts";
import * as Platform from "./BotsPlatformService.ts";

const phoneSettings = {
  settings: DEFAULT_PHONE_SETTINGS,
  tokenConfigured: false,
  geminiConfigured: false,
  deepgramConfigured: false,
  funnel: { available: false, on: false, url: null },
};

const setup = Effect.fnUntraced(function* (enabled = true) {
  const { handler, dispose } = HttpRouter.toWebHandler(
    Layer.mergeAll(
      BotsHttp.layerBotsRoutes,
      PhoneHttp.layer,
      GmailHttp.layer,
      CalendarHttp.layer,
    ).pipe(
      Layer.provideMerge(
        // oxlint-disable t3code/no-mock-soup-in-tests -- only the routes' own checks are under test; a request that passes them reaches a stub
        Layer.mergeAll(
          Layer.mock(Addons.AddonConfigService)({
            manifests: [],
            updateConfig: (_id, config) => Effect.succeed(config),
          }),
          Layer.mock(Platform.BotsPlatformService)({}),
          Layer.mock(ClaudeCloud.ClaudeCloudService)({}),
          Layer.mock(Aside.AsideService)({}),
          Layer.mock(Cards.MatterBotCardService)({}),
          Layer.mock(Phone.PhoneCallService)({
            enabled: Effect.succeed(enabled),
            getSettings: Effect.succeed(phoneSettings),
            updateSettings: () => Effect.succeed(phoneSettings),
            setFunnel: () => Effect.succeed(phoneSettings.funnel),
          }),
          Layer.mock(Gmail.MatterBotGmailService)({
            enabled: Effect.succeed(enabled),
            state: Effect.succeed({ mcp: true, accounts: [] }),
            discover: Effect.succeed({ accounts: [], incomplete: false }),
          }),
          Layer.mock(Calendar.MatterBotCalendarService)({
            enabled: Effect.succeed(enabled),
            state: Effect.succeed({ accounts: [] }),
            discover: Effect.succeed({ accounts: [], incomplete: false }),
          }),
          Layer.mock(Auth.EnvironmentAuth)({
            authenticateHttpRequest: ({ headers }) =>
              headers.authorization === undefined
                ? Effect.fail(new Auth.ServerAuthMissingCredentialError())
                : Effect.succeed({
                    sessionId: AuthSessionId.make("test"),
                    subject: "test",
                    method: "bearer-access-token" as const,
                    scopes: headers.authorization.split(" ") as AuthEnvironmentScope[],
                  }),
          }),
        ),
        // oxlint-enable t3code/no-mock-soup-in-tests
      ),
    ),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));
  return (route: string, scopes: ReadonlyArray<AuthEnvironmentScope> | null, body?: unknown) => {
    const [method, path] = route.split(" ") as [string, string];
    return Effect.promise(async () => {
      const response = await handler(
        new Request(`https://app.example.com/api/mattr/${path}`, {
          method,
          headers: {
            "content-type": "application/json",
            ...(scopes ? { authorization: scopes.join(" ") } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      );
      return response.status;
    });
  };
});

it.effect("asks for the scope that guards what each route changes", () =>
  Effect.gen(function* () {
    const request = yield* setup();
    const cases: ReadonlyArray<
      readonly [route: string, scopes: ReadonlyArray<AuthEnvironmentScope>, body?: unknown]
    > = [
      ["PUT phone/settings", ["settings:write", "providers:manage"], { maxMinutes: 5 }],
      ["POST phone/funnel", ["settings:write", "access:write"], { on: true }],
      ["GET phone/settings", ["orchestration:read"]],
      [
        "POST bot-gmail/discover",
        ["orchestration:read", "orchestration:operate", "settings:write"],
      ],
      ["GET bot-gmail", ["orchestration:read", "settings:write"]],
      [
        "POST bot-calendar/discover",
        ["orchestration:read", "orchestration:operate", "settings:write"],
      ],
      ["GET bot-calendar", ["orchestration:read", "settings:write"]],
    ];
    for (const [route, scopes, body] of cases) {
      expect(yield* request(route, scopes, body), route).toBe(200);
      for (const missing of scopes)
        expect(
          yield* request(
            route,
            scopes.filter((scope) => scope !== missing),
            body,
          ),
          `${route} without ${missing}`,
        ).toBe(403);
    }
  }).pipe(Effect.scoped),
);

it.effect("writes config only for the add-ons without a settings route of their own", () =>
  Effect.gen(function* () {
    const request = yield* setup();
    const write = (id: string) =>
      request("POST addons/config", ["settings:write"], { id, config: { cdpPort: 9222 } });
    expect(yield* write("grok-bot")).toBe(200);
    expect(yield* write("devin-bot")).toBe(200);
    for (const id of ["matter-phone", "matter-slack", "claude-cloud"])
      expect(yield* write(id), id).toBe(400);
  }).pipe(Effect.scoped),
);

it.effect("tells only signed-in callers whether an add-on is on", () =>
  Effect.gen(function* () {
    const request = yield* setup(false);
    expect(yield* request("GET phone/settings", null)).toBe(401);
    expect(yield* request("GET phone/settings", ["orchestration:read"])).toBe(404);
  }).pipe(Effect.scoped),
);

it.effect("answers a body past the limit with 413", () =>
  Effect.gen(function* () {
    const request = yield* setup();
    const body = { objective: "x".repeat(4 * 1024 * 1024) };
    expect(yield* request("PUT phone/settings", ["settings:write", "providers:manage"], body)).toBe(
      413,
    );
  }).pipe(Effect.scoped),
);
