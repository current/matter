import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { useGT } from "gt-react-native";
import { use } from "react";
import { useKeyboardState } from "react-native-keyboard-controller";
import type { SharedValue } from "react-native-reanimated";

import { HeaderDisc } from "../home/HeaderDisc";
import { MenuDisc } from "../home/MenuDisc";
import { useMatterNavigation, type ChatParams } from "../navigation/matterRoutes";
import { ShellChromeContext } from "../navigation/shellChrome";
import {
  TabletopButton,
  TabletopCapsule,
  TabletopDeck,
  TabletopMenu,
} from "../navigation/TabletopDeck";
import { MSymbol } from "../ui/MSymbol";
import { PAGE_COLUMN, useLayoutMargin } from "../ui/tokens";
import { useChatGround } from "./chatColors";
import { GIT_SYMBOL, useChatBarModel } from "./chatHeader";
import { JumpToLatestButton } from "./JumpToLatestButton";

/**
 * The chat's controls in the Duo's tabletop pose, on the deck under the crease, while the bar
 * above keeps the title: the drawer's menu (Back for a pushed chat), the jump to the newest
 * message, and the git menu (a bot's Computer), pull request and More in one capsule, as the bar
 * groups them.
 */
export function ChatDeckBar(props: {
  readonly chat: ChatParams;
  readonly placement: "pushed" | "page";
  readonly pill: ChatScrollState["pill"];
  readonly onJumpToLatest: () => void;
  readonly fromEnd: SharedValue<number>;
}) {
  const gt = useGT();
  const chrome = use(ShellChromeContext);
  const navigation = useMatterNavigation();
  const margin = useLayoutMargin();
  // The keyboard covers the deck, so its own jump button above the composer takes over.
  const keyboardShown = useKeyboardState((keyboard) => keyboard.isVisible);
  const { git, pullRequest, more, computer } = useChatBarModel(props.chat, props.placement);
  const disc = props.placement === "page" ? (chrome?.menuDisc ?? null) : null;
  const ground = useChatGround();
  return (
    <TabletopDeck
      ground={ground.hex}
      fade={{
        gradient: `linear-gradient(180deg, rgba(${ground.rgb}, 0) 0%, rgb(${ground.rgb}) 100%)`,
        fromEnd: props.fromEnd,
      }}
      column={PAGE_COLUMN + 2 * margin}
      leading={
        disc !== null ? (
          <MenuDisc drawer={disc} shown={chrome?.section === "HomeTab"} sidebar />
        ) : chrome?.zen && props.placement === "page" ? (
          <HeaderDisc label={gt`Back to Recents`} onPress={() => chrome.openSection("HomeTab")}>
            <MSymbol name="arrow.left" size={19} color="label" />
          </HeaderDisc>
        ) : props.placement === "pushed" ? (
          <HeaderDisc label={gt`Back`} onPress={() => navigation.goBack()}>
            <MSymbol name="chevron.left" size={19} weight="semibold" color="label" />
          </HeaderDisc>
        ) : null
      }
      center={
        <JumpToLatestButton
          pill={keyboardShown ? null : props.pill}
          onPress={props.onJumpToLatest}
        />
      }
      trailing={
        git !== null || computer || pullRequest !== null || more.length > 0 ? (
          <TabletopCapsule>
            {git !== null ? (
              <TabletopMenu
                icon={GIT_SYMBOL}
                label={git.title}
                {...(git.status ? { title: git.status } : {})}
                items={git.items}
              />
            ) : null}
            {computer ? (
              <TabletopButton icon="display" label={gt`Computer`} onPress={computer} />
            ) : null}
            {pullRequest !== null ? (
              <TabletopButton
                icon={pullRequest.glyph}
                label={pullRequest.label}
                onPress={pullRequest.open}
              />
            ) : null}
            {more.length > 0 ? (
              <TabletopMenu icon="ellipsis" label={gt`More`} items={more} />
            ) : null}
          </TabletopCapsule>
        ) : null
      }
    />
  );
}
