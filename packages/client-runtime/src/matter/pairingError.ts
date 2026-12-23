import { mSource, type M, msg } from "gt-i18n";

import { plainErrorText } from "./plainError.ts";

const UNREACHABLE = msg(
  "Couldn't reach that address. Check that Matter is running there and that this device is on the same network.",
);
const NOT_MATTER = msg("Something answered at that address, but it isn't Matter. Check the port.");
const CODE = msg(
  "That code didn't work. A code works once and runs out after a few minutes, so make a new one on the computer.",
);
const ADDRESS = msg("That address doesn't look right. Copy it from Matter on the computer.");

/** Why pairing failed and what to do about it: request lines and exception names never show. */
export function pairingErrorText(error: unknown, resolve: M = mSource): string {
  const { reason, message } =
    typeof error === "object" && error !== null
      ? (error as { readonly reason?: unknown; readonly message?: unknown })
      : { reason: undefined, message: undefined };
  switch (reason) {
    case "network":
    case "timeout":
    case "transport":
      return resolve(UNREACHABLE);
    case "remote-unavailable":
      return resolve(NOT_MATTER);
    case "authentication":
      return resolve(CODE);
  }
  if (typeof message === "string" && /^(?:Pairing|Backend) URL\b/.test(message))
    return resolve(ADDRESS);
  return plainErrorText(error, resolve);
}
