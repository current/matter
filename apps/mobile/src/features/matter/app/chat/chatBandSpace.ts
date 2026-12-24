import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { createContext, use, useLayoutEffect, useState } from "react";
import {
  makeMutable,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { matterSpring, useMatterMotion } from "./chatMotion";
import type { ChatEndState } from "./ChatMotionHeight";

/** What the dock tells the transcript's end of the working line's row over the composer. */
interface ChatBandSpace {
  readonly room: SharedValue<number>;
  readonly taken: SharedValue<boolean>;
  /** What stands over the row: the chat then ends over that. */
  readonly above: SharedValue<number>;
  /** How far the chat has made room for the row, 0 to 1. */
  readonly open: SharedValue<number>;
  readonly queuedLine: SharedValue<number>;
}

export const ChatBandContext = createContext<ChatBandSpace | null>(null);

/** The row, for as long as the dock keeps one: its line shows as the words over it make way. */
export function useBandRoom(room: number) {
  const space = use(ChatBandContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the row's height to the UI thread
  useLayoutEffect(() => {
    space?.room.set(room);
    return () => space?.room.set(0);
  }, [space, room]);
  return useAnimatedStyle(() => ({ opacity: space?.open.get() ?? 1 }));
}

/** The line in that row, for as long as it is mounted. */
export function useTakesBand() {
  const space = use(ChatBandContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the UI thread the row is in use
  useLayoutEffect(() => {
    space?.taken.set(true);
    return () => space?.taken.set(false);
  }, [space]);
}

export function useBandAbove(above: SharedValue<number>) {
  const space = use(ChatBandContext);
  useAnimatedReaction(
    () => above.get(),
    (height) => space?.above.set(height),
  );
}

/** Whether a chat has a line to show as it opens. A chat not made yet is being sent. */
export function opensWorking(shell: EnvironmentThreadShell | null) {
  return (
    shell === null ||
    threadRuntimeIsActive(shell.runtime ?? null) ||
    shell.hasPendingApprovals ||
    shell.hasPendingUserInput ||
    shell.remoteWorking === true ||
    backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks)
  );
}

/**
 * How much of the row an idle chat's end reaches into, so it ends just over the composer. The row
 * opens with its line, on the page's spring. A turn's end leaves it open, since closing it would
 * move the words: it closes while the reader is away from the end, and for a chat that opens idle.
 */
export function useChatBandSpace(opening: { open: boolean; room: number }, end: ChatEndState) {
  const { reduced } = useMatterMotion();
  const [space] = useState<ChatBandSpace>(() => ({
    room: makeMutable(opening.room),
    taken: makeMutable(opening.open),
    above: makeMutable(0),
    open: makeMutable(opening.open ? 1 : 0),
    queuedLine: end.queuedLine,
  }));
  const { room, taken, above, open } = space;
  useAnimatedReaction(
    () => taken.get(),
    (now, before) => {
      if (now) open.set(before === null ? 1 : matterSpring(1, reduced));
    },
  );
  useAnimatedReaction(
    () =>
      !taken.get() &&
      open.get() === 1 &&
      !end.pinned.get() &&
      !end.lifting.get() &&
      end.fromEnd.get() > 2 * room.get(),
    (away) => {
      if (away) open.set(0);
    },
  );
  // What comes to stand over the row takes the room back as it grows, so neither jumps.
  const spare = useDerivedValue(() => Math.max(0, (1 - open.get()) * room.get() - 2 * above.get()));
  return { space, spare };
}
