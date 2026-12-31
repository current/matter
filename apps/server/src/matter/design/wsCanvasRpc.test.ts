// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/any-unknown-in-error-context -- Temp state dirs; handlers are iterated untyped.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type CanvasStreamEvent,
  DESIGN_CANVAS_DISABLED_CODE,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import {
  MATTER_DESIGN_RPC_SCOPES,
  MATTER_DESIGN_WS_METHODS,
} from "@t3tools/contracts/matterDesign/matterDesignRpc";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";

import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";
import { makeMatterDesignRpcHandlers } from "./wsCanvasRpc.ts";

const directories: string[] = [];
afterEach(async () => {
  setDesignCanvasEnabled(false);
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => NodeFSP.rm(directory, { recursive: true, force: true })),
  );
});

const setup = Effect.promise(async () => {
  const stateDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-design-rpc-"));
  directories.push(stateDir);
  const handlers = makeMatterDesignRpcHandlers({
    stateDir,
    projectExists: () => Effect.succeed(true),
    projectRoot: () => Effect.succeed(null),
    askChat: () => Effect.void,
  });
  return { stateDir, handlers };
});

type AnyHandler = (
  input: unknown,
) => Effect.Effect<unknown, unknown> | Stream.Stream<unknown, unknown>;

/** Inputs that would succeed or fail on their own merits; the gate must answer first. */
const inputs: Record<string, unknown> = {
  [MATTER_DESIGN_WS_METHODS.create]: { id: "work", title: "Work" },
  [MATTER_DESIGN_WS_METHODS.createFolder]: { id: "folder", title: "Folder" },
  [MATTER_DESIGN_WS_METHODS.update]: { id: "work", title: "Renamed" },
  [MATTER_DESIGN_WS_METHODS.duplicate]: { workId: "work", id: "copy", title: "Copy" },
  [MATTER_DESIGN_WS_METHODS.get]: { workId: "work" },
};

const sorted = (values: Iterable<string>) => [...values].sort();
const waitFor = (check: () => void) => Effect.promise(() => vi.waitFor(check));

describe("matterDesign RPCs", () => {
  it.effect("cover exactly the matterDesign.* methods, each with an auth scope", () =>
    Effect.gen(function* () {
      const { handlers } = yield* setup;
      const methods = Object.values(MATTER_DESIGN_WS_METHODS);
      expect(sorted(Object.keys(handlers))).toEqual(sorted(methods));
      expect(sorted(Object.keys(MATTER_DESIGN_RPC_SCOPES))).toEqual(sorted(methods));
    }),
  );

  it.effect(
    "refuse every method and the event stream while the add-on is off, writing nothing",
    () =>
      Effect.gen(function* () {
        const { stateDir, handlers } = yield* setup;
        for (const [method, handler] of Object.entries(handlers) as Array<[string, AnyHandler]>) {
          const result = handler(inputs[method] ?? {});
          const exit = yield* Effect.exit(
            Stream.isStream(result) ? Stream.runCollect(result) : result,
          );
          expect(Exit.isFailure(exit), method).toBe(true);
          if (Exit.isFailure(exit))
            expect(Cause.squash(exit.cause), method).toMatchObject({
              code: DESIGN_CANVAS_DISABLED_CODE,
              message: "Matter Design is off. Turn it on in Settings → Bots and add-ons.",
            });
        }
        expect(yield* Effect.promise(() => NodeFSP.readdir(stateDir))).toEqual([]);
      }),
  );

  it.effect("serve while the add-on is on, and keep canvases when it turns off", () =>
    Effect.gen(function* () {
      const { handlers } = yield* setup;
      setDesignCanvasEnabled(true);
      yield* handlers[MATTER_DESIGN_WS_METHODS.create]({ id: "work", title: "Work" });
      setDesignCanvasEnabled(false);
      setDesignCanvasEnabled(true);
      const listed = yield* handlers[MATTER_DESIGN_WS_METHODS.list]({});
      expect(listed.works.map((work) => work.id)).toEqual(["work"]);
    }),
  );

  it.live(
    "goes quiet when the add-on turns off mid-subscription and refetches when it returns",
    () =>
      Effect.gen(function* () {
        setDesignCanvasEnabled(true);
        const { handlers } = yield* setup;
        const events: CanvasStreamEvent[] = [];
        const fiber = yield* Effect.forkChild(
          Stream.runForEach(handlers[MATTER_DESIGN_WS_METHODS.subscribe]({}), (event) =>
            Effect.sync(() => events.push(event)),
          ),
        );
        yield* waitFor(() => expect(events).toEqual([{ type: "changed" }]));
        yield* handlers[MATTER_DESIGN_WS_METHODS.create]({ id: "work", title: "Work" });
        yield* waitFor(() => expect(events.length).toBeGreaterThan(1));
        events.length = 0;

        setDesignCanvasEnabled(false);
        const refused = yield* Effect.exit(
          handlers[MATTER_DESIGN_WS_METHODS.update]({ id: "work", title: "Renamed" }),
        );
        expect(Exit.isFailure(refused)).toBe(true);
        expect(events).toEqual([]);

        setDesignCanvasEnabled(true);
        yield* waitFor(() => expect(events).toEqual([{ type: "changed" }]));
        yield* Fiber.interrupt(fiber);
      }),
  );
});
