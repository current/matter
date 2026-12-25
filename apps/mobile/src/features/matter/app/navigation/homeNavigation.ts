import { Dimensions, Platform } from "react-native";

import {
  currentNativeLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../../../native/native-layout-metrics";
import {
  getMatterNavigation,
  isHomeNavigation,
  useMatterNavigationMode,
} from "./matterNavigationStore";
import { isDuoCoverScreen } from "./shellLayout";
import { useShellWindow } from "./useShellWindow";

const IS_PAD = Platform.OS === "ios" && Platform.isPad;

/** The iPad keeps its sidebar, so it never takes the Home navigation. */
export const HOME_NAVIGATION_SUPPORTED = !IS_PAD;

/** The Home navigation on this device now (`isHomeNavigation`). */
export function useHomeNavigation(): boolean {
  const mode = useMatterNavigationMode();
  const window = useShellWindow();
  const metrics = useNativeLayoutMetrics();
  const duoCover = Platform.OS === "ios" && isDuoCoverScreen({ window, isPad: IS_PAD, metrics });
  return isHomeNavigation(mode, IS_PAD, duoCover);
}

/** The Home navigation outside React: every chat pushes over the home page. */
export function readHomeNavigation(): boolean {
  const duoCover =
    Platform.OS === "ios" &&
    isDuoCoverScreen({
      window: Dimensions.get("window"),
      isPad: IS_PAD,
      metrics: currentNativeLayoutMetrics(),
    });
  return isHomeNavigation(getMatterNavigation(), IS_PAD, duoCover);
}
