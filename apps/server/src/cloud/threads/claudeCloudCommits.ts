import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** How the user's own commits look in a checkout, for a session to make them the same way. */
export interface ClaudeCloudCommitStyle {
  readonly author: { readonly name: string; readonly email: string } | null;
  /** Claude Code's `attribution` setting, or null when the user never set one. */
  readonly attribution: Readonly<Record<string, unknown>> | null;
}

const ClaudeSettings = Schema.fromJsonString(
  Schema.Struct({
    attribution: Schema.optional(
      Schema.Struct({
        commit: Schema.optional(Schema.String),
        pr: Schema.optional(Schema.String),
        sessionUrl: Schema.optional(Schema.Boolean),
      }),
    ),
    includeCoAuthoredBy: Schema.optional(Schema.Boolean),
  }),
);
const decodeSettings = Schema.decodeUnknownOption(ClaudeSettings);

/** `settingsFiles` come weakest first, as Claude Code ranks them: user, project, local. */
export const readClaudeCloudCommitStyle = Effect.fnUntraced(function* <E>(input: {
  readonly settingsFiles: ReadonlyArray<string>;
  readonly git: (
    args: ReadonlyArray<string>,
  ) => Effect.Effect<{ readonly exitCode: number | null; readonly stdout: string }, E>;
}): Effect.fn.Return<ClaudeCloudCommitStyle, never, FileSystem.FileSystem> {
  const fileSystem = yield* FileSystem.FileSystem;
  const configured = (key: string) =>
    input.git(["config", "--get", key]).pipe(
      Effect.map((result) => (result.exitCode === 0 ? result.stdout.trim() : "")),
      Effect.orElseSucceed(() => ""),
    );
  const [name, email] = yield* Effect.all([configured("user.name"), configured("user.email")], {
    concurrency: 2,
  });
  const attribution: Record<string, unknown> = {};
  for (const file of input.settingsFiles) {
    const settings = yield* fileSystem.readFileString(file).pipe(
      Effect.map((raw) => Option.getOrNull(decodeSettings(raw))),
      Effect.orElseSucceed(() => null),
    );
    if (settings?.includeCoAuthoredBy === false) {
      Object.assign(attribution, { commit: "", pr: "" });
    }
    Object.assign(attribution, settings?.attribution);
  }
  // The cloud CLI adds a link to the session as a trailer of its own.
  if (attribution.commit === "") attribution.sessionUrl ??= false;
  return {
    author: name === "" || email === "" ? null : { name, email },
    attribution: Object.keys(attribution).length === 0 ? null : attribution,
  };
});

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/**
 * Only the author: the cloud machine signs commits as their committer, and GitHub shows them as
 * unverified under any other. It stays in that machine's own git config and is never pushed.
 */
export const claudeCloudAuthorNote = ({
  name,
  email,
}: NonNullable<ClaudeCloudCommitStyle["author"]>): string =>
  `<matter_note>Commit as the user. Before your first commit here, run \`git config author.name ${quoted(name)} && git config author.email ${quoted(email)}\`. Leave user.name, user.email and signing as this machine set them, and don't mention this.</matter_note>`;
