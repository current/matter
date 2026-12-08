import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";

interface ProbeOutcome {
  readonly enabled: boolean;
  readonly installed: boolean;
  readonly status: string;
  readonly version: string | null;
}

/** An error with no version: `claude --version` itself failed, timed out or could not start. */
const cliNeverRan = (snapshot: ProbeOutcome): boolean =>
  snapshot.enabled &&
  snapshot.installed &&
  snapshot.status === "error" &&
  snapshot.version === null;

/**
 * Claude probes run in the state dir, but a `claude` wrapper that scopes itself to project folders
 * can refuse it while sessions in projects run fine. When the CLI never ran there, the health check
 * runs again where a session last started, and usage reads follow whichever folder worked.
 */
export const makeMatterClaudeProbeCwd = Effect.fn("MatterClaudeProbeCwd.make")(function* (
  stateDir: string,
) {
  const scope = yield* Effect.scope;
  const sessionCwd = yield* Ref.make<string | undefined>(undefined);
  const workingCwd = yield* Ref.make(stateDir);

  const check = Effect.fn("MatterClaudeProbeCwd.check")(function* <A extends ProbeOutcome, E, R>(
    run: (cwd: string) => Effect.Effect<A, E, R>,
  ) {
    const fromStateDir = yield* run(stateDir);
    const session = yield* Ref.get(sessionCwd);
    if (!cliNeverRan(fromStateDir) || session === undefined || session === stateDir) {
      yield* Ref.set(workingCwd, stateDir);
      return fromStateDir;
    }
    const fromSession = yield* run(session);
    const sessionWorks = !cliNeverRan(fromSession);
    yield* Ref.set(workingCwd, sessionWorks ? session : stateDir);
    // A folder that has since gone away explains nothing; keep the state dir's answer.
    return sessionWorks ? fromSession : fromStateDir;
  });

  /** A session's first init proves the CLI runs in `cwd`; recheck if the last check said it can't. */
  const noteSessionCwd = (
    cwd: string,
    current: Effect.Effect<ProbeOutcome | undefined>,
    refresh: Effect.Effect<unknown>,
  ) =>
    Ref.set(sessionCwd, cwd).pipe(
      Effect.andThen(current),
      Effect.flatMap((snapshot) =>
        snapshot !== undefined && cliNeverRan(snapshot)
          ? Effect.forkIn(refresh, scope).pipe(Effect.asVoid)
          : Effect.void,
      ),
    );

  return { check, usageCwd: Ref.get(workingCwd), noteSessionCwd };
});
