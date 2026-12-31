import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type { MatterArtifactHosting } from "@t3tools/contracts/matterArtifactLinks";
import * as Publisher from "./ArtifactSharePublisher.ts";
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

/** What a share dialog may offer on Matter's page host; null where it can't, or a domain is set. */
export const makeShareHosting = Effect.gen(function* () {
  const settings = yield* Effect.serviceOption(ServerSettingsService);
  const { hosted } = yield* Publisher.optional;
  if (Option.isNone(settings) || !hosted?.origin) return Effect.succeed(null);
  const { origin, isSignedIn } = hosted;
  return Effect.gen(function* () {
    const { customShareDomain, matterArtifactLinkHost } = yield* settings.value.getSettings;
    if (customShareDomain) return null;
    return {
      origin,
      signedIn: yield* isSignedIn,
      preferred: matterArtifactLinkHost,
    } satisfies MatterArtifactHosting;
  }).pipe(Effect.orElseSucceed(() => null));
});
