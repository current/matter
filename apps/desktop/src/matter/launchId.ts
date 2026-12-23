// oxlint-disable effecttsgo/node-builtin-import -- one id per process, made as the module loads and outside any Effect.
import * as NodeCrypto from "node:crypto";

import { MATTER_LAUNCH_ARGUMENT } from "./launchArgument.ts";

const launchId = NodeCrypto.randomUUID();

/** Every window of one run of the app carries the same id; the next run has another. */
export const matterLaunchWebPreferences = () => ({
  additionalArguments: [`${MATTER_LAUNCH_ARGUMENT}${launchId}`],
});
