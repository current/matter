import type { MatterTaskStatus } from "@t3tools/contracts/matterTasks";
import { msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import type { MatterTaskSectionId } from "../../tasks/matterTasksList";

// Headers and menu items are titles, so they take title case as the sheet's rows and iOS menus do.
const TITLE: Record<MatterTaskSectionId, string | Msg> = {
  awaiting: msg({ context: "task list section, tasks whose agent needs the user" })`Awaiting You`,
  todo: msg({ context: "task status, as a title" })`To Do`,
  in_progress: msg({ context: "task status, as a title" })`In Progress`,
  in_review: msg({ context: "task status, as a title" })`In Review`,
  done: msg({ context: "task status, as a title; finished tasks" })`Done`,
};

export function taskSectionTitle(id: MatterTaskSectionId, resolve: MessageResolver) {
  return resolve(TITLE[id]);
}

export function taskStatusTitle(status: MatterTaskStatus, resolve: MessageResolver) {
  return resolve(TITLE[status]);
}
