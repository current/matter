import {
  type EnvironmentId,
  type MatterBot,
  type MatterBotCreateRequest,
  type MatterCreateWithDefault,
  type MatterCreatedWithDefault,
  MatterNewBotModel,
  type MatterNewBotModelReview,
  type MatterSetNewBotModel,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { MatterBotError } from "./MatterBotStore.ts";
import { makeBotModelCatalog } from "./matterBotModelCatalog.ts";

const codec = Schema.fromJsonString(MatterNewBotModel.fields.selection);
const encode = Schema.encodeEffect(codec);
const decode = Schema.decodeUnknownEffect(codec);
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const conflict = () => new MatterBotError({ reason: "conflict" });

export const makeNewBotModel = Effect.fnUntraced(function* (
  create: (input: MatterBotCreateRequest) => Effect.Effect<MatterBot, MatterBotError>,
) {
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* makeBotModelCatalog;
  // Never hold a SQLite transaction while creating a bot and its Main thread.
  const serial = yield* Semaphore.make(1);
  const read = Effect.gen(function* () {
    const [row] = yield* sql<{ revision: number; selection_json: string }>`
      SELECT revision, selection_json FROM matter_bot_model_default WHERE id=1
    `;
    if (!row) return { revision: 0, selection: null };
    const selection = yield* decode(row.selection_json);
    return { revision: row.revision, selection };
  }).pipe(Effect.mapError(storage));

  const review = Effect.fn("MatterNewBotModel.review")(function* (
    environmentId: EnvironmentId,
    input: MatterNewBotModelReview,
  ) {
    if (input.environmentId !== environmentId) return yield* conflict();
    const { revision, selection } = yield* read;
    const available = !selection || !!(yield* catalog(input.projectId, selection))?.(null);
    return {
      environmentId,
      projectId: input.projectId,
      revision,
      selection,
      available,
    } satisfies MatterNewBotModel;
  });

  const set = Effect.fn("MatterNewBotModel.set")(function* (
    environmentId: EnvironmentId,
    input: MatterSetNewBotModel,
  ) {
    const { expectedRevision, selection, projectId } = input;
    if (environmentId !== input.environmentId || expectedRevision >= Number.MAX_SAFE_INTEGER)
      return yield* conflict();
    if (selection && !(yield* catalog(projectId, selection))?.(null)) return yield* conflict();
    const json = yield* encode(selection).pipe(Effect.mapError(storage));
    const revision = expectedRevision + 1;
    const changed = yield* (
      expectedRevision === 0
        ? sql`INSERT OR IGNORE INTO matter_bot_model_default (id, revision, selection_json)
              VALUES (1, ${revision}, ${json}) RETURNING revision`
        : sql`UPDATE matter_bot_model_default SET revision=${revision}, selection_json=${json}
              WHERE id=1 AND revision=${expectedRevision} RETURNING revision`
    ).pipe(Effect.mapError(storage));
    if (!changed.length) return yield* conflict();
    return {
      environmentId,
      projectId,
      revision,
      selection,
      available: true,
    } satisfies MatterNewBotModel;
  }, serial.withPermit);

  const createWithDefault = Effect.fn("MatterNewBotModel.create")(function* (
    environmentId: EnvironmentId,
    input: MatterCreateWithDefault,
  ) {
    const { bot } = input;
    const { revision, selection, available } = yield* review(environmentId, {
      environmentId: input.environmentId,
      projectId: bot.projectId ?? null,
    });
    if (
      !selection ||
      !available ||
      revision !== input.expectedRevision ||
      !modelSelectionsEqual(selection, {
        instanceId: bot.providerInstanceId,
        model: bot.model,
        options: bot.options ?? [],
      })
    )
      return yield* conflict();
    return { environmentId, revision, bot: yield* create(bot) } satisfies MatterCreatedWithDefault;
  }, serial.withPermit);
  return { review, set, createWithDefault };
});
