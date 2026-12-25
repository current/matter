import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useEffect } from "react";

import {
  holdLaunchSplashForWelcome,
  releaseLaunchSplashForWelcome,
} from "../../../../lib/launch-splash";
import type { MatterRootParamList } from "./matterRoutes";

/** Until the page this launch opens shows. */
let launching = true;

/** Whether a chat over Home is where this launch opens: it comes without a push. */
export const isLaunchOpening = () => launching;

/** The launch opens `route`: a chat over Home comes behind the splash, which it then releases. */
export function noteLaunchRoute(route: string | undefined) {
  launching = route === "Chat";
  if (launching) holdLaunchSplashForWelcome();
  // A link can open another page over Welcome, or in its place, which then has nothing to wait for.
  else if (route !== "Welcome") releaseLaunchSplashForWelcome();
}

/** In the pushed chat's own page: the stack reports its route as shown before it has mounted. */
export function useEndsLaunch() {
  const navigation = useNavigation<NativeStackNavigationProp<MatterRootParamList, "Chat">>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native push reports when the launch's chat has shown, which ends the splash over it
  useEffect(() => {
    if (!launching) return;
    return navigation.addListener("transitionEnd", () => {
      launching = false;
      releaseLaunchSplashForWelcome();
    });
  }, [navigation]);
}
