import { createRunNow } from "@t3tools/client-runtime/matter/resend-ids";

import { uuidv4 } from "../../lib/uuid";

/** Shared by every Run now button here, so they agree on what a repeated tap is. */
export const runScheduledTaskOnce = createRunNow(uuidv4);
