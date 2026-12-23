import { useAuth } from "@clerk/expo";
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused } from "@react-navigation/native";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useEffect, useRef, type ReactNode } from "react";
import { Platform, Image, ScrollView, StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { accountSheetPresentedAtom } from "../../../layout/account-presentation";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useDuoSpread } from "../navigation/useShellLayout";
import { MButton } from "../ui/MButton";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, READABLE_COLUMN, useLayoutMargin, useMatterTint } from "../ui/tokens";
import { evaluateWelcomeSignInAdvance } from "./onboardingFlow";

const APP_ICON = require("../../../../../../../assets/nightly/nightly-web-apple-touch-180.png");

const WELCOME_EASE = Easing.out(Easing.cubic);
const ENTER = FadeInDown.duration(300).easing(WELCOME_EASE).reduceMotion(ReduceMotion.Never);
const ENTER_FEATURES = FadeInDown.duration(300)
  .delay(120)
  .easing(WELCOME_EASE)
  .reduceMotion(ReduceMotion.Never);
const REDUCED_ENTER = FadeIn.duration(200).easing(WELCOME_EASE).reduceMotion(ReduceMotion.Never);

/**
 * First launch: what Matter does, then one way in. It goes away once a machine is saved. On the
 * iPhone Duo's inner display it lies across the two halves, the welcome on one and the features and
 * the way in on the other, split at the crease whether or not the display is folded.
 */
export function WelcomeScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  const spread = useDuoSpread();
  const reduced = useReducedMotion();
  const hero = (
    <Animated.View entering={reduced ? REDUCED_ENTER : ENTER} style={styles.hero}>
      <Image
        source={APP_ICON}
        accessibilityIgnoresInvertColors
        style={styles.icon}
        accessibilityElementsHidden
      />
      <MText variant="largeTitle" align="center" accessibilityRole="header">
        {gt`Welcome to Matter`}
      </MText>
      <MText color="secondaryLabel" align="center">
        {Platform.OS === "ios" && Platform.isPad
          ? gt`Run and steer your coding agents from your iPad.`
          : gt`Run and steer your coding agents from your phone.`}
      </MText>
    </Animated.View>
  );
  const features = (
    <Animated.View entering={reduced ? REDUCED_ENTER : ENTER_FEATURES} style={styles.features}>
      <Feature
        symbol="desktopcomputer"
        title={gt`Your machines, anywhere`}
        body={
          hasCloudPublicConfig()
            ? gt`Pair with Matter on your computer over your network, tailnet or Matter Connect.`
            : gt`Pair with Matter on your computer over your network or tailnet.`
        }
      />
      <Feature
        symbol="bubble.left.and.text.bubble.right"
        title={gt`Every chat in sync`}
        body={gt`Pick up any thread, answer questions and approve work as it happens.`}
      />
      <Feature
        symbol="lock.shield"
        title={gt`Your code stays home`}
        body={gt`Agents run on your machines, with their own keys. This phone only steers.`}
      />
    </Animated.View>
  );
  const actions = (
    <View style={styles.actions}>
      <MButton title={gt`Connect a Machine`} onPress={() => navigation.navigate("Pair")} />
      {hasCloudPublicConfig() ? <ConnectSignIn /> : null}
    </View>
  );

  if (spread) {
    const vertical = spread.axis === "vertical";
    // Each half keeps the window's safe area only on the sides that meet the window's edges.
    const half = (first: boolean) => ({
      paddingTop: (vertical || first ? insets.top : 0) + 24,
      paddingBottom: (vertical || !first ? insets.bottom : 0) + 24,
      paddingHorizontal: margin + 8,
    });
    return (
      <View style={[styles.fill, styles.ground, { flexDirection: vertical ? "row" : "column" }]}>
        <WelcomeHalf length={spread.start} vertical={vertical} style={half(true)}>
          {hero}
        </WelcomeHalf>
        <View
          style={
            vertical ? { width: spread.end - spread.start } : { height: spread.end - spread.start }
          }
        />
        <WelcomeHalf length={spread.length - spread.end} vertical={vertical} style={half(false)}>
          <View style={styles.pageGap}>
            {features}
            {actions}
          </View>
        </WelcomeHalf>
      </View>
    );
  }

  return (
    <View style={[styles.fill, styles.ground]}>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 56, paddingHorizontal: margin + 16 },
        ]}
      >
        <View style={[styles.column, styles.columnGap]}>
          {hero}
          {features}
        </View>
      </ScrollView>
      <View style={{ paddingBottom: insets.bottom + 12, paddingHorizontal: margin + 8 }}>
        <View style={[styles.column, styles.actionsTop]}>{actions}</View>
      </View>
    </View>
  );
}

/** One half of the spread: its content centred in it, scrolling only when it can't fit. */
function WelcomeHalf(props: {
  readonly length: number;
  readonly vertical: boolean;
  readonly style: object;
  readonly children: ReactNode;
}) {
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      style={props.vertical ? { width: props.length } : { height: props.length }}
      contentContainerStyle={[styles.half, props.style]}
    >
      <View style={styles.column}>{props.children}</View>
    </ScrollView>
  );
}

function ConnectSignIn() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const focused = useIsFocused();
  const accountPresented = useAtomValue(accountSheetPresentedAtom);
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const wasSignedOut = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Clerk sign-in completes in the account sheet; once it closes, advance to Pair where discovered machines wait.
  useEffect(() => {
    const decision = evaluateWelcomeSignInAdvance({
      isLoaded,
      isSignedIn: isSignedIn === true,
      wasSignedOut: wasSignedOut.current,
      focused,
      accountPresented,
    });
    wasSignedOut.current = decision.nextWasSignedOut;
    if (decision.advanceToPair) navigation.navigate("Pair");
  }, [accountPresented, focused, isLoaded, isSignedIn, navigation]);

  if (isSignedIn) {
    return (
      <MButton variant="plain" title={gt`Account`} onPress={() => navigation.navigate("Account")} />
    );
  }
  return (
    <MButton
      variant="plain"
      title={gt`Sign in to ${{ product: "Matter Connect" }}`}
      disabled={!isLoaded}
      onPress={() => navigation.navigate("Account")}
    />
  );
}

function Feature(props: {
  readonly symbol: SFSymbol;
  readonly title: string;
  readonly body: string;
}) {
  const tint = useMatterTint();
  return (
    <View style={styles.feature}>
      <View style={styles.featureIcon}>
        <MSymbol name={props.symbol} size={30} tintColor={tint} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <MText variant="headline">{props.title}</MText>
        <MText variant="subheadline" color="secondaryLabel">
          {props.body}
        </MText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  ground: { backgroundColor: MatterColors.background },
  content: { paddingBottom: 32 },
  column: { width: "100%", maxWidth: READABLE_COLUMN, alignSelf: "center" },
  columnGap: { gap: 44 },
  half: { flexGrow: 1, justifyContent: "center" },
  pageGap: { gap: 36 },
  hero: { alignItems: "center", gap: 10 },
  icon: { width: 96, height: 96, borderRadius: 22, borderCurve: "continuous", marginBottom: 14 },
  features: { gap: 26 },
  feature: { flexDirection: "row", alignItems: "center", gap: 18 },
  featureIcon: { width: 44, alignItems: "center" },
  actions: { gap: 6 },
  actionsTop: { paddingTop: 12 },
});
