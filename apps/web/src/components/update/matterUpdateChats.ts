import { useAtomValue } from "@effect/atom-react";
import {
  matterUnfinishedChats,
  type MatterUnfinishedChat,
} from "@t3tools/client-runtime/matter/update-wait";
import { presentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { matterRoomThreadBinding } from "@t3tools/contracts/matterBotRooms";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentIdsKey } from "../../state/environmentAtomList";
import { useEnvironments } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { environmentThreadShells } from "../../state/threads";
import { buildThreadRouteParams } from "../../threadRoutes";
import { isHostedByThisApp } from "../sidebar/useUpdateEverything";

/** Null while one of the servers can't be read, since a chat may be running there. */
const unfinishedChatsAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyArray<MatterUnfinishedChat> | null => {
    const ids = key === "" ? [] : (key.split("\n") as EnvironmentId[]);
    if (ids.some((id) => get(environmentPresentations.connectionPhaseAtom(id)) !== "connected")) {
      return null;
    }
    return matterUnfinishedChats(
      ids.flatMap((id) =>
        get(environmentThreadShells.environmentThreadsAtom(id)).map((thread) =>
          presentThreadShell(id, thread),
        ),
      ),
    );
  }).pipe(Atom.withLabel(`matter-unfinished-chats:${key}`)),
);

/** The chats this app's own restart would cut off; `read` looks again at that very moment. */
export function useMatterUnfinishedChats() {
  const { environments } = useEnvironments();
  const atom = unfinishedChatsAtom(
    environmentIdsKey(
      environments
        .filter((environment) => environment.entry.enabled && isHostedByThisApp(environment))
        .map(({ environmentId }) => environmentId),
    ),
  );
  return { chats: useAtomValue(atom), read: () => appAtomRegistry.get(atom) };
}

export function matterUnfinishedChatLink({ bot, ref }: MatterUnfinishedChat) {
  const { environmentId } = ref;
  const room = matterRoomThreadBinding(ref.threadId);
  if (room !== null) {
    const { roomId } = room;
    return {
      to: "/bots/matter/rooms/$roomId",
      params: { roomId },
      search: { environmentId },
    } as const;
  }
  if (bot === null) {
    return { to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) } as const;
  }
  return {
    to: "/bots/matter/$botId",
    params: { botId: bot.id },
    search: { environmentId, ...(bot.topic === null ? {} : { topic: bot.topic }) },
  } as const;
}
