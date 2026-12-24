import { createRunNow } from "@t3tools/client-runtime/matter/resend-ids";

import { randomUUID } from "./utils";

/** Shared by every Run now button here, so they agree on what a repeated tap is. */
export const runScheduledTaskOnce = createRunNow(randomUUID);
