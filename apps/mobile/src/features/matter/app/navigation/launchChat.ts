import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import { EMPTY_SHELL_STATE } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { Dimensions, Linking, Platform } from "react-native";

import { environmentCatalog } from "../../../../connection/catalog";
import { shouldHandleAppLink } from "../../../../lib/appLinking";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentShell } from "../../../../state/shell";
import { whenMatterInterfaceKnown } from "../matterInterfaceStore";
import { loadRosterCache } from "../api/matterBotsCache";
import { loadLastChat, pendingLastChat } from "./lastChatStore";
import { readHomeNavigation } from "./homeNavigation";
import { getMatterNavigation, loadMatterNavigation } from "./matterNavigationStore";
import type { ChatParams } from "./matterRoutes";
import { isSplitShell } from "./shellLayout";

let preopened: ChatParams | null = null;

/** Startup and the mounted shell race to preopen the same saved selection. */
export function preopenLastChat(chat: ChatParams) {
  if (pendingLastChat() !== chat || preopened === chat) return;
  if (asideSessionIdOfThread(chat.threadId) !== null) return;
  const { startOpeningEnvironmentThread } =
    require("../../../../state/threads") as typeof import("../../../../state/threads");
  preopened = chat;
  startOpeningEnvironmentThread(chat.environmentId as EnvironmentId, chat.threadId as ThreadId);
}

function restoresInPage() {
  const mode = getMatterNavigation();
  if (mode.zen || mode.bot || readHomeNavigation()) return false;
  return (
    mode.value === "sidebar" ||
    (Platform.OS === "ios" && isSplitShell({ ...Dimensions.get("window"), isPad: Platform.isPad }))
  );
}

/** Start the device reads together, independently of the splash and App evaluation. */
export function startLaunchChatPreopen(startClassic: (() => () => void) | undefined) {
  let stopped = false;
  let unsubscribe: (() => void) | undefined;
  const stop = () => {
    stopped = true;
    unsubscribe?.();
    unsubscribe = undefined;
  };

  const start = async () => {
    const saved = Promise.all([loadLastChat(), loadMatterNavigation()]);
    void loadRosterCache();
    const [matter, url] = await Promise.all([
      new Promise<boolean>(whenMatterInterfaceKnown),
      Linking.getInitialURL(),
    ]);
    if (stopped) return;
    if (url) {
      const { hasCloudPublicConfig } =
        require("../../../cloud/publicConfig") as typeof import("../../../cloud/publicConfig");
      if (shouldHandleAppLink(url, hasCloudPublicConfig())) return;
    }
    if (!matter) {
      unsubscribe = startClassic?.();
      return;
    }
    await saved;
    const chat = pendingLastChat();
    if (stopped || !chat || !restoresInPage() || asideSessionIdOfThread(chat.threadId) !== null)
      return;

    // Only a row on this machine can trigger restore. On a cache miss the mounted shell
    // handles a later live row within its usual restore window.
    const ready = Atom.make((get) => {
      const catalog = get(environmentCatalog.catalogValueAtom);
      if (!catalog.isReady) return null;
      const id = chat.environmentId as EnvironmentId;
      if (!catalog.entries.get(id)?.enabled) return false;
      const shell = get(environmentShell.stateValueAtom(id));
      if (shell === EMPTY_SHELL_STATE) return null;
      return (
        Option.isSome(shell.snapshot) &&
        shell.snapshot.value.threads.some((row) => row.id === chat.threadId)
      );
    });
    const tryOpen = (known: boolean | null) => {
      if (stopped || known === null) return;
      stop();
      if (known && restoresInPage()) preopenLastChat(chat);
    };
    unsubscribe = appAtomRegistry.subscribe(ready, tryOpen);
    tryOpen(appAtomRegistry.get(ready));
  };
  void start().catch(stop);
  return stop;
}
