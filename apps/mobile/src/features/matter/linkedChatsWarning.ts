import { linkedChatsWarning } from "@t3tools/client-runtime/matter/linked-chats";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { M } from "gt-react-native";

import { matterBotsRequest } from "./app/api/matterBots";

/** Shows a delete confirmation, its message ending with a line when shared links will end. */
export function withLinkedChatsWarning(
  m: M,
  threads: ReadonlyArray<EnvironmentThreadShell>,
  message: string,
  confirm: (message: string) => void,
) {
  void linkedChatsWarning(
    threads,
    (environmentId, path) => matterBotsRequest<unknown>(environmentId, { method: "GET", path }),
    m,
  ).then((warning) => confirm(warning === null ? message : `${message}\n\n${warning}`));
}
