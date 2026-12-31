import {
  BOT_LANDING,
  BOT_SPRING,
  BOT_SPRING_MS,
  botSpringAt,
  NO_ROOM_ROWS,
  roomLandingChange,
  roomNotePlaces,
  type BotSpring,
  type RoomLiveRow,
  type RoomPost,
} from "@t3tools/client-runtime/matter/bot-landing";
import type { MatterBotAvatar as BotAvatar } from "@t3tools/contracts/matterNativeBots";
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
import { withSteadyClock } from "../../ui/steadyClock";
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
  /** Bots still at work make way for them. */
  readonly displaces: boolean;
  readonly ghosts: readonly Ghost[];
  /** Nothing takes the place of the rows that left: the face holds a beat before it goes. */
  readonly rest: boolean;
  /** The first row added: the ghosts hang from its top. */
  readonly first: string | null;
  /** The room rows that ended unanswered leave at the end, so nothing over them moves. */
  readonly tail: number;
  /** Notes that came in place of their bot's row, each as tall as it was for as long as it shows. */
  readonly noteRooms: ReadonlyMap<string, number>;
  /** Notes that arrive now. */
  readonly notes: ReadonlySet<string>;
  /** The first of them in its row's place: the ghosts hang from its top. */
  readonly firstNote: string | null;
  /** The message whose new notes push down the ones after it, or -1. */
  readonly under: number;
}

const STILL: Plan = {
  epoch: 0,
  live: false,
  landed: new Map(),
  displaces: false,
  ghosts: [],
  rest: false,
  first: null,
  tail: 0,
  noteRooms: new Map(),
  notes: new Set(),
  firstNote: null,
  under: -1,
};

/**
 * What lands and leaves in this render of a room. Nothing does on opening or in the first read after
 * the room was out of sight (`watched` false): that read is a sync, however few replies it brings.
 */
export function useRoomLanding(
  messages: readonly RoomPost[],
  live: readonly RoomLiveRow[],
  /** The notes under messages a bot didn't answer. */
  notes: readonly { readonly id: string; readonly messageId: string }[],
  read: unknown,
  watched: boolean,
  /** A notice stands over the field, in the room a row that left would keep. */
  noticed: boolean,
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
      ? { ...STILL, epoch: last.plan.epoch + 1, noteRooms: last.plan.noteRooms }
      : planOf(last.plan, last.rows, landing, messages, shown.live, places, notes, noticed);
  const next = { key, read, stale, rows: shown, plan };
  setLast(next);
  return { plan, places };
}

