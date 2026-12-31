import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  exceedsMatterArtifactLimit,
  MATTER_BOT_MAX_ARTIFACTS,
  MatterBotArtifactCreateRequest,
} from "@t3tools/contracts/matterBotArtifacts";
import {
  MATTER_BOT_MEMORY_PATH_PATTERN,
  MatterBot,
  MatterBotMemoryWriteRequest,
  MatterBotReplyMode,
  MatterBotScratchpadItem,
} from "@t3tools/contracts/matterNativeBots";
import {
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  ScheduledTask,
  ScheduledTaskSendMode,
  ScheduledTaskThreadMode,
} from "@t3tools/contracts/scheduledTask";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const PortableRoutineScheduleSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("interval"),
    everyMs: Schema.Int.check(Schema.isGreaterThanOrEqualTo(MIN_SCHEDULED_TASK_INTERVAL_MS)),
  }),
  Schema.Struct({
    type: Schema.Literal("fixed_time"),
    timeOfDay: TrimmedNonEmptyString.check(Schema.isPattern(/^([01]?\d|2[0-3]):([0-5]\d)$/)),
    weekdays: Schema.optionalKey(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
    ),
  }),
]);

export type BotArchiveScratchpadItem = {
  readonly title: string;
  readonly notes: string;
};

export type BotArchiveRoutine = {
  readonly title: string;
  readonly prompt: string;
  readonly schedule: typeof PortableRoutineScheduleSchema.Type;
  readonly inChat?: boolean;
  readonly threadMode?: ScheduledTaskThreadMode;
  readonly sendMode?: ScheduledTaskSendMode;
  readonly artifactIndex?: number;
};

export type BotArchiveV1 = {
  readonly version: 1;
  readonly createdAt: string;
  readonly profile: Pick<MatterBot, "name" | "avatar" | "rolePrompt" | "usageCap">;
  readonly projectRequired: boolean;
  readonly memory: readonly { readonly path: string; readonly content: string }[];
  readonly artifacts: readonly (MatterBotArtifactCreateRequest & { readonly botReadOnly?: true })[];
};

export type BotArchiveV2 = {
  readonly version: 2;
  readonly createdAt: string;
  readonly profile: Pick<
    MatterBot,
    "name" | "avatar" | "rolePrompt" | "usageCap" | "description" | "replyMode" | "dailyCheckIns"
  >;
  readonly projectRequired: boolean;
  readonly memory: readonly { readonly path: string; readonly content: string }[];
  readonly artifacts: readonly (MatterBotArtifactCreateRequest & { readonly botReadOnly?: true })[];
  readonly scratchpad?: readonly BotArchiveScratchpadItem[];
  readonly routines?: readonly BotArchiveRoutine[];
};

export type BotArchive = BotArchiveV1 | BotArchiveV2;

const encoder = new TextEncoder();
// V1 header authenticates magic, envelope version, salt, and IV as GCM additional data.
const signature = encoder.encode("MBOT\x01");
const saltEnd = signature.length + 16;
const headerBytes = saltEnd + 12;
const tagBytes = 16;
const plaintextLimit = 32 * 1024 * 1024;
export const BOT_ARCHIVE_MAX_BYTES = plaintextLimit + headerBytes + tagBytes;
export const BOT_ARCHIVE_MIN_PASSWORD = 12;
const MAX_SCRATCHPAD_ITEMS = 200;
const MAX_ROUTINES = 100;

const memorySchema = Schema.Array(
  Schema.Struct({
    path: Schema.String.check(Schema.isPattern(MATTER_BOT_MEMORY_PATH_PATTERN)),
    content: MatterBotMemoryWriteRequest.fields.content,
  }),
);
const artifactsSchema = Schema.Array(
  Schema.Struct({
    ...MatterBotArtifactCreateRequest.fields,
    botReadOnly: Schema.optionalKey(Schema.Literal(true)),
  }),
);
const scratchpadSchema = Schema.Array(
  Schema.Struct({
    title: MatterBotScratchpadItem.fields.title,
    notes: MatterBotScratchpadItem.fields.notes,
  }),
);
const routinesSchema = Schema.Array(
  Schema.Struct({
    title: ScheduledTask.fields.title,
    prompt: ScheduledTask.fields.prompt,
    schedule: PortableRoutineScheduleSchema,
    inChat: Schema.optionalKey(Schema.Boolean),
    threadMode: Schema.optionalKey(ScheduledTaskThreadMode),
    sendMode: Schema.optionalKey(ScheduledTaskSendMode),
    artifactIndex: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  }),
);

