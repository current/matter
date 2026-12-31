import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  type MatterBot,
  type MatterBotCreateRequest,
  type MatterCreateWithDefault,
  type MatterCreatedWithDefault,
  type MatterNewBotModelReview,
  type MatterSetNewBotModel,
  MatterNewBotModel,
} from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { MatterBotError } from "./MatterBotStore.ts";
import { makeBotModelCatalog } from "./matterBotModelCatalog.ts";

const PREFERRED_NEW_BOT_DRIVER = "antigravity";
const PREFERRED_NEW_BOT_MODEL = "gemini-helium";
const PREFERRED_NEW_BOT_THINKING_LEVEL = "medium";
const REASONING_OPTION_IDS = new Set(["reasoningEffort", "effort", "thought_level", "thinking"]);

const codec = Schema.fromJsonString(MatterNewBotModel.fields.selection);
const encode = Schema.encodeEffect(codec);
const decode = Schema.decodeUnknownEffect(codec);
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const conflict = () => new MatterBotError({ reason: "conflict" });

function preferredServerCandidates(providers: readonly ServerProvider[]): ModelSelection[] {
  const candidates: ModelSelection[] = [];
  for (const provider of providers) {
    if (provider.driver !== PREFERRED_NEW_BOT_DRIVER) continue;
    const direct = provider.models.filter((model) => model.slug === PREFERRED_NEW_BOT_MODEL);
    const matches = direct.length
      ? direct
      : provider.models.filter((model) => model.aliases?.includes(PREFERRED_NEW_BOT_MODEL));
    if (matches.length !== 1) continue;
    const model = matches[0]!;
    const reasoning = model.capabilities?.optionDescriptors?.find(
      (descriptor) =>
        descriptor.type === "select" &&
        (descriptor.role === "reasoning" || REASONING_OPTION_IDS.has(descriptor.id)),
    );
    const medium =
      reasoning?.type === "select" &&
      reasoning.options.some((choice) => choice.id === PREFERRED_NEW_BOT_THINKING_LEVEL) &&
      !reasoning.promptInjectedValues?.includes(PREFERRED_NEW_BOT_THINKING_LEVEL)
        ? [{ id: reasoning.id, value: PREFERRED_NEW_BOT_THINKING_LEVEL }]
        : undefined;
    candidates.push({
      instanceId: provider.instanceId,
      model: model.slug,
      ...(medium ? { options: medium } : {}),
    });
  }
  return candidates;
}

export const makeNewBotModel = Effect.fnUntraced(function* (
  create: (input: MatterBotCreateRequest) => Effect.Effect<MatterBot, MatterBotError>,
) {
  const sql = yield* SqlClient.SqlClient;
  const catalog = yield* makeBotModelCatalog;
  const registry = Option.getOrNull(yield* Effect.serviceOption(ProviderRegistry));
  const settingsService = Option.getOrNull(yield* Effect.serviceOption(ServerSettingsService));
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

  /**
   * Resolve the effective default model for a new bot on this host:
   * 1. Explicit saved user default (always wins when set).
   * 2. Preferred Antigravity `gemini-helium` (at `medium` thinking when supported).
   * 3. Configured project/server default or first available default model.
   */
  const resolveDefault = Effect.fn("MatterNewBotModel.resolveDefault")(function* (
    projectId: ProjectId | null,
  ): Effect.fn.Return<ModelSelection | null, MatterBotError> {
    const { selection: saved } = yield* read;
    if (saved) return saved;
    if (!registry || !settingsService) return null;
    const providers = yield* registry.getProviders;
    for (const candidate of preferredServerCandidates(providers)) {
      if ((yield* catalog(projectId, candidate))?.(null)) return candidate;
    }
    const settings = yield* settingsService.getSettings.pipe(Effect.mapError(storage));
    const configured = resolveProjectSettings(settings, projectId, null).settings
      .defaultModelSelection;
    for (const candidate of [configured, settings.defaultModelSelection]) {
      if (candidate && (yield* catalog(projectId, candidate))?.(null)) return candidate;
    }
    const models = providers.flatMap((provider) =>
      provider.models.map((model) => ({ instanceId: provider.instanceId, model })),
    );
    const ordered = [
      ...models.filter(({ model }) => model.isDefault),
      ...models.filter(({ model }) => !model.isDefault),
    ];
    for (const { instanceId, model } of ordered) {
      const candidate: ModelSelection = { instanceId, model: model.slug };
      if ((yield* catalog(projectId, candidate))?.(null)) return candidate;
    }
    return null;
  });

  return { review, set, createWithDefault, resolveDefault };
});
