import {
  ASIDE_ADDON_ID,
  ASIDE_HTTP_ROUTES,
  type AsideChild,
  AsideEffort,
  type AsideOptionsResponse,
  AsidePermission,
  AsideSpeed,
  type AsideErrorCode,
  type AsideLaunchRequest,
  type AsideLaunchResponse,
  type AsideSendRequest,
  type AsideSession,
  type AsideSessionActionRequest,
  type AsideSessionModel,
  AsideSessionStatus,
  type AsideSettingsPatch,
  type AsideStatusResponse,
  type AsideTranscriptResponse,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as AddonConfigService from "../../bots/AddonConfigService.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ProcessRunner from "../../processRunner.ts";
import {
  type AsideSessionRow,
  type AsideStore,
  AsideStoreUnavailable,
  type AsideTurnSummary,
  makeAsideStore,
} from "./asideStore.ts";
import { type AsideActivity, type AsideChildState, mapAsideEvents } from "./asideTranscript.ts";

/**
 * Matter's Aside add-on: Aside browser chats read from Aside's own event log (read-only) and
 * driven through the `aside` CLI. Nothing is stored and nothing runs in the background; clients
 * poll the transcript route.
 */

export class AsideError extends Schema.TaggedError<AsideError>()("AsideError", {
  code: Schema.String,
  message: Schema.String,
}) {}

const fail = (code: AsideErrorCode, message: string) =>
  Effect.fail(new AsideError({ code, message }));

const DISABLED_MESSAGE = "The Aside add-on is off. Turn it on in Settings → Add-ons.";
const CLI_MISSING_MESSAGE =
  "The aside command was not found. Install it from Aside's Settings, or check ~/.local/bin/aside.";

// The CLI waits this long for a run before printing the session id; the run keeps going in Aside.
const DETACH_AFTER = "3s";
const QUICK_TIMEOUT_MS = 10_000;
const DETACHED_TIMEOUT_MS = 30_000;
const ERROR_PREVIEW_CHARS = 400;
const TITLE_MAX_CHARS = 60;
// Aside is macOS-only, so PATH splits on ":".
const PATH_ENV = Config.String("PATH").pipe(Config.withDefault(""));
const MEDIA_HASH_PATTERN = /^[0-9a-f]{64}$/;
const PROFILE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const MODEL_LIST_LIMIT = 12;

const mediaPath = (sessionId: string, ref: string) =>
  ASIDE_HTTP_ROUTES.media
    .split(" ", 2)[1]!
    .replace(":id", encodeURIComponent(sessionId))
    .replace(":hash", ref.replace(/^media\//, ""));

/** The image type from its first bytes; null for anything else, which is never served. */
const sniffImageType = (bytes: Uint8Array): string | null => {
  const starts = (...signature: ReadonlyArray<number>) =>
    signature.every((byte, index) => bytes[index] === byte);
  if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45) return "image/webp";
  return null;
};

const SESSION_ID_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/;

export class AsideService extends Context.Service<
  AsideService,
  {
    readonly getStatus: () => Effect.Effect<AsideStatusResponse>;
    readonly updateSettings: (
      patch: AsideSettingsPatch,
    ) => Effect.Effect<AsideStatusResponse, AsideError>;
    readonly listSessions: () => Effect.Effect<ReadonlyArray<AsideSession>, AsideError>;
    readonly getTranscript: (input: {
      readonly sessionId: string;
      readonly sinceRev?: number;
    }) => Effect.Effect<AsideTranscriptResponse, AsideError>;
    readonly getMedia: (input: {
      readonly sessionId: string;
      readonly hash: string;
    }) => Effect.Effect<{ readonly bytes: Uint8Array; readonly mimeType: string }, AsideError>;
    readonly getOptions: () => Effect.Effect<AsideOptionsResponse, AsideError>;
    readonly launch: (
      request: AsideLaunchRequest,
    ) => Effect.Effect<AsideLaunchResponse, AsideError>;
    readonly send: (request: AsideSendRequest) => Effect.Effect<void, AsideError>;
    readonly act: (request: AsideSessionActionRequest) => Effect.Effect<void, AsideError>;
  }
>()("t3/matter/aside/AsideService") {}

const get = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value : null;

const preview = (text: string) => {
  const trimmed = text.trim();
  return trimmed.length > ERROR_PREVIEW_CHARS
    ? `…${trimmed.slice(-(ERROR_PREVIEW_CHARS - 1))}`
    : trimmed;
};

const isoFromSeconds = (seconds: number) =>
  DateTime.formatIso(DateTime.makeUnsafe(Math.max(0, seconds) * 1000));

const isStoreUnavailable = Schema.is(AsideStoreUnavailable);
const decodeStatus = Schema.decodeUnknownOption(AsideSessionStatus);

const sessionModel = (value: unknown): AsideSessionModel | null => {
  const provider = str(get(value, "provider"));
  const modelId = str(get(value, "modelId"));
  if (provider === null || modelId === null) return null;
  return { provider, modelId, thinkingLevel: str(get(value, "thinkingLevel")) };
};

/** Events lead; Aside's own status corrects a turn its log left open (a crash, a stop). */
const combinedActivity = (status: string, fromEvents: AsideActivity): AsideActivity => {
  if (fromEvents !== "running" && fromEvents !== "needs_input") {
    return status === "errored" ? "failed" : fromEvents;
  }
  if (status === "errored") return "failed";
  if (status === "idle" || status === "interrupted") return "idle";
  return fromEvents;
};

const turnActivity = (turn: AsideTurnSummary | undefined): AsideActivity =>
  turn === undefined
    ? "idle"
    : turn.open
      ? turn.waitingOnQuestion
        ? "needs_input"
        : "running"
      : turn.status === "failed"
        ? "failed"
        : "idle";

/** The last JSON object a CLI printed on stdout. */
const parseJsonOutput = (stdout: string): unknown => {
  const lines = stdout.trim().split("\n").reverse();
  for (const line of [stdout.trim(), ...lines]) {
    try {
      const parsed: unknown = JSON.parse(line.trim());
      if (typeof parsed === "object" && parsed !== null) return parsed;
    } catch {
      // keep looking
    }
  }
  return null;
};

const defaultTitle = (prompt: string) => {
  // A leading dash would read as a flag.
  const firstLine = (prompt.trim().split("\n", 1)[0] ?? "").replace(/^[\s-]+/, "");
  if (firstLine.length === 0) return "Matter task";
  return firstLine.length > TITLE_MAX_CHARS
    ? `${firstLine.slice(0, TITLE_MAX_CHARS - 1)}…`
    : firstLine;
};

const make = Effect.gen(function* () {
  const addons = yield* AddonConfigService.AddonConfigService;
  const processes = yield* ProcessRunner.ProcessRunner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const store: AsideStore = makeAsideStore();
  // Chats started here since the server started; `--agent other` marks the rest.
  const launchedHere = new Set<string>();

  const resolveBinary = Effect.gen(function* () {
    const pathEnv = yield* PATH_ENV.pipe(Effect.orElseSucceed(() => ""));
    const dirs = pathEnv.split(":").filter((dir) => dir.length > 0);
    for (const candidate of [
      ...dirs.map((dir) => path.join(dir, "aside")),
      path.join(home, ".local", "bin", "aside"),
    ]) {
      if (yield* fileSystem.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
        return candidate;
      }
    }
    return null;
  });

  const runCli = Effect.fn("AsideService.runCli")(function* (
    args: ReadonlyArray<string>,
    timeoutMs = QUICK_TIMEOUT_MS,
  ) {
    const binary = yield* resolveBinary;
    if (binary === null) return yield* fail("cli_missing", CLI_MISSING_MESSAGE);
    const result = yield* processes
      .run({
        command: binary,
        args,
        cwd: home,
        timeout: Duration.millis(timeoutMs),
        outputMode: "truncate",
        timeoutBehavior: "timedOutResult",
      })
      .pipe(
        Effect.mapError(
          (error) => new AsideError({ code: "cli_failed", message: preview(error.message) }),
        ),
      );
    if (result.timedOut) {
      return yield* fail("cli_failed", "The aside command did not answer in time.");
    }
    return {
      exitCode: result.code === null ? null : Number(result.code),
      stdout: result.stdout,
      stderr: result.stderr,
      json: parseJsonOutput(result.stdout),
    };
  });

  const cliFailure = (
    result: { readonly stdout: string; readonly stderr: string; readonly json: unknown },
    fallback: string,
  ) => {
    const detail = str(get(result.json, "error")) ?? (preview(result.stderr) || fallback);
    return /session not found/i.test(detail)
      ? fail("not_found", "Aside has no such chat.")
      : fail("cli_failed", preview(detail));
  };

  const fromStore = <A>(read: () => A) =>
    Effect.try({
      try: read,
      catch: (cause) =>
        new AsideError({
          code: "transcripts_unavailable",
          message: isStoreUnavailable(cause)
            ? cause.detail
            : "Aside's chat history could not be read.",
        }),
    });

  const requireEnabled = Effect.gen(function* () {
    if (!(yield* addons.isEnabled(ASIDE_ADDON_ID))) {
      return yield* fail("addon_disabled", DISABLED_MESSAGE);
    }
  });

  const requireSessionId = (id: string) =>
    SESSION_ID_PATTERN.test(id)
      ? Effect.void
      : fail("invalid_request", "That is not an Aside chat id.");

  const toSession = (row: AsideSessionRow, activity: AsideActivity): AsideSession => {
    const trigger = row.trigger;
    const source = str(get(trigger, "source")) ?? str(get(trigger, "type"));
    const callerAgent = str(get(get(trigger, "caller"), "agent"));
    return {
      id: row.id,
      parentId: row.parentId,
      title: row.title,
      status: decodeStatus(row.status).pipe((option) =>
        option._tag === "Some" ? option.value : "unknown",
      ),
      activity,
      model: sessionModel(row.model),
      source,
      startedInMatter: launchedHere.has(row.id) || (source === "cli" && callerAgent === "other"),
      onAsideChatList: !row.ephemeral,
      createdAt: isoFromSeconds(row.createdAt),
      updatedAt: isoFromSeconds(row.updatedAt),
      readAt: row.readAt === null ? null : isoFromSeconds(row.readAt),
    };
  };

  const readSaveSessions = runCli(["settings", "get"]).pipe(
    Effect.map((result) => {
      const value = get(result.json, "saveSessions");
      return typeof value === "boolean" ? value : null;
    }),
    Effect.orElseSucceed(() => null),
  );

  const getStatus = Effect.fn("AsideService.getStatus")(function* () {
    const enabled = yield* addons.isEnabled(ASIDE_ADDON_ID);
    const version = yield* runCli(["--version"]).pipe(
      Effect.map((result) =>
        result.exitCode === 0 ? (str(result.stdout.trim().split("\n", 1)[0]) ?? "") : null,
      ),
      Effect.catch((error) => Effect.succeed(error.code === "cli_missing" ? undefined : null)),
    );
    const cliAvailable = typeof version === "string";
    const saveSessions = cliAvailable ? yield* readSaveSessions : null;
    const transcriptsAvailable = store.available();
    const problem =
      version === undefined
        ? CLI_MISSING_MESSAGE
        : !cliAvailable
          ? "The aside command did not answer."
          : !transcriptsAvailable
            ? "Aside's chat history could not be read. Open Aside once, then try again."
            : null;
    return {
      enabled,
      cliAvailable,
      cliVersion: cliAvailable && version.length > 0 ? version : null,
      transcriptsAvailable,
      saveSessions,
      problem,
    } satisfies AsideStatusResponse;
  });

  const updateSettings = Effect.fn("AsideService.updateSettings")(function* (
    patch: AsideSettingsPatch,
  ) {
    yield* requireEnabled;
    const result = yield* runCli([
      "settings",
      "save-sessions",
      patch.saveSessions ? "enable" : "disable",
    ]);
    if (result.exitCode !== 0) return yield* cliFailure(result, "Aside did not save the setting.");
    return yield* getStatus();
  });

  const listSessions = Effect.fn("AsideService.listSessions")(function* () {
    yield* requireEnabled;
    const rows = yield* fromStore(() => store.listSessions());
    // A missing event log only costs the activity; the list still shows.
    const turns = yield* fromStore(() => store.latestTurns(rows.map((row) => row.id))).pipe(
      Effect.orElseSucceed(() => new Map<string, AsideTurnSummary>()),
    );
    return rows.map((row) =>
      toSession(row, combinedActivity(row.status, turnActivity(turns.get(row.id)))),
    );
  });

  const activityOf = (
    row: AsideSessionRow,
    turns: ReadonlyMap<string, AsideTurnSummary>,
  ): AsideActivity => combinedActivity(row.status, turnActivity(turns.get(row.id)));

  const getTranscript = Effect.fn("AsideService.getTranscript")(function* (input: {
    readonly sessionId: string;
    readonly sinceRev?: number;
  }) {
    yield* requireEnabled;
    yield* requireSessionId(input.sessionId);
    const row = yield* fromStore(() => store.getSession(input.sessionId));
    if (row === null) return yield* fail("not_found", "Aside has no such chat.");
    const childRows = yield* fromStore(() => store.listChildren(input.sessionId));
    // Read before the logs, so a revision never claims events the answer lacks.
    const rev = yield* fromStore(() =>
      store.revision([input.sessionId, ...childRows.map((child) => child.id)]),
    );
    if (input.sinceRev === rev) {
      const turns = yield* fromStore(() => store.latestTurns([input.sessionId]));
      return {
        session: toSession(row, activityOf(row, turns)),
        rev,
        unchanged: true,
        turnItems: [],
        pendingQuestion: null,
        workStartedAt: null,
      } satisfies AsideTranscriptResponse;
    }
    const childTurns = yield* fromStore(() =>
      store.latestTurns(childRows.map((child) => child.id)),
    );
    const children: Array<AsideChild> = [];
    const childStates = new Map<string, AsideChildState>();
    for (const child of childRows) {
      const activity = activityOf(child, childTurns);
      const running = activity === "running" || activity === "needs_input";
      const session = toSession(child, activity);
      children.push({
        id: child.id,
        title: child.title,
        status: session.status,
        activity,
        model: session.model,
        startedAt: session.createdAt,
        finishedAt: running ? null : session.updatedAt,
      });
      childStates.set(child.id, {
        title: child.title,
        activity,
        status: child.status,
        finishedAt: running ? null : DateTime.makeUnsafe(child.updatedAt * 1000),
      });
    }
    const events = yield* fromStore(() => store.events(input.sessionId));
    const mapping = mapAsideEvents({ sessionId: input.sessionId, events, children: childStates });
    const activity = combinedActivity(row.status, mapping.activity);
    const live = activity === "running" || activity === "needs_input";
    return {
      session: toSession(row, activity),
      rev,
      unchanged: false,
      turnItems: mapping.turnItems,
      pendingQuestion: activity === "needs_input" ? mapping.pendingQuestion : null,
      workStartedAt: live ? mapping.workStartedAt : null,
      children,
      images: mapping.images.map((image) => ({
        itemId: image.itemId,
        path: mediaPath(input.sessionId, image.ref),
        mimeType: image.mimeType,
      })),
    } satisfies AsideTranscriptResponse;
  });

  const getMedia = Effect.fn("AsideService.getMedia")(function* (input: {
    readonly sessionId: string;
    readonly hash: string;
  }) {
    yield* requireEnabled;
    yield* requireSessionId(input.sessionId);
    if (!MEDIA_HASH_PATTERN.test(input.hash)) {
      return yield* fail("invalid_request", "That is not an Aside image.");
    }
    const bytes = yield* fromStore(() => store.media(input.sessionId, `media/${input.hash}`));
    const mimeType = bytes === null ? null : sniffImageType(bytes);
    if (bytes === null || mimeType === null) {
      return yield* fail("not_found", "Aside has no such image in this chat.");
    }
    return { bytes, mimeType };
  });

  const getOptions = Effect.fn("AsideService.getOptions")(function* () {
    yield* requireEnabled;
    const settings = store.settings();
    const models = yield* fromStore(() => store.recentModels(MODEL_LIST_LIMIT)).pipe(
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
    const profiles = yield* runCli(["host", "profiles", "--json"]).pipe(
      Effect.map((result) => {
        const list = get(result.json, "profiles");
        if (!Array.isArray(list)) return [];
        return list.flatMap((profile) => {
          const id = str(get(profile, "profileId"));
          if (id === null) return [];
          return [
            {
              id,
              label: str(get(profile, "label")) ?? id,
              connected: get(profile, "connected") === true,
            },
          ];
        });
      }),
      Effect.orElseSucceed(() => []),
    );
    const defaultModel = sessionModel(settings.defaultModel);
    const permission = settings.defaultPermissionMode;
    return {
      defaultModel:
        defaultModel === null
          ? null
          : {
              id: `${defaultModel.provider}/${defaultModel.modelId}`,
              ...defaultModel,
              speed: str(get(settings.defaultModel, "speed")),
            },
      models,
      efforts: AsideEffort.literals,
      speeds: AsideSpeed.literals,
      permissions: AsidePermission.literals,
      defaultPermission:
        permission === "full-access"
          ? "full-access"
          : permission === "guard" || permission === "ask"
            ? "guard"
            : null,
      profiles,
    } satisfies AsideOptionsResponse;
  });

  const launch = Effect.fn("AsideService.launch")(function* (request: AsideLaunchRequest) {
    yield* requireEnabled;
    if (request.profile !== undefined && !PROFILE_ID_PATTERN.test(request.profile)) {
      return yield* fail("invalid_request", "That is not an Aside browser profile.");
    }
    const result = yield* runCli(
      [
        "exec",
        "--json",
        "--timeout",
        DETACH_AFTER,
        "--agent",
        "other",
        `--title=${defaultTitle(request.prompt)}`,
        ...(request.effort === undefined ? [] : [`--effort=${request.effort}`]),
        ...(request.model === undefined ? [] : [`--model=${request.model}`]),
        ...(request.speed === undefined ? [] : [`--speed=${request.speed}`]),
        ...(request.permission === undefined ? [] : [`--permission=${request.permission}`]),
        ...(request.profile === undefined ? [] : [`--profile=${request.profile}`]),
        ...(request.incognito === true ? ["--incognito"] : []),
        "--",
        request.prompt,
      ],
      DETACHED_TIMEOUT_MS,
    );
    // `--timeout` exits 1 while the run goes on; the id is what matters.
    const sessionId = str(get(get(result.json, "session"), "id"));
    if (sessionId === null) return yield* cliFailure(result, "Aside did not start the chat.");
    launchedHere.add(sessionId);
    return { sessionId } satisfies AsideLaunchResponse;
  });

  const send = Effect.fn("AsideService.send")(function* (request: AsideSendRequest) {
    yield* requireEnabled;
    yield* requireSessionId(request.sessionId);
    // The CLI has no way to answer `ask_user_question`, so a reply to one goes in as a steer.
    const turns = yield* fromStore(() => store.latestTurns([request.sessionId])).pipe(
      Effect.orElseSucceed(() => new Map<string, AsideTurnSummary>()),
    );
    const mode = turns.get(request.sessionId)?.waitingOnQuestion === true ? "steer" : request.mode;
    const result =
      mode === "resume"
        ? yield* runCli(
            [
              "session",
              "resume",
              request.sessionId,
              "--json",
              "--timeout",
              DETACH_AFTER,
              "--",
              request.prompt,
            ],
            DETACHED_TIMEOUT_MS,
          )
        : yield* runCli(["session", mode, request.sessionId, "--json", "--", request.prompt]);
    const outcome = str(get(result.json, "outcome"));
    const accepted =
      mode === "resume"
        ? outcome === "timed_out" || outcome === "completed" || result.exitCode === 0
        : result.exitCode === 0;
    if (!accepted) return yield* cliFailure(result, "Aside did not take the message.");
  });

  const act = Effect.fn("AsideService.act")(function* (request: AsideSessionActionRequest) {
    yield* requireEnabled;
    yield* requireSessionId(request.sessionId);
    const result = yield* runCli(["session", request.action, request.sessionId, "--json"]);
    if (result.exitCode !== 0) {
      return yield* cliFailure(
        result,
        request.action === "stop"
          ? "Aside did not stop the chat."
          : "Aside did not archive the chat.",
      );
    }
  });

  return AsideService.of({
    getStatus,
    updateSettings,
    listSessions,
    getTranscript,
    getMedia,
    getOptions,
    launch,
    send,
    act,
  });
});

export const layer = Layer.effect(AsideService, make).pipe(
  Layer.provide(ProcessRunner.layer),
  Layer.provide(AddonConfigService.layer),
);
