import { MenuView, type MenuAction } from "@react-native-menu/menu";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { useColorScheme } from "react-native";

import { useMatterNeedsYouChats } from "../../attention/useNextAttention";
import { menuTint } from "../chats/chatRowActions";

const MAX_ITEMS = 12;

/**
 * A long press on Needs You lists the chats it will open, in order, so the row that jumps to one
 * chat shows what waits before it is tapped.
 */
export function NeedsYouMenu(props: {
  readonly onOpen: (ref: ScopedThreadRef) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const chats = useMatterNeedsYouChats();
  const failed = gt`Failed`;
  const waiting = gt`Waiting on you`;
  const actions: MenuAction[] = chats.slice(0, MAX_ITEMS).map((chat) => ({
    id: chat.key,
    title: chat.title,
    subtitle: chat.failed ? failed : waiting,
    image: chat.failed ? "exclamationmark.triangle" : "hand.raised",
    imageColor: menuTint(dark),
  }));
  return (
    <MenuView
      title={gt`Needs You`}
      actions={actions}
      themeVariant={dark ? "dark" : "light"}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => {
        const chat = chats.find((candidate) => candidate.key === nativeEvent.event);
        if (chat) props.onOpen(chat.ref);
      }}
    >
      {props.children}
    </MenuView>
  );
}
