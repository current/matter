import {
  BOT_LANDING,
  BOT_SPRING,
  BOT_SPRING_MS,
  botSpringAt,
  NO_ROOM_ROWS,
  roomLandingChange,
  type BotSpring,
  type RoomLiveRow,
  type RoomPost,
} from "@t3tools/client-runtime/matter/bot-landing";
import type { MatterBotAvatar as BotAvatar } from "@t3tools/contracts";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  runOnUI,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type EntryExitAnimationFunction,
  type LayoutAnimationFunction,
} from "react-native-reanimated";

import { BOT_AVATAR_SIZE, BOT_GUTTER } from "../../chat/bot/BotChatContext";
import type { BotFrameLanding } from "../../chat/bot/BotMessageFrame";
import { useChatGround } from "../../chat/chatColors";
import { MText } from "../../ui/MText";
import { MatterBotAvatar } from "../avatar/MatterBotAvatar";

/** A typing row's parts as they were last drawn, from its own top. */
export interface LiveRowPlace {
  height: number;
  /** The name over it, when it has one. */
  name: string | null;
  nameHeight: number;
  /** The line that holds the face and the words. */
  lineTop: number;
  lineHeight: number;
  words: string;
}

export type LiveRowPlaces = Map<string, LiveRowPlace>;

/** A typing row that left, fading where it stood. */
interface Ghost {
  readonly id: string;
  readonly botId: string;
  readonly top: number;
  readonly place: LiveRowPlace;
  /** Its reply carries the face and the name on. */
  readonly carried: boolean;
}

interface Plan {
  /** A new one draws the live rows afresh, so history changing above them glides nothing. */
  readonly epoch: number;
  /** Rows that mount now are being watched. */
  readonly live: boolean;
  /** Replies that land, each with the typing row whose face and name it takes over. */
  readonly landed: ReadonlyMap<string, LiveRowPlace | null>;
  readonly ghosts: readonly Ghost[];
  /** Nothing takes the place of the rows that left: the face holds a beat before it goes. */
  readonly rest: boolean;
  /** The first row added: the ghosts hang from its top. */
  readonly first: string | null;
  /** The room rows that ended unanswered leave, so nothing over them moves. */
  readonly tail: number;
}

const STILL: Plan = {
  epoch: 0,
  live: false,
  landed: new Map(),
  ghosts: [],
  rest: false,
  first: null,
  tail: 0,
};

/**
 * What lands and leaves in this render of a room. Nothing does on opening or in the first read after
 * the room was out of sight (`watched` false): that read is a sync, however few replies it brings.
 */
export function useRoomLanding(
  messages: readonly RoomPost[],
  live: readonly RoomLiveRow[],
  read: unknown,
  watched: boolean,
): { readonly plan: Plan; readonly places: LiveRowPlaces } {
  const [places] = useState<LiveRowPlaces>(() => new Map());
  const key = JSON.stringify([messages.map(({ id }) => id), live.map(({ id }) => id)]);
  const [last, setLast] = useState(() => ({
    key,
    read,
    stale: true,
    rows: roomLandingChange(NO_ROOM_ROWS, messages, live).shown,
    plan: STILL,
  }));
  const stale = !watched || (last.stale && read === last.read);
  if (key === last.key) {
    if (stale !== last.stale || (stale && read !== last.read)) setLast({ ...last, read, stale });
    return { plan: last.plan, places };
  }
  const { shown, landing } = roomLandingChange(last.rows, messages, live);
  const plan =
    landing === null || last.stale || !watched
      ? { ...STILL, epoch: last.plan.epoch + 1 }
      : planOf(last.plan.epoch, last.rows.live, landing, messages, shown.live, places, last.rows);
  const next = { key, read, stale, rows: shown, plan };
  setLast(next);
  return { plan, places };
}

