import { useAuth } from "@clerk/expo";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { Image, ScrollView, StyleSheet, View } from "react-native";
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { MButton } from "../ui/MButton";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useLayoutMargin, useMatterTint } from "../ui/tokens";

const APP_ICON = require("../../../../../../../assets/nightly/nightly-web-apple-touch-180.png");

const ENTER = FadeInDown.duration(420).reduceMotion(ReduceMotion.System);

/** First launch: what Matter does, then one way in. It goes away once a machine is saved. */
export function WelcomeScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const insets = useSafeAreaInsets();
  const margin = useLayoutMargin();
  return (
    <View style={{ flex: 1, backgroundColor: MatterColors.background }}>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 56, paddingHorizontal: margin + 16 },
        ]}
      >
        <Animated.View entering={ENTER} style={styles.hero}>
          <Image
            source={APP_ICON}
            accessibilityIgnoresInvertColors
            style={styles.icon}
            accessibilityElementsHidden
          />
          <MText variant="largeTitle" align="center" accessibilityRole="header">
            {gt("Welcome to Matter")}
          </MText>
          <MText color="secondaryLabel" align="center">
            {gt("Run and steer your coding agents from your phone.")}
          </MText>
        </Animated.View>
        <Animated.View entering={ENTER.delay(120)} style={styles.features}>
          <Feature
            symbol="desktopcomputer"
            title={gt("Your machines, anywhere")}
            body={gt("Pair with Matter on your Mac over your network, tailnet or Matter Connect.")}
          />
          <Feature
            symbol="bubble.left.and.text.bubble.right"
            title={gt("Every chat in sync")}
            body={gt("Pick up any thread, answer questions and approve work as it happens.")}
          />
          <Feature
            symbol="lock.shield"
            title={gt("Your code stays home")}
            body={gt("Agents run on your machines, with their own keys. This phone only steers.")}
          />
        </Animated.View>
      </ScrollView>
      <View
        style={[
          styles.actions,
          { paddingBottom: insets.bottom + 12, paddingHorizontal: margin + 8 },
        ]}
      >
        <MButton title={gt("Connect a Machine")} onPress={() => navigation.navigate("Pair")} />
        {hasCloudPublicConfig() ? <ConnectSignIn /> : null}
      </View>
    </View>
  );
}

function ConnectSignIn() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  if (isSignedIn) return null;
  return (
    <MButton
      variant="plain"
      title={gt("Sign in to {product}", { product: "T3 Connect" })}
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
  content: { gap: 44, paddingBottom: 32 },
  hero: { alignItems: "center", gap: 10 },
  icon: { width: 96, height: 96, borderRadius: 22, borderCurve: "continuous", marginBottom: 14 },
  features: { gap: 26 },
  feature: { flexDirection: "row", alignItems: "center", gap: 18 },
  featureIcon: { width: 44, alignItems: "center" },
  actions: { gap: 6, paddingTop: 12 },
});
