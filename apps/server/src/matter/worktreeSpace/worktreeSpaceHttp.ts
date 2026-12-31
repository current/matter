import { AuthOrchestrationReadScope, AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import { MatterWorktreeRemoveRequest } from "@t3tools/contracts/matterWorktreeSpace";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";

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
  hidden_edits: 409,
  autostash: 409,
  unfinished: 409,
  not_kept: 409,
  failed: 500,
} as const;

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const space = yield* WorktreeSpace.WorktreeSpace;
    const removeRoute = (path: `/${string}`, keepFiles: boolean) =>
      HttpRouter.add(
        "POST",
        path,
        Effect.gen(function* () {
          yield* authenticate(AuthSourceControlWriteScope);
          const body = yield* readJson(decodeRemove);
          if (!body) return INVALID_REQUEST;
          return yield* space.remove(body, { keepFiles }).pipe(
            Effect.map((removed) => json(removed)),
            Effect.catchTags({
              WorktreeRemoveError: ({ reason, keptBranch }) =>
                Effect.succeed(json({ error: reason, keptBranch }, STATUS_BY_REASON[reason])),
            }),
          );
        }).pipe(catchAuthErrors),
      );
    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        "/api/mattr/worktree-space",
        Effect.gen(function* () {
          yield* authenticate(AuthOrchestrationReadScope);
          return json(yield* space.list);
        }).pipe(catchAuthErrors),
      ),
      removeRoute("/api/mattr/worktree-space/remove", false),
      // Its own route, so a machine too old to save files answers 404 instead of deleting them.
      removeRoute("/api/mattr/worktree-space/remove-keeping-files", true),
    );
  }),
);