function planOf(
  epoch: number,
  before: readonly RoomLiveRow[],
  landing: NonNullable<ReturnType<typeof roomLandingChange>["landing"]>,
  messages: readonly RoomPost[],
  live: readonly RoomLiveRow[],
  places: LiveRowPlaces,
  rows: { readonly rows: readonly { readonly id: string }[] },
): Plan {
  const { landed, ended } = landing;
  const known = new Set(rows.rows.map(({ id }) => id));
  const first = messages.find(({ id }) => !known.has(id))?.id ?? null;
  const from = new Map([...landed].map(([reply, row]) => [row, reply]));
  const carries = new Map<string, LiveRowPlace | null>([...landed].map(([id]) => [id, null]));
  const ghosts: Ghost[] = [];
  let top = 0;
  for (const row of before) {
    const place = places.get(row.id);
    if (!place) continue;
    const reply = from.get(row.id);
    if (reply !== undefined || ended.includes(row.id)) {
      // Past another bot's row its face would cross that bot's, so it fades with the words.
      const carried = reply !== undefined && reply === first && top === 0;
      if (carried) carries.set(reply, place);
      ghosts.push({ id: row.id, botId: row.botId, top, place, carried });
    }
    top += place.height;
  }
  return {
    epoch,
    live: true,
    landed: carries,
    ghosts,
    rest: landed.size === 0 && live.length === 0,
    first,
    tail: ghosts.reduce((sum, { id, place }) => sum + (ended.includes(id) ? place.height : 0), 0),
  };
}

/** The space over a typing row that carries its bot's name, as over a reply that does. */
const TYPING_TOP = 12;

const NEVER = { reduceMotion: ReduceMotion.Never } as const;
const FADE = { ...NEVER, easing: Easing.out(Easing.quad) } as const;
const SPRING = { ...BOT_SPRING, ...NEVER } as const;

/** Another bot's row that a landing displaced glides there; a new width moves it at once. */
export const ROOM_ROW_GLIDE: LayoutAnimationFunction = (values) => {
  "worklet";
  const still = values.currentWidth !== values.targetWidth;
  return {
    initialValues: {
      originX: values.targetOriginX,
      originY: still ? values.targetOriginY : values.currentOriginY,
      width: values.targetWidth,
      height: values.targetHeight,
    },
    animations: { originY: withSpring(values.targetOriginY, SPRING) },
  };
};

export const TYPING_IN: EntryExitAnimationFunction = () => {
  "worklet";
  return {
    initialValues: { opacity: 0 },
    animations: { opacity: withTiming(1, { ...FADE, duration: BOT_LANDING.fadeMs }) },
  };
};

const REPLY_IN: EntryExitAnimationFunction = () => {
  "worklet";
  return {
    initialValues: { opacity: 0, transform: [{ translateY: BOT_LANDING.risePx }] },
    animations: {
      opacity: withDelay(
        BOT_LANDING.fadeDelayMs,
        withTiming(1, { ...FADE, duration: BOT_LANDING.fadeMs }),
        ReduceMotion.Never,
      ),
      transform: [{ translateY: withSpring(0, SPRING) }],
    },
  };
};

const REPLY_IN_REDUCED: EntryExitAnimationFunction = () => {
  "worklet";
  return {
    initialValues: { opacity: 0 },
    animations: { opacity: withTiming(1, { ...FADE, duration: BOT_LANDING.reducedFadeMs }) },
  };
};

/** The face glides from the typing row to the foot of the reply, whose row it is as tall as. */
function faceFrom(typingTop: number, rowTop: number): EntryExitAnimationFunction {
  return (values: { targetHeight: number }) => {
    "worklet";
    const place = rowTop + values.targetHeight - BOT_AVATAR_SIZE;
    return {
      initialValues: { transform: [{ translateY: typingTop - place }] },
      animations: { transform: [{ translateY: withSpring(0, SPRING) }] },
    };
  };
}

/** How a reply's parts arrive: its words fade in, its name and face come from the typing row. */
export function replyLanding(
  place: LiveRowPlace | null,
  row: { readonly paddingTop: number; readonly grouped: boolean; readonly drop: number },
  reduced: boolean,
): BotFrameLanding {
  const body = reduced ? REPLY_IN_REDUCED : REPLY_IN;
  const carried = place !== null && !reduced && (place.name === null) === row.grouped;
  if (!carried) return { name: body, face: body, body };
  return {
    face: faceFrom(
      place.lineTop + (place.lineHeight - BOT_AVATAR_SIZE) / 2 - row.drop,
      row.paddingTop + (row.grouped ? 0 : place.nameHeight),
    ),
    body,
  };
}

