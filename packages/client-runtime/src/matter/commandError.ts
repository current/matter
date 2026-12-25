import type { M } from "gt-i18n";

import { isAtomCommandOutcomeUnknown, squashAtomCommandFailure } from "../state/runtime.ts";
import { noAnswerText, plainErrorText } from "./plainError.ts";

/**
 * Why a machine didn't confirm a command, on its name. A connection that closed under the command
 * interrupts it, which is no answer at all: it may still have gone through.
 */
export function commandErrorText(
  machine: string,
  result: Parameters<typeof squashAtomCommandFailure>[0] &
    Parameters<typeof isAtomCommandOutcomeUnknown>[0],
  resolve: M,
): string {
  const error = isAtomCommandOutcomeUnknown(result)
    ? noAnswerText(resolve)
    : plainErrorText(squashAtomCommandFailure(result), resolve);
  return `${machine}: ${error}`;
}
