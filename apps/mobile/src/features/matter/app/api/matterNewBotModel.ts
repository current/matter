import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MatterBot,
  MatterBotHostStatus,
  MatterCreatedWithDefault,
  MatterNewBotModel,
  type MatterBotCreateRequest,
  type MatterCreateWithDefault,
  type MatterNewBotModelReview,
  type MatterSetNewBotModel,
} from "@t3tools/contracts/matterNativeBots";
import {
  matchesNewBot,
  matchesNewBotPreference,
  matchesNewBotReview,
  matchesDefaultCreation,
} from "@t3tools/client-runtime/matter/new-bot-models";
import * as Schema from "effect/Schema";

const isReview = Schema.is(MatterNewBotModel);
const isReceipt = Schema.is(MatterCreatedWithDefault);
const isBot = Schema.is(MatterBot);

export function checkedNewBotModel(
  request: MatterNewBotModelReview | MatterSetNewBotModel,
  value: unknown,
) {
  if (
    !isReview(value) ||
    !("expectedRevision" in request
      ? matchesNewBotPreference(request, value)
      : matchesNewBotReview(request, value))
  )
    throw new Error("Unexpected new bot model response");
  return value;
}

function checkedNewBot(input: MatterBotCreateRequest, bot: unknown) {
  if (!isBot(bot) || !matchesNewBot(input, bot)) throw new Error("Unexpected new bot");
  return bot;
}

export function checkedCreatedWithDefault(request: MatterCreateWithDefault, value: unknown) {
  if (!isReceipt(value) || !matchesDefaultCreation(request, value))
    throw new Error("Unexpected new bot receipt");
  return value.bot;
}

export type NewBotRequest = { signal: AbortSignal; allowed: (phase?: "receipt") => boolean };
type Input = { method: "GET" | "PUT" | "POST"; path: string; body?: unknown };

export function newBotRequests(
  base: string,
  send: (id: EnvironmentId, input: Input & NewBotRequest) => Promise<unknown>,
) {
  const path = base + "/host/model-default";
  async function run(id: EnvironmentId, request: NewBotRequest, input: Input, write = false) {
    const current = () => !request.signal.aborted && request.allowed();
    if (!current()) throw new Error("New bot request expired");
    // Authorization renewal may replay a read. Never repeat a create or preference write.
    let sent = false;
    const result = await send(id, {
      ...input,
      signal: request.signal,
      allowed: () => {
        if ((write && sent) || !current()) return false;
        sent = true;
        return true;
      },
    });
    if (request.signal.aborted || !request.allowed("receipt"))
      throw new Error("New bot request expired");
    return result;
  }
  return {
    async review(body: MatterNewBotModelReview, request: NewBotRequest) {
      const status = await run(body.environmentId, request, {
        method: "GET",
        path: base + "/host/status",
      }).then(Schema.decodeUnknownSync(MatterBotHostStatus));
      if (!status.newBotModelSupported) return null;
      const value = await run(body.environmentId, request, {
        method: "POST",
        path: path + "/review",
        body,
      });
      return checkedNewBotModel(body, value);
    },
    async set(body: MatterSetNewBotModel, request: NewBotRequest) {
      const value = await run(body.environmentId, request, { method: "PUT", path, body }, true);
      return checkedNewBotModel(body, value);
    },
    async create(
      environmentId: EnvironmentId,
      input: MatterBotCreateRequest,
      request: NewBotRequest,
      expectedRevision: number | null,
    ) {
      const guarded =
        expectedRevision === null ? null : { environmentId, expectedRevision, bot: input };
      const result = await run(
        environmentId,
        request,
        {
          method: "POST",
          path: guarded ? path + "/create" : base,
          body: guarded ?? input,
        },
        true,
      );
      return guarded
        ? checkedCreatedWithDefault(guarded, result)
        : checkedNewBot(
            input,
            result && typeof result === "object" && "bot" in result ? result.bot : null,
          );
    },
  };
}
