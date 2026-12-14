import { useLayoutEffect, useState, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { BotModeCrew } from "./BotModeCrew";
import { BotModeRooms } from "./BotModeRooms";
import { BotModeToday } from "./BotModeToday";
import type { BotModePage } from "./botModeTypes";
import { useBotModeContext } from "./useBotModeData";

/** Under Reduce Motion a fade is still what a page change should do, so it opts out of the cut. */
const FADE = { duration: 180, reduceMotion: ReduceMotion.Never } as const;

/** Bot Mode's pages, each kept once visited so its scroll and state survive a switch. */
export function BotModePages(props: { readonly page: BotModePage }) {
  const context = useBotModeContext();
  const [shown, setShown] = useState(props.page);
  const [visited, setVisited] = useState<readonly BotModePage[]>([props.page]);
  const [leaving, setLeaving] = useState<BotModePage | null>(null);
  if (shown !== props.page) {
    setLeaving(shown);
    setShown(props.page);
    if (!visited.includes(props.page)) setVisited([...visited, props.page]);
  }
  const page = (key: BotModePage): ReactNode => {
    switch (key) {
      case "crew":
        return <BotModeCrew context={context} />;
      case "rooms":
        return <BotModeRooms context={context} />;
      case "today":
        return <BotModeToday context={context} />;
    }
  };
  return (
    <>
      {visited.map((key) => (
        <PageLayer
          key={key}
          active={key === shown}
          leaving={key === leaving && key !== shown}
          fadeIn={leaving !== null}
          onShown={setLeaving}
        >
          {page(key)}
        </PageLayer>
      ))}
    </>
  );
}

function PageLayer(props: {
  readonly active: boolean;
  readonly leaving: boolean;
  /** Shown after another page; the first page of all appears at once. */
  readonly fadeIn: boolean;
  readonly onShown: (leaving: null) => void;
  readonly children: ReactNode;
}) {
  const opacity = useSharedValue(1);
  const { active, fadeIn, onShown } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the UI thread's fade in the commit that shows the page
  useLayoutEffect(() => {
    if (!active || !fadeIn) return;
    opacity.value = 0;
    opacity.value = withTiming(1, FADE, (finished) => {
      if (finished) scheduleOnRN(onShown, null);
    });
  }, [active, fadeIn, opacity, onShown]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const visible = props.active || props.leaving;
  return (
    <Animated.View
      pointerEvents={props.active ? "auto" : "none"}
      accessibilityElementsHidden={!props.active}
      importantForAccessibility={props.active ? "auto" : "no-hide-descendants"}
      style={[
        StyleSheet.absoluteFill,
        { display: visible ? "flex" : "none", zIndex: props.active ? 1 : 0 },
        fade,
      ]}
    >
      {props.children}
    </Animated.View>
  );
}