function fadeOut(delay: number, duration: number): EntryExitAnimationFunction {
  return () => {
    "worklet";
    return {
      initialValues: { opacity: 1 },
      animations: {
        opacity: withDelay(delay, withTiming(0, { ...FADE, duration }), ReduceMotion.Never),
      },
    };
  };
}
const WORDS_OUT = fadeOut(0, BOT_LANDING.wordsOutMs);
const FACE_OUT = fadeOut(BOT_LANDING.faceBeatMs, BOT_LANDING.faceOutMs);

/** The typing rows that left, drawn over their old places from a view with no height of its own. */
export function RoomGhosts(props: {
  readonly plan: Plan;
  readonly avatarOf: (botId: string) => BotAvatar | undefined;
}) {
  const ground = useChatGround().hex;
  const reduced = useReducedMotion();
  if (reduced) return null;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {props.plan.ghosts.map(({ id, botId, top, place, carried }) => {
        const avatar = props.avatarOf(botId);
        return (
          <View key={id} style={[styles.ghost, { top, height: place.height }]}>
            {carried ? null : (
              <>
                {place.name === null ? null : (
                  <Animated.View
                    entering={WORDS_OUT}
                    style={[styles.part, { left: BOT_GUTTER, top: TYPING_TOP }]}
                  >
                    <MText variant="caption1" color="secondaryInk" numberOfLines={1}>
                      {place.name}
                    </MText>
                  </Animated.View>
                )}
                {avatar ? (
                  <Animated.View
                    entering={props.plan.rest ? FACE_OUT : WORDS_OUT}
                    style={[
                      styles.part,
                      { left: 0, top: place.lineTop + (place.lineHeight - BOT_AVATAR_SIZE) / 2 },
                    ]}
                  >
                    <MatterBotAvatar
                      avatar={avatar}
                      identity={botId}
                      size={BOT_AVATAR_SIZE}
                      activity="idle"
                      motion="static"
                      ground={ground}
                    />
                  </Animated.View>
                ) : null}
              </>
            )}
            <Animated.View
              entering={WORDS_OUT}
              style={[styles.words, { top: place.lineTop, height: place.lineHeight }]}
            >
              <MText variant="subheadline" color="secondaryInk" numberOfLines={1}>
                {place.words}
              </MText>
            </Animated.View>
          </View>
        );
      })}
    </View>
  );
}

/** How long after a row or a notice arrives the chat's follow counts as making way for it. */
const FOLLOW_MS = 400;

/**
 * A chat at its end scrolls at once to keep a new row in view. The rows give that distance back as a
 * transform and spring to rest, so they rise from where the reader had them instead of jumping.
 */
export function useFollowGlide() {
  const reduced = useReducedMotion();
  const until = useSharedValue(0);
  const spring = useSharedValue<BotSpring>({ x: 0, v: 0 });
  const clock = useSharedValue(1);
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: clock.get() >= 1 ? 0 : botSpringAt(spring.get(), clock.get() * BOT_SPRING_MS).x,
      },
    ],
  }));
  return {
    style,
    /** Something is arriving: the next follow is for it. */
    expect: () => {
      if (reduced) return;
      runOnUI(() => {
        "worklet";
        until.set(Date.now() + FOLLOW_MS);
      })();
    },
    /** On the UI thread, as the chat scrolls `by`. A shrinking end was already clamped by UIKit. */
    follow: (by: number) => {
      "worklet";
      if (by < 1 || Date.now() > until.get()) return;
      const now =
        clock.get() >= 1 ? { x: 0, v: 0 } : botSpringAt(spring.get(), clock.get() * BOT_SPRING_MS);
      spring.set({ x: now.x + by, v: now.v });
      clock.set(0);
      clock.set(withTiming(1, { ...NEVER, duration: BOT_SPRING_MS, easing: Easing.linear }));
    },
  };
}

const styles = StyleSheet.create({
  ghost: { position: "absolute", left: 0, right: 0 },
  // Each rests invisible: its fade starts from full ink.
  part: { position: "absolute", opacity: 0 },
  words: { position: "absolute", left: BOT_GUTTER, right: 0, justifyContent: "center", opacity: 0 },
});
