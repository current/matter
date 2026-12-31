import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { StackActions, useNavigationState } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { requireNativeView } from "expo";
import { use, useEffect, useRef, useState, type PropsWithChildren } from "react";
import { StyleSheet, type NativeSyntheticEvent, type ViewProps } from "react-native";
import {
  useFocusedInputHandler,
  useReanimatedFocusedInput,
} from "react-native-keyboard-controller";
import { runOnJS, useAnimatedReaction, useSharedValue } from "react-native-reanimated";

import { startOpeningEnvironmentThread } from "../../../../state/threads";
import type { GitActionProgress } from "../../../../state/use-vcs-action-state";
import type { HardwareKeyboardCommand } from "../../../keyboard/hardwareKeyboardCommands";
import { GitActionProgressOverlay } from "../../../threads/GitActionProgressOverlay";
import { jumpToMatterAttention } from "../../attention/useNextAttention";
import { openNewChat } from "../composer/newChatFocus";
import { chatKey } from "../navigation/chatPlacement";
import { matterNavigationRef } from "../navigation/matterLinking";
import type { ChatParams } from "../navigation/matterRoutes";
import { useDrawerRevealed } from "../drawer/useDrawerMotion";
import { ShellSideInsetsContext, useShellChrome } from "../navigation/shellChrome";
import { useOpenChat, useOpenSearch } from "../navigation/useOpenChat";
import { readChatOrder, useHasChatOrder } from "./chatOrderStore";
import {
  adjacentChatKey,
  enabledMatterKeyCommands,
  matterBackTarget,
  shownSectionStack,
  type MatterKeyState,
} from "./keyCommandMap";

/**
 * Upstream's key commands view, with its children flattened into it. An Expo view keeps each child
 * as a view of its own unless told otherwise (Expo reads the prop inverted), and an open chat is
 * already at the 64 levels XCTest can read before it loses the window.
 */
const KeyCommandsHost = requireNativeView<
  ViewProps & {
    readonly enabledCommands: ReadonlyArray<HardwareKeyboardCommand>;
    readonly onCommand: (
      event: NativeSyntheticEvent<{ readonly command: HardwareKeyboardCommand }>,
    ) => void;
  }
>("T3KeyboardCommands");

const IDLE: GitActionProgress = { phase: "idle", label: null, description: null };
const FEEDBACK_MS = 3_000;

function scopedRef(chat: ChatParams | null): ScopedThreadRef | null {
  return chat === null
    ? null
    : {
        environmentId: EnvironmentId.make(chat.environmentId),
        threadId: ThreadId.make(chat.threadId),
      };
}

/**
 * A hardware keyboard's shortcuts for the shell, each named in the ⌘-hold overlay. Mount inside
 * the shell's chrome provider, around everything it draws: the native view answers keys while it,
 * or a field inside it, has focus. Pages pushed over the shell are outside it.
 */
export function MatterKeyCommands(props: PropsWithChildren) {
  const gt = useGT();
  const chrome = useShellChrome();
  const sides = use(ShellSideInsetsContext);
  const openSearch = useOpenSearch();
  const openChat = useOpenChat();
  const sectionDepth = useNavigationState((state) => shownSectionStack(state)?.depth ?? 0);
  const hasChats = useHasChatOrder();

  // The keyboard controller follows every field's focus, the native composer's included; with a
  // hardware keyboard the software keyboard's own events don't come. It also counts this view,
  // which takes first responder to hear keys, so only a focus that reports a caret is a field.
  const { input } = useReanimatedFocusedInput();
  const caret = useSharedValue(-1);
  useFocusedInputHandler({
    onSelectionChange: (event) => {
      "worklet";
      caret.set(event.target);
    },
  });
  const [textFocused, setTextFocused] = useState(false);
  useAnimatedReaction(
    () => {
      const focused = input.get();
      return focused !== null && focused.target === caret.get();
    },
    (now, before) => {
      if (now !== before) runOnJS(setTextFocused)(now);
    },
  );

  const [feedback, setFeedback] = useState<GitActionProgress>(IDLE);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearTimer = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const dismissFeedback = () => {
    clearTimer();
    setFeedback(IDLE);
  };
  const showFeedback = (label: string) => {
    clearTimer();
    setFeedback({ phase: "success", label, description: null });
    timer.current = setTimeout(() => {
      timer.current = null;
      setFeedback(IDLE);
    }, FEEDBACK_MS);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the feedback toast's timer on unmount
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const drawerRevealed = useDrawerRevealed(chrome.drawer);
  const state: MatterKeyState = {
    drawerRevealed,
    canToggleSidebar: chrome.menu !== null,
    sectionDepth,
    textFocused,
    onHome: chrome.section === "HomeTab",
    canWalkChats: hasChats && chrome.openChat !== null,
  };

  const open = (chat: ChatParams) => {
    startOpeningEnvironmentThread(
      EnvironmentId.make(chat.environmentId),
      ThreadId.make(chat.threadId),
    );
    openChat(chat);
  };

  const onCommand = (command: HardwareKeyboardCommand) => {
    switch (command) {
      case "newTask":
        openNewChat(chrome);
        return;
      case "focusSearch":
      case "commandPalette":
        openSearch();
        return;
      case "toggleSidebar":
        chrome.toggleSidebar();
        return;
      case "nextAttention": {
        const { next, empty, computer } = jumpToMatterAttention(scopedRef(chrome.chat));
        if (computer) return;
        if (next === null) {
          showFeedback(empty ? gt`Nothing needs you` : gt`Nothing else needs you`);
          return;
        }
        open({ environmentId: next.environmentId, threadId: next.threadId });
        return;
      }
      case "back": {
        const target = matterBackTarget(state);
        if (target === "drawer") chrome.drawer?.close();
        if (target === "section") {
          // From the container: a screen's own dispatch adds its route as the source, and a pop
          // sourced outside the section's stack does nothing.
          const stack = shownSectionStack(matterNavigationRef.getRootState());
          if (stack?.key)
            matterNavigationRef.dispatch({ ...StackActions.pop(), target: stack.key });
        }
        return;
      }
      case "paletteDismiss":
        if (state.drawerRevealed) chrome.drawer?.close();
        return;
      case "paletteNext":
      case "palettePrevious": {
        const order = readChatOrder();
        const key = adjacentChatKey(
          order.keys,
          chatKey(chrome.chat),
          command === "paletteNext" ? "next" : "previous",
        );
        const chat = key === null ? undefined : order.byKey.get(key);
        if (chat) open(chat);
        return;
      }
      default:
        return;
    }
  };

  return (
    <KeyCommandsHost
      enabledCommands={enabledMatterKeyCommands(state)}
      onCommand={(event) => onCommand(event.nativeEvent.command)}
      collapsableChildren={false}
      // The shell's outermost view, so it keeps the shell's sides clear.
      style={[styles.fill, { marginLeft: sides.left, marginRight: sides.right }]}
    >
      {props.children}
      <GitActionProgressOverlay progress={feedback} onDismiss={dismissFeedback} />
    </KeyCommandsHost>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
