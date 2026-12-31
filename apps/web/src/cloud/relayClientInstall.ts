import { CloudEnvironmentLinkError } from "@t3tools/client-runtime/cloud-link";
import { EnvironmentRegistry } from "@t3tools/client-runtime/connection";
import { request, runStream } from "@t3tools/client-runtime/rpc";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { getMessages, msg } from "gt-react";

import {
  finishRelayClientInstall,
  reportRelayClientInstallProgress,
  requestRelayClientInstallConfirmation,
} from "./relayClientInstallDialog";

const relayClientRpcError = (message: string) => (cause: unknown) =>
  new CloudEnvironmentLinkError({
    message,
    cause,
  });

// The host ends a stalled download by itself. These cover a host that stops answering.
const RELAY_CLIENT_STATUS_TIMEOUT = "15 seconds";
const RELAY_CLIENT_INSTALL_TIMEOUT = "15 minutes";

/** Installs the relay client on an environment that has none, once the user agrees. */
export const ensureRelayClientAvailable = Effect.fn("linkEnvironment.ensureRelayClientAvailable")(
  function* (
    environmentId: EnvironmentId,
  ): Effect.fn.Return<void, CloudEnvironmentLinkError, EnvironmentRegistry.EnvironmentRegistry> {
    const m = yield* Effect.promise(() => getMessages());
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const status = yield* registry
      .run(environmentId, request(WS_METHODS.cloudGetRelayClientStatus, {}))
      .pipe(
        Effect.timeout(RELAY_CLIENT_STATUS_TIMEOUT),
        Effect.mapError(relayClientRpcError(m(msg("Could not check relay client availability.")))),
      );
    if (status.status === "available") return;
    if (status.status === "unsupported") {
      return yield* new CloudEnvironmentLinkError({
        message: m(
          msg("Matter can’t install cloudflared, Cloudflare’s connection tool, on this machine."),
        ),
      });
    }

    const confirmed = yield* Effect.tryPromise({
      try: () => requestRelayClientInstallConfirmation(status.version),
      catch: relayClientRpcError(m(msg("Could not confirm relay client installation."))),
    });
    if (!confirmed) {
      return yield* new CloudEnvironmentLinkError({
        message: m(msg("Relay client installation was cancelled.")),
        declined: true,
      });
    }

    const installed = yield* registry
      .runStream(
        environmentId,
        runStream(WS_METHODS.cloudInstallRelayClient, {}).pipe(
          Stream.tap((event) => Effect.sync(() => reportRelayClientInstallProgress(event))),
        ),
      )
      .pipe(
        Stream.runLast,
        Effect.timeout(RELAY_CLIENT_INSTALL_TIMEOUT),
        Effect.mapError(relayClientRpcError(m(msg("Could not install the relay client.")))),
        Effect.ensuring(Effect.sync(finishRelayClientInstall)),
      );
    if (Option.isNone(installed) || installed.value.type !== "complete") {
      return yield* new CloudEnvironmentLinkError({
        message: m(msg("The relay client install completed without a final status.")),
      });
    }
    const installedStatus = installed.value.status;
    if (installedStatus.status !== "available") {
      return yield* new CloudEnvironmentLinkError({
        message:
          installedStatus.status === "unsupported"
            ? m(
                msg(
                  "Matter can’t install cloudflared, Cloudflare’s connection tool, on this machine.",
                ),
              )
            : m(msg("The relay client is still unavailable after installation.")),
      });
    }
  },
);