function planOf(
  { epoch, noteRooms }: Plan,
  before: {
    readonly live: readonly RoomLiveRow[];
    readonly rows: readonly { readonly id: string }[];
  },
  landing: NonNullable<ReturnType<typeof roomLandingChange>["landing"]>,
  messages: readonly RoomPost[],
  live: readonly RoomLiveRow[],
  places: LiveRowPlaces,
  notes: readonly { readonly id: string; readonly messageId: string }[],
  noticed: boolean,
): Plan {
  const { landed, ended } = landing;
  const known = new Set(before.rows.map(({ id }) => id));
  const first = messages.find(({ id }) => !known.has(id))?.id ?? null;
  const from = new Map([...landed].map(([reply, row]) => [row, reply]));
  const carries = new Map<string, LiveRowPlace | null>([...landed].map(([id]) => [id, null]));
  const ghosts: Ghost[] = [];
  let top = 0;
  for (const row of before.live) {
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
  const heights = new Map(
    ghosts.filter(({ id }) => ended.includes(id)).map(({ id, place }) => [id, place.height]),
  );
  const arrived = notes.filter(({ id }) => heights.has(id));
  const { inPlace, under } = roomNotePlaces(
    messages,
    arrived,
    first,
    ghosts.some(({ carried }) => carried),
  );
  const rooms = [...heights].filter(([id]) => inPlace.has(id));
  return {
    epoch,
    live: true,
    landed: carries,
    displaces: live.length > 0,
    ghosts,
    rest: landed.size === 0 && live.length === 0,
    first,
    tail: [...heights].reduce((sum, [id, height]) => sum + (inPlace.has(id) ? 0 : height), 0),
    noteRooms: noticed ? noteRooms : new Map([...noteRooms, ...rooms]),
    notes: new Set(arrived.map(({ id }) => id)),
    firstNote: arrived.find(({ id }) => inPlace.has(id))?.id ?? null,
    under,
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

function replyIn(fadeDelay: number): EntryExitAnimationFunction {
  return () => {
    "worklet";
    return {
      initialValues: { opacity: 0, transform: [{ translateY: BOT_LANDING.risePx }] },
      animations: {
        opacity: withDelay(
          fadeDelay,
          withTiming(1, { ...FADE, duration: BOT_LANDING.fadeMs }),
          ReduceMotion.Never,
        ),
        transform: [{ translateY: withSpring(0, SPRING) }],
      },
    };
  };
}
const REPLY_IN = replyIn(BOT_LANDING.fadeDelayMs);
/** By then a displaced row's glide is all but done, so it never crosses the reply's words. */
const REPLY_IN_CLEARED = replyIn(200);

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
  displaces: boolean,
  reduced: boolean,
): BotFrameLanding {
  const body = reduced ? REPLY_IN_REDUCED : displaces ? REPLY_IN_CLEARED : REPLY_IN;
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

/**
 * How long after a row or a notice arrives the chat's follow counts as making way for it: past what
 * a busy phone takes to mount it.
 */
const FOLLOW_MS = 1000;

/** A distance rows were moved by at once, which they give back and spring out of. */
function useGivenBack() {
  const spring = useSharedValue<BotSpring>({ x: 0, v: 0 });
  const clock = useSharedValue(1);
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: clock.get() >= 1 ? 0 : botSpringAt(spring.get(), clock.get() * BOT_SPRING_MS).x,
      },
    ],
  }));
  const give = (by: number) => {
    "worklet";
    if (Math.abs(by) < 1) return;
    const now =
      clock.get() >= 1 ? { x: 0, v: 0 } : botSpringAt(spring.get(), clock.get() * BOT_SPRING_MS);
    spring.set({ x: now.x + by, v: now.v });
    clock.set(0);
    const glide = withTiming(1, { ...NEVER, duration: BOT_SPRING_MS, easing: Easing.linear });
    clock.set(withSteadyClock(glide, undefined, 0, true));
  };
  return { style, give };
}

/**
 * A chat at its end scrolls at once to keep a new row in view, or as a notice leaves. The rows give
 * that distance back as a transform and spring to rest, so they move from where the reader had them.
 */
export function useFollowGlide() {
  const reduced = useReducedMotion();
  const until = useSharedValue(0);
  const inserted = useSharedValue(0);
  const { style, give } = useGivenBack();
  const { style: below, give: giveBelow } = useGivenBack();
  return {
    style,
    /** For the rows under a note that came in among them: they give back what it pushed them by. */
    below,
    /** Something comes or goes: the next follow is for it. `note` is the height of such a note. */
    expect: (note = 0) => {
      if (reduced) return;
      runOnUI(() => {
        "worklet";
        until.set(Date.now() + FOLLOW_MS);
        if (note > 0) inserted.set(note);
      })();
    },
    /** On the UI thread, as the chat follows its end `by` a distance and moves by `moved` in all. */
    follow: (by: number, moved: number) => {
      "worklet";
      const note = inserted.get();
      if (note > 0) inserted.set(0);
      if (Date.now() > until.get()) return;
      give(by);
      giveBelow(note > 0 ? moved - note : by);
    },
  };
}

const styles = StyleSheet.create({
  ghost: { position: "absolute", left: 0, right: 0 },
  // Each rests invisible: its fade starts from full ink.
  part: { position: "absolute", opacity: 0 },
  words: { position: "absolute", left: BOT_GUTTER, right: 0, justifyContent: "center", opacity: 0 },
});
