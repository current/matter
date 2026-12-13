import type { ImageRequireSource } from "react-native";

export const duoSidebarIcon: ImageRequireSource = require("../../../../../assets/icons/duo/bars-3-bottom-left.png");
export const duoComposeIcon: ImageRequireSource = require("../../../../../assets/icons/duo/compose.png");

export const duoTabIcons: Readonly<Record<string, ImageRequireSource | undefined>> = {
  HomeTab: require("../../../../../assets/icons/duo/chat.png"),
  TasksTab: require("../../../../../assets/icons/duo/task-list.png"),
  PullRequestsTab: require("../../../../../assets/icons/duo/branch-pull-request.png"),
  SettingsTab: require("../../../../../assets/icons/duo/settings.png"),
};
