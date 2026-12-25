import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/**
 * Per account, over all its devices. Someone with 3 computers and 2 phones lists the computers,
 * checks each one and connects again: about 10 requests per device and try. Even with every device
 * retrying after an outage, about six tries a minute, that is 5 x 10 x 6 = 300.
 */
export const ACCOUNT_REQUEST_LIMIT = { limit: 600, periodSeconds: 60 } as const;

/** Per linked computer, which signs in with its own credential. Publishing alone may use 120. */
export const COMPUTER_REQUEST_LIMIT = { limit: 300, periodSeconds: 60 } as const;

/** Allows everything unless a deployment provides one, as the standalone relay does. */
export const RequestLimiter = Context.Reference<{
  readonly allowAccount: (userId: string) => Effect.Effect<boolean>;
  readonly allowComputer: (environmentId: string) => Effect.Effect<boolean>;
}>("t3code-relay/http/RequestLimits/RequestLimiter", {
  defaultValue: () => ({
    allowAccount: () => Effect.succeed(true),
    allowComputer: () => Effect.succeed(true),
  }),
});
