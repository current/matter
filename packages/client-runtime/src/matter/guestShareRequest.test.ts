import { expect, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { GuestShareCreateInput } from "@t3tools/contracts/guestShare";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { PrimaryConnectionTarget } from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { RpcPermissionGuard } from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";
import { requestGuestShare } from "./guestShareRequest.ts";

const environmentId = EnvironmentId.make("studio");
const threadId = ThreadId.make("thread");

// An older host reads the request without the field it doesn't know, and makes an open link.
it.effect.each([
  { host: "older", hideEarlier: true, made: false },
  { host: "older", hideEarlier: false, made: true },
  { host: "current", hideEarlier: true, made: true },
])("asks a host for a link only when it can keep it: %o", ({ host, hideEarlier, made }) =>
  Effect.gen(function* () {
    const requests: Array<GuestShareCreateInput> = [];
    const session = {
      initialConfig: Effect.succeed({
        environment: {
          label: "Studio",
          capabilities: host === "current" ? { guestShareHideEarlier: true } : {},
        },
      } as unknown as ServerConfig),
      client: {
        [WS_METHODS.guestShareCreate]: (input: GuestShareCreateInput) =>
          Effect.sync(() => {
            requests.push(input);
            return {};
          }),
      },
    } as unknown as RpcSession;
    const exit = yield* requestGuestShare(
      { threadId, ...(hideEarlier ? { hideEarlier } : {}) },
      environmentId,
    ).pipe(
      Effect.provideService(RpcPermissionGuard, { authorize: () => Effect.void }),
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, {
        target: new PrimaryConnectionTarget({
          environmentId,
          label: "Studio",
          httpBaseUrl: "https://studio.example.test",
          wsBaseUrl: "wss://studio.example.test",
        }),
        session: yield* SubscriptionRef.make(Option.some(session)),
      } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"]),
      Effect.exit,
    );
    expect(requests.length).toBe(made ? 1 : 0);
    expect(Exit.isSuccess(exit)).toBe(made);
    if (Exit.isFailure(exit)) expect(String(exit.cause)).toContain("Studio needs a newer Matter");
  }),
);
