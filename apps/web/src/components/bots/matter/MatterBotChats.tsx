import { RegistryContext, useAtomMount } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import * as Atom from "effect/reactivity/Atom";
import { useContext, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { useQuietThreadShell } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { threadFamilies } from "../../../state/threads";
import { matterBotsApi, useMatterBotsQuery } from "./matterBotsApi";
import { botChatBelongsTo, topicsForBot } from "./matterBotTopics.logic";

const noFamily = Atom.make(null);

/** Resolves a bot's single continuous main chat (and gracefully resolves any legacy `?topic=` link). */
export function useBotChats(
  config: MatterApiConfig | null,
  bot: MatterBotWithActivity | null,
  main: ScopedThreadRef | null,
  topic: string | undefined,
  revision: number,
) {
  const registry = useContext(RegistryContext);
  // Older settled chats, including Main, can be absent from the initial shell.
  useAtomMount(main ? threadFamilies.mountAtom(main.environmentId, main.threadId) : noFamily);
  const family = useEnvironmentQuery(
    main ? threadFamilies.familyAtom(main.environmentId, main.threadId) : null,
  );
  const mainShell = useQuietThreadShell(main);
  const mainReady = !!(
    main &&
    bot &&
    mainShell?.id === main.threadId &&
    botChatBelongsTo(mainShell, main, bot.projectId)
  );
  const [attempt, setAttempt] = useState(0);
  const botId = bot?.topicsSupported === true ? bot.id : null;
  const query = useMatterBotsQuery(
    config && main && botId && topic !== undefined
      ? JSON.stringify([main, botId, topic, revision, attempt])
      : null,
    (signal) =>
      config && botId
        ? matterBotsApi.topics(
            config,
            botId,
            AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          )
        : Promise.resolve(null),
  );
  const topics =
    botId && main && config && !query.error ? topicsForBot(query.data, main, botId) : null;
  const selected = topics?.find((row) => row.threadId === topic);
  const threadRef =
    topic === undefined
      ? main
      : selected && main
        ? { environmentId: main.environmentId, threadId: selected.threadId }
        : null;
  const shell = useQuietThreadShell(threadRef);
  const ready =
    mainReady &&
    shell &&
    shell.id === threadRef?.threadId &&
    botChatBelongsTo(shell, main, mainShell.projectId);
  const refresh = () => setAttempt((value) => value + 1);
  return {
    mainShell,
    mainReady,
    selected,
    refresh,
    threadRef: ready ? threadRef : null,
    shell: ready ? shell : null,
    pending:
      ((!mainShell || (selected && !shell)) && family.isPending) ||
      (topic !== undefined && !selected && query.loading),
    retry: () => {
      refresh();
      if (main) threadFamilies.refresh(registry, main.environmentId, main.threadId);
    },
  };
}
