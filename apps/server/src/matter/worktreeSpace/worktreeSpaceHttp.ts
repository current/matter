import {
  AuthOrchestrationReadScope,
  AuthSourceControlWriteScope,
  MatterWorktreeRemoveRequest,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter } from "effect/http";

import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
} from "../../bots/matterHttp.ts";
import * as WorktreeSpace from "./WorktreeSpace.ts";

const decodeRemove = Schema.decodeUnknownEffect(MatterWorktreeRemoveRequest);

const STATUS_BY_REASON = {
  not_found: 404,
  in_use: 409,
  changed: 409,
  holds_more: 409,
  failed: 500,
} as const;

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const space = yield* WorktreeSpace.WorktreeSpace;
    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        "/api/mattr/worktree-space",
        Effect.gen(function* () {
          yield* authenticate(AuthOrchestrationReadScope);
          return json(yield* space.list);
        }).pipe(catchAuthErrors),
      ),
      HttpRouter.add(
        "POST",
        "/api/mattr/worktree-space/remove",
        Effect.gen(function* () {
          yield* authenticate(AuthSourceControlWriteScope);
          const body = yield* readJson(decodeRemove);
          if (!body) return INVALID_REQUEST;
          return yield* space.remove(body).pipe(
            Effect.map(() => json({ removed: true })),
            Effect.catchTags({
              WorktreeRemoveError: ({ reason }) =>
                Effect.succeed(json({ error: reason }, STATUS_BY_REASON[reason])),
            }),
          );
        }).pipe(catchAuthErrors),
      ),
    );
  }),
);
