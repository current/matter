// oxlint-disable-next-line effecttsgo/node-builtin-import -- Node exports the Ed25519 key in the PKCS#8 and SPKI formats the relay imports.
import * as NodeCrypto from "node:crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";

const loadSecret = Effect.fn("StandaloneKeys.loadSecret")(function* (
  directory: string,
  name: string,
  generate: () => string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(directory, name);
  if (!(yield* fs.exists(file))) {
    // Publish a complete file without ever replacing a key another process just created.
    const temp = yield* fs.makeTempFileScoped({ directory });
    yield* fs.chmod(temp, 0o600);
    yield* fs.writeFileString(temp, generate());
    yield* fs.link(temp, file);
  }
  yield* fs.chmod(file, 0o600);
  return Redacted.make(yield* fs.readFileString(file));
}, Effect.scoped);

export const load = Effect.fn("StandaloneKeys.load")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 });
  const cloudMintPrivateKey = yield* loadSecret(directory, "cloud-mint.pem", () =>
    NodeCrypto.generateKeyPairSync("ed25519")
      .privateKey.export({ type: "pkcs8", format: "pem" })
      .toString(),
  );
  const key = NodeCrypto.createPublicKey(Redacted.value(cloudMintPrivateKey));
  const apnsDeliveryJobSigningSecret = yield* loadSecret(directory, "apns-job-secret", () =>
    NodeCrypto.randomBytes(32).toString("base64"),
  );
  const managedEndpointConnectorTokenKey = yield* loadSecret(directory, "connector-token-key", () =>
    NodeCrypto.randomBytes(32).toString("base64"),
  );
  if (key.asymmetricKeyType !== "ed25519" || !Redacted.value(apnsDeliveryJobSigningSecret).trim()) {
    return yield* Effect.die("Invalid standalone relay signing material");
  }
  return {
    cloudMintPrivateKey,
    cloudMintPublicKey: key.export({ type: "spki", format: "pem" }).toString(),
    apnsDeliveryJobSigningSecret,
    managedEndpointConnectorTokenKey,
  };
});
