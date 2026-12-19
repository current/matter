import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { HttpServerRequest } from "effect/http";
import { ServerSettingsService } from "../../serverSettings.ts";
import { requestUrl } from "../../requestUrl.ts";

export const makeShareOrigin = Effect.gen(function* () {
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  if (Option.isNone(settings)) return Effect.succeed(null);
  return settings.value.getSettings.pipe(
    Effect.map((s) =>
      s.customShareDomain && URL.canParse(s.customShareDomain)
        ? new URL(s.customShareDomain).origin
        : null,
    ),
    Effect.orElseSucceed(() => null),
  );
});
export const makeShareUrls = Effect.map(makeShareOrigin, (origin) =>
  Effect.fnUntraced(function* (path: string, slug?: string | null) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const base = Option.getOrUndefined(requestUrl(request))?.origin ?? "";
    const domain = yield* origin;
    const fallbackUrl = base + path;
    return { url: domain ? domain + (slug ? "/" + slug : path) : fallbackUrl, fallbackUrl };
  }),
);
