import type { MatterTaskStatus } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import type { MatterTaskSectionId } from "../../tasks/matterTasksList";

// Headers and menu items are titles, so they take title case as the sheet's rows and iOS menus do.
const TITLE: Record<MatterTaskSectionId, string> = {
  awaiting: msg("Awaiting You", {
    $context: "task list section, tasks whose agent needs the user",
  }),
  todo: msg("To Do", { $context: "task status, as a title" }),
  in_progress: msg("In Progress", { $context: "task status, as a title" }),
  in_review: msg("In Review", { $context: "task status, as a title" }),
  done: msg("Done", { $context: "task status, as a title; finished tasks" }),
};

export function taskSectionTitle(id: MatterTaskSectionId, resolve: MessageResolver) {
  return resolve(TITLE[id]);
}

export function taskStatusTitle(status: MatterTaskStatus, resolve: MessageResolver) {
  return resolve(TITLE[status]);
}
