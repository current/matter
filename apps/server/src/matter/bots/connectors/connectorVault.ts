// oxlint-disable effecttsgo/node-builtin-import -- Authenticated encryption for the host secret store.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import { ServerSecretStore } from "../../../auth/ServerSecretStore.ts";
import * as Schema from "effect/Schema";
import { MatterBotError } from "../MatterBotStore.ts";
export const failed = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const vault = Effect.gen(function* () {
  const store = yield* ServerSecretStore;
  const file = (bot: string, server: string) =>
    "connector-" +
    NodeCrypto.createHash("sha256")
      .update(JSON.stringify([bot, server]))
      .digest("hex");
  const key = store.getOrCreateRandom("matter-connector-key", 32);
  const save = Effect.fn("ConnectorVault.save")(function* (name: string, token: unknown) {
    const iv = NodeCrypto.randomBytes(12);
    const cipher = NodeCrypto.createCipheriv("aes-256-gcm", yield* key, iv);
    cipher.setAAD(Buffer.from(name));
    const ciphertext = Buffer.concat([cipher.update(yield* encode(token)), cipher.final()]);
    yield* store.set(name, Buffer.concat([iv, cipher.getAuthTag(), ciphertext]));
  });
  const read = Effect.fn("ConnectorVault.read")(function* (name: string) {
    const bytes = yield* store.get(name);
    if (bytes._tag === "None") return yield* new MatterBotError({ reason: "not_found" });
    const b = bytes.value,
      k = yield* key;
    const raw = yield* Effect.try({
      catch: failed,
      try: () => {
        const cipher = NodeCrypto.createDecipheriv("aes-256-gcm", k, b.slice(0, 12));
        cipher.setAAD(Buffer.from(name));
        cipher.setAuthTag(b.slice(12, 28));
        return Buffer.concat([cipher.update(b.slice(28)), cipher.final()]).toString();
      },
    });
    return raw;
  });
  return { save, read, file, remove: store.remove };
});
