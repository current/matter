// oxlint-disable-next-line effecttsgo/node-builtin-import -- osascript needs separate script and JSON input channels.
import * as NodeChildProcess from "node:child_process";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { type Input, type Operation, operations, type Output } from "./operations.ts";
import { script } from "./script.ts";

const reasons = Schema.Literals([
  "unsupported",
  "permission_denied",
  "locationDenied",
  "cancelled",
  "missing",
  "readOnly",
  "invalidDate",
  "timeout",
  "app_unavailable",
  "script_error",
  "invalid_response",
]);
const messages = {
  unsupported: "Mac personal apps are macOS only. Run this on the user's Mac.",
  permission_denied:
    "Grant Automation permission in System Settings → Privacy & Security → Automation for the requested app. For Calendar, also check Calendars access.",
  locationDenied:
    "Check Location Services in System Settings → Privacy & Security. No fresh location was available.",
  cancelled: "The user did not approve this request.",
  missing: "The item is unavailable or locked. Search or list again to get its current ID.",
  readOnly: "This calendar is read-only. Ask the user to choose a writable calendar.",
  invalidDate:
    "Use valid ISO timestamps with offsets and an end after the start. Search at most 31 days.",
  timeout: "The Mac app timed out. Check the app before retrying a change.",
  app_unavailable: "The Mac app is unavailable. Open it on the Mac and try again.",
  script_error: "The Mac automation script failed. Check the app before retrying a change.",
  invalid_response:
    "The Mac app returned an invalid response. Check the app before retrying a change.",
};

export class MacAppsError extends Schema.TaggedError<MacAppsError>()("MacAppsError", {
  reason: reasons,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message() {
    return messages[this.reason];
  }
}

export class MatterBotMacAppsService extends Context.Service<
  MatterBotMacAppsService,
  {
    readonly call: <K extends Operation>(
      operation: K,
      input: Input<K>,
      confirm?: boolean,
    ) => Effect.Effect<Output<K>, MacAppsError>;
  }
>()("t3/matter/bots/macApps/MatterBotMacAppsService") {}

type Execute = (
  file: string,
  args: string[],
  stdin: string,
  signal: AbortSignal,
) => Promise<string>;

const execute: Execute = (file, args, stdin, signal) =>
  new Promise((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      file,
      args,
      {
        encoding: "utf8",
        timeout: 30_000,
        maxBuffer: 2 * 1024 * 1024,
        signal,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    child.stdin?.on("error", reject).end(stdin);
  });

const failure = (cause: unknown) => {
  const message = cause instanceof Error ? cause.message.trimEnd().split("\n").at(-1) : undefined;
  const code = cause instanceof Error && "code" in cause ? cause.code : null;
  const reason = /-174[34]|-10004|not authorized|not permitted|permission denied/i.test(
    message ?? "",
  )
    ? "permission_denied"
    : code === "ETIMEDOUT" ||
        (cause instanceof Error && "killed" in cause && cause.killed) ||
        /-1712|timed out/i.test(message ?? "")
      ? "timeout"
      : code === "ENOENT" || /-10814|-600\b|-609\b|application not found/i.test(message ?? "")
        ? "app_unavailable"
        : "script_error";
  return new MacAppsError({ reason, cause });
};

const invalidResponse = (cause: unknown) =>
  new MacAppsError({
    reason: "invalid_response",
    cause,
  });

const encodeRequest = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const response = Schema.fromJsonString(
  Schema.Union([Schema.Struct({ error: reasons }), Schema.Struct({ result: Schema.Unknown })]),
);

export const make = (run: Execute) =>
  MatterBotMacAppsService.of({
    call: Effect.fn("MatterBotMacAppsService.call")(function* <K extends Operation>(
      operation: K,
      input: Input<K>,
      confirm = false,
    ) {
      if ((yield* HostProcess.Platform) !== "darwin")
        return yield* new MacAppsError({ reason: "unsupported" });
      const request = yield* encodeRequest({ operation, input, confirm }).pipe(
        Effect.mapError(failure),
      );
      const raw = yield* Effect.tryPromise({
        try: (signal) =>
          run("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], request, signal),
        catch: failure,
      }).pipe(
        Effect.timeoutOrElse({
          duration:
            operation === "calendarEvents" || operation === "calendarList" ? 20_000 : 30_000,
          orElse: () => Effect.fail(new MacAppsError({ reason: "timeout" })),
        }),
      );
      const parsed = yield* Schema.decodeEffect(response)(raw).pipe(
        Effect.mapError(invalidResponse),
      );
      if ("error" in parsed) return yield* new MacAppsError({ reason: parsed.error });
      const success: Schema.Decoder<Output<K>> = operations[operation].success;
      return yield* Schema.decodeUnknownEffect(success)(parsed.result).pipe(
        Effect.mapError(invalidResponse),
      );
    }),
  });

export const layer = Layer.succeed(MatterBotMacAppsService, make(execute));
