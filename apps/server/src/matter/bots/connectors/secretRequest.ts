import { MatterBotApiInstall } from "@t3tools/contracts/matterBotConnections";
import * as Semaphore from "effect/Semaphore";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import { apiInstall, apiPrefix } from "./httpApiConnector.ts";
import { vault, failed } from "./connectorVault.ts";
import { MatterBotConnections } from "../connections/MatterBotConnections.ts";
import { unavailable } from "./connectorRegistry.ts";

export const secretTool = {
  name: "matter_bot_secret_request",
  description:
    "Ask the owner to save a bearer credential for a new HTTPS endpoint, or replace or remove a credential on an installed API connection. Pass only the destination. Never put credentials in tool arguments.",
  inputSchema: {
    type: "object" as const,
    properties: {
      destination: { type: "string" },
      action: { type: "string", enum: ["save", "replace", "remove"] },
    },
    required: ["destination", "action"],
    additionalProperties: false,
  },
};
export const SecretRequest = Schema.Struct({
  destination: Schema.String.check(Schema.isMaxLength(500)),
  action: Schema.Literals(["save", "replace", "remove"]),
});
const decode = Schema.decodeEffect(Schema.fromJsonString(MatterBotApiInstall));
export const makeSecrets = Effect.gen(function* () {
  const writes = yield* Semaphore.make(1);
  const secrets = yield* vault;
  const connections = yield* MatterBotConnections;
  const resolve = Effect.fn("BotSecret.resolve")(function* (
    bot: string,
    input: typeof SecretRequest.Type,
  ) {
    const { destination, action } = input;
    if (action === "save") {
      const config = { url: destination, format: "rest", auth: "bearer" } as const;
      const { server } = yield* Effect.try({
        try: () => apiInstall({ ...config, credential: "placeholder" }),
        catch: failed,
      });
      if ((yield* connections.list(bot)).some((c) => c.server === server))
        return yield* unavailable();
      return { server, config, revision: null };
    }
    const connection = (yield* connections.list(bot)).find((c) => c.server === destination);
    if (!destination.startsWith(apiPrefix) || !connection) return yield* unavailable();
    const config = yield* decode(yield* secrets.read(secrets.file(bot, destination)));
    if (config.auth === "none") return yield* unavailable();
    return { server: destination, config, revision: connection.updatedAt };
  });
  const apply = Effect.fn("BotSecret.apply")(function* (
    bot: string,
    input: typeof SecretRequest.Type,
    secret?: string,
    expectedRevision?: string | null,
  ) {
    const { server, config, revision } = yield* resolve(bot, input);
    if (expectedRevision !== undefined && expectedRevision !== revision)
      return yield* unavailable();
    const file = secrets.file(bot, server);
    if (input.action === "remove") {
      yield* connections.remove(bot, server);
      yield* secrets.remove(file);
      return "Credential and API connection removed.";
    }
    if (!secret?.trim() || /[\r\n]/.test(secret)) return yield* unavailable();
    const install = { ...config, credential: secret };
    const { tools } = yield* Effect.try({ try: () => apiInstall(install), catch: failed });
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    if (input.action === "replace") {
      const updated = yield* connections.update(bot, server, (current) =>
        current && current.updatedAt === revision ? { ...current, updatedAt } : null,
      );
      if (!updated) return yield* unavailable();
    }
    yield* secrets.save(file, install);
    if (input.action === "save")
      yield* connections.save(bot, {
        server,
        tools,
        listError: null,
        updatedAt,
      });
    return "Credential saved.";
  }, writes.withPermit);
  return { resolve, apply };
});
