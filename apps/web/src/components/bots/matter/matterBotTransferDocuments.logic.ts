import { createTransferDocuments } from "@t3tools/shared/matterBotTransferDocuments";
import * as Schema from "effect/Schema";

import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

export {
  DocumentMoveError,
  documentsLimit,
  TransferDocuments,
} from "@t3tools/shared/matterBotTransferDocuments";

const isApiError = Schema.is(MatterApiError);
export const {
  canReceiveDocuments,
  listMoveDocuments,
  selectDocument,
  checkMoveDocuments,
  transferDocuments,
} = createTransferDocuments<MatterApiConfig>(matterApiRequest, (error) =>
  isApiError(error) ? error.status : 0,
);
