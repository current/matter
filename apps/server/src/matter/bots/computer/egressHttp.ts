import { managedCapabilityDenial } from "@t3tools/contracts/managedPolicy";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Socket from "effect/socket/Socket";
import { EnvironmentAuth } from "../../../auth/EnvironmentAuth.ts";
import { AddonConfigService, layer as addonLayer } from "../../../bots/AddonConfigService.ts";
import { ServerSettingsService } from "../../../serverSettings.ts";
import { publicAddresses } from "../../../htmlRender/publicProxy.ts";
import { BOT_EGRESS_PATH } from "./egress.ts";

const pump = Effect.fnUntraced(function* (source: Socket.Socket, target: Socket.Socket) {
  const reader = yield* source.reader;
  const writer = yield* target.writer;
  while (true) yield* writer.writeAll(yield* reader.pull);
});

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const addons = yield* AddonConfigService;
    return HttpRouter.add(
      "GET",
      BOT_EGRESS_PATH,
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        if ((yield* HostProcess.Platform) !== "darwin" || request.headers.origin)
          return HttpServerResponse.empty({ status: 403 });
        const auth = yield* EnvironmentAuth;
        const settings = yield* ServerSettingsService;
        const allowed = Effect.gen(function* () {
          const link = yield* auth.authenticateMcpClient(request);
          const ceiling = settings.managedPolicy?.limits?.maxRuntimeMode;
          return (
            link.peerLink &&
            link.access === "full-access" &&
            (!ceiling || ceiling === "full-access") &&
            managedCapabilityDenial(settings.managedPolicy, "linkedEnvironments") === undefined &&
            (yield* addons.isEnabled("matter-bots"))
          );
        }).pipe(Effect.orElseSucceed(() => false));
        if (!(yield* allowed)) return HttpServerResponse.empty({ status: 403 });
        if (!request.headers.upgrade) return HttpServerResponse.empty({ status: 204 });
        if (request.headers.upgrade.toLowerCase() !== "websocket")
          return HttpServerResponse.empty({ status: 400 });
        const params = new URLSearchParams(request.url.split("?")[1]);
        const host = (params.get("host") ?? "").replace(/^\[|\]$/g, "");
        const port = Number(params.get("port"));
        if (
          !host ||
          host.length > 253 ||
          !/^[a-z\d.:-]+$/i.test(host) ||
          (port !== 80 && port !== 443)
        )
          return HttpServerResponse.empty({ status: 400 });
        const networkInterfaces = yield* HostProcess.NetworkInterfaces;
        const addresses = yield* Effect.promise(() =>
          publicAddresses(host, new Map(), networkInterfaces),
        );
        const address = addresses?.find((a) => a.family === 4) ?? addresses?.[0];
        if (!address) return HttpServerResponse.empty({ status: 403 });
        const upstream = yield* NodeSocket.makeNet({
          host: address.address,
          port,
          openTimeout: "8 seconds",
        });
        const remote = yield* upstream.reader;
        const client = yield* request.upgrade;
        const revoked = allowed.pipe(
          Effect.repeat({ schedule: Schedule.spaced("5 seconds"), until: (value) => !value }),
        );
        yield* Effect.raceFirst(
          Effect.raceFirst(
            pump(client, upstream),
            Effect.gen(function* () {
              const writer = yield* client.writer;
              while (true) yield* writer.writeAll(yield* remote.pull);
            }),
          ),
          revoked,
        );
        return HttpServerResponse.empty();
      }).pipe(
        Effect.scoped,
        Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 502 })),
      ),
    );
  }),
).pipe(Layer.provide(addonLayer));
