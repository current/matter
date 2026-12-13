import {
  MATTER_BOT_MAX_ARTIFACTS,
  MatterBot,
  MatterBotArtifactCreateRequest,
  MatterBotMemoryWriteRequest,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export type BotArchive = {
  readonly version: 1;
  readonly createdAt: string;
  readonly profile: Pick<MatterBot, "name" | "avatar" | "rolePrompt" | "usageCap">;
  readonly projectRequired: boolean;
  readonly memory: readonly { readonly path: string; readonly content: string }[];
  readonly artifacts: readonly (MatterBotArtifactCreateRequest & { readonly botReadOnly?: true })[];
};

const encoder = new TextEncoder();
// V1 authenticates the entire header (magic, version, salt, IV) as GCM additional data.
const signature = encoder.encode("MBOT\x01");
const saltEnd = signature.length + 16;
const headerBytes = saltEnd + 12;
const tagBytes = 16;
const plaintextLimit = 32 * 1024 * 1024;
export const BOT_ARCHIVE_MAX_BYTES = plaintextLimit + headerBytes + tagBytes;
export const BOT_ARCHIVE_MIN_PASSWORD = 12;

// Keep this allowlist in step with MatterBotStore.memoryPath.
const memoryPath =
  /^(?:IDENTITY\.md|MEMORY\.md|(?:topics|playbooks)\/[\w-][\w.-]{0,120}\.md|journal\/\d{4}-\d{2}-\d{2}\.md)$/;

const archiveSchema = Schema.Struct({
  version: Schema.Literal(1),
  createdAt: Schema.String.check(Schema.isMaxLength(24)),
  profile: Schema.Struct({
    name: MatterBot.fields.name,
    avatar: MatterBot.fields.avatar,
    rolePrompt: MatterBot.fields.rolePrompt,
    usageCap: MatterBot.fields.usageCap,
  }),
  projectRequired: Schema.Boolean,
  memory: Schema.Array(
    Schema.Struct({
      path: Schema.String.check(Schema.isPattern(memoryPath)),
      content: MatterBotMemoryWriteRequest.fields.content,
    }),
  ),
  artifacts: Schema.Array(
    Schema.Struct({
      ...MatterBotArtifactCreateRequest.fields,
      botReadOnly: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
});
const decodeArchive = Schema.decodeUnknownOption(Schema.toType(archiveSchema), {
  onExcessProperty: "error",
});

function check(valid: boolean): asserts valid {
  if (!valid) throw new Error("Invalid bot archive");
}

function validText(value: string) {
  return !value.includes("\0") && !/\p{Cs}/u.test(value);
}

function validField(value: string) {
  return validText(value) && value.trim() === value;
}

/** Validate a portable V1 snapshot without trimming, dropping extra fields or resolving assets. */
export function validateBotArchive(input: unknown): BotArchive {
  check(
    typeof input === "object" &&
      input !== null &&
      "memory" in input &&
      Array.isArray(input.memory) &&
      input.memory.length <= 512 &&
      "artifacts" in input &&
      Array.isArray(input.artifacts) &&
      input.artifacts.length <= MATTER_BOT_MAX_ARTIFACTS,
  );
  const decoded = decodeArchive(input);
  check(Option.isSome(decoded));
  const archive = decoded.value;
  const { createdAt, profile, memory, artifacts } = archive;
  check(new Date(createdAt).toJSON() === createdAt);
  check(
    profile.avatar.kind === "mascot" && validField(profile.name) && validField(profile.rolePrompt),
  );
  const paths = new Set<string>();
  for (const { path, content } of memory) {
    const key = path.toLowerCase();
    check(!paths.has(key) && validText(content));
    paths.add(key);
  }
  check(paths.has("identity.md") && paths.has("memory.md"));
  for (const { title, content } of artifacts) {
    check(validField(title) && validText(content) && encoder.encode(content).length <= 256 * 1024);
  }

  // Count escaped JSON a record at a time so an oversized export never allocates the full string.
  let bytes = encoder.encode(JSON.stringify({ ...archive, memory: [], artifacts: [] })).length;
  for (const items of [memory, artifacts]) {
    bytes += Math.max(0, items.length - 1);
    for (const item of items) {
      bytes += encoder.encode(JSON.stringify(item)).length;
      check(bytes <= plaintextLimit);
    }
  }
  return archive;
}

function archiveCrypto(password: string) {
  if (globalThis.isSecureContext === false || !globalThis.crypto?.subtle) {
    throw new Error("Bot archives require secure Web Crypto");
  }
  check(
    typeof password === "string" &&
      !/\p{Cs}/u.test(password) &&
      Array.from(password).length >= BOT_ARCHIVE_MIN_PASSWORD,
  );
  return globalThis.crypto;
}

async function cipher(
  crypto: Crypto,
  header: Uint8Array<ArrayBuffer>,
  password: string,
  usage: "encrypt" | "decrypt",
) {
  const bytes = encoder.encode(password);
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt: header.subarray(signature.length, saltEnd),
        iterations: 600_000,
      },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      [usage],
    );
    const algorithm = {
      name: "AES-GCM",
      iv: header.subarray(saltEnd),
      additionalData: header,
      tagLength: tagBytes * 8,
    };
    return { key, algorithm };
  } finally {
    bytes.fill(0);
  }
}

/** Seal a validated snapshot locally with a fresh salt and IV. Passwords are used verbatim. */
export async function sealBotArchive(archive: BotArchive, password: string): Promise<Blob> {
  const crypto = archiveCrypto(password);
  const snapshot = validateBotArchive(archive);
  const header = crypto.getRandomValues(new Uint8Array(headerBytes));
  header.set(signature);
  const { key, algorithm } = await cipher(crypto, header, password, "encrypt");
  const plaintext = encoder.encode(JSON.stringify(snapshot));
  try {
    const ciphertext = await crypto.subtle.encrypt(algorithm, key, plaintext);
    return new Blob([header, ciphertext], { type: "application/octet-stream" });
  } finally {
    plaintext.fill(0);
  }
}

/** Authenticate before parsing and return only the validated snapshot. Never expose parser details. */
export async function openBotArchive(file: Blob, password: string): Promise<BotArchive> {
  const crypto = archiveCrypto(password);
  check(file.size > headerBytes + tagBytes && file.size <= BOT_ARCHIVE_MAX_BYTES);
  const data = new Uint8Array(await file.arrayBuffer());
  check(data.length === file.size && signature.every((byte, i) => data[i] === byte));
  const header = data.subarray(0, headerBytes);
  const { key, algorithm } = await cipher(crypto, header, password, "decrypt");
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(algorithm, key, data.subarray(headerBytes)),
  );
  try {
    const json = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
    return validateBotArchive(JSON.parse(json));
  } catch {
    throw new Error("Invalid bot archive");
  } finally {
    plaintext.fill(0);
  }
}
