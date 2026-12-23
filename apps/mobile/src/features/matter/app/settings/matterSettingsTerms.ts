import { msg, type Msg } from "gt-react-native";

/**
 * Search words for pages whose contents differ from the classic page of the same name, whose own
 * words (`settings-search.ts`) would find settings this interface doesn't have.
 */
export const MATTER_APPEARANCE_TERMS: readonly (string | Msg)[] = [
  msg({ context: "settings search keyword" })`theme`,
  msg({ context: "settings search keyword" })`dark mode`,
  msg({ context: "settings search keyword" })`light mode`,
  msg({ context: "settings search keyword" })`colors`,
  msg({ context: "settings search keyword" })`font size`,
  msg({ context: "settings search keyword" })`text size`,
  msg({ context: "settings search keyword" })`code`,
  msg({ context: "settings search keyword" })`diffs`,
  msg({ context: "settings search keyword" })`word break`,
  msg({ context: "settings search keyword" })`math`,
  msg({ context: "settings search keyword" })`sidebar`,
  msg({ context: "settings search keyword" })`tabs`,
  msg({ context: "settings search keyword" })`navigation`,
];

export const MATTER_CHAT_TERMS: readonly (string | Msg)[] = [
  msg({ context: "settings search keyword" })`hide tool calls`,
  msg({ context: "settings search keyword" })`work log`,
];

export const MATTER_LABS_TERMS: readonly (string | Msg)[] = [
  msg({ context: "settings search keyword" })`beta`,
  msg({ context: "settings search keyword" })`fast worktree checkout`,
  msg({ context: "settings search keyword" })`clone cache`,
  msg({ context: "settings search keyword" })`navigation`,
  msg({ context: "settings search keyword" })`zen mode`,
  msg({ context: "settings search keyword" })`glass bar`,
];