const archiveV1Schema = Schema.Struct({
  version: Schema.Literal(1),
  createdAt: Schema.String.check(Schema.isMaxLength(24)),
  profile: Schema.Struct({
    name: MatterBot.fields.name,
    avatar: MatterBot.fields.avatar,
    rolePrompt: MatterBot.fields.rolePrompt,
    usageCap: MatterBot.fields.usageCap,
  }),
  projectRequired: Schema.Boolean,
  memory: memorySchema,
  artifacts: artifactsSchema,
});

const archiveV2Schema = Schema.Struct({
  version: Schema.Literal(2),
  createdAt: Schema.String.check(Schema.isMaxLength(24)),
  profile: Schema.Struct({
    name: MatterBot.fields.name,
    avatar: MatterBot.fields.avatar,
    rolePrompt: MatterBot.fields.rolePrompt,
    usageCap: MatterBot.fields.usageCap,
    description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(280))),
    replyMode: Schema.optionalKey(MatterBotReplyMode),
    dailyCheckIns: Schema.optionalKey(Schema.Boolean),
  }),
  projectRequired: Schema.Boolean,
  memory: memorySchema,
  artifacts: artifactsSchema,
  scratchpad: Schema.optionalKey(scratchpadSchema),
  routines: Schema.optionalKey(routinesSchema),
});

const archiveSchema = Schema.Union([archiveV1Schema, archiveV2Schema]);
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

/** Validate a portable V1 or V2 snapshot without trimming, dropping extra fields or resolving assets. */
export function validateBotArchive(input: unknown): BotArchive {
  check(
    typeof input === "object" &&
      input !== null &&
      "memory" in input &&
      Array.isArray(input.memory) &&
      input.memory.length <= 512 &&
      "artifacts" in input &&
      Array.isArray(input.artifacts) &&
      input.artifacts.length <= MATTER_BOT_MAX_ARTIFACTS &&
      (!("scratchpad" in input) ||
        input.scratchpad === undefined ||
        (Array.isArray(input.scratchpad) && input.scratchpad.length <= MAX_SCRATCHPAD_ITEMS)) &&
      (!("routines" in input) ||
        input.routines === undefined ||
        (Array.isArray(input.routines) && input.routines.length <= MAX_ROUTINES)),
  );
  const decoded = decodeArchive(input);
  check(Option.isSome(decoded));
  const archive = decoded.value;
  const { createdAt, profile, memory, artifacts } = archive;
  check(new Date(createdAt).toJSON() === createdAt);
  check(
    profile.avatar.kind === "mascot" && validField(profile.name) && validField(profile.rolePrompt),
  );
  if (archive.version === 2 && archive.profile.description !== undefined) {
    check(validText(archive.profile.description));
  }
  const paths = new Set<string>();
  for (const { path, content } of memory) {
    const key = path.toLowerCase();
    check(!paths.has(key) && validText(content));
    paths.add(key);
  }
  check(paths.has("identity.md") && paths.has("memory.md"));
  for (const { title, content } of artifacts) {
    check(validField(title) && validText(content) && !exceedsMatterArtifactLimit(content));
  }
  const scratchpad = archive.version === 2 ? (archive.scratchpad ?? []) : [];
  for (const item of scratchpad) {
    check(validField(item.title) && validText(item.notes));
  }
  const routines = archive.version === 2 ? (archive.routines ?? []) : [];
  for (const routine of routines) {
    check(
      validField(routine.title) &&
        validField(routine.prompt) &&
        (routine.artifactIndex === undefined ||
          (routine.artifactIndex >= 0 && routine.artifactIndex < artifacts.length)),
    );
  }

  // Count escaped JSON a record at a time so an oversized export never allocates the full string.
  const shell =
    archive.version === 2
      ? {
          ...archive,
          memory: [],
          artifacts: [],
          ...(archive.scratchpad ? { scratchpad: [] } : {}),
          ...(archive.routines ? { routines: [] } : {}),
        }
      : { ...archive, memory: [], artifacts: [] };
  let bytes = encoder.encode(JSON.stringify(shell)).length;
  for (const items of [memory, artifacts, scratchpad, routines]) {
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
