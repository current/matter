import { Platform } from "react-native";

import {
  getMatterNavigation,
  isHomeNavigation,
  useMatterNavigationMode,
} from "./matterNavigationStore";

/** The iPad keeps its sidebar, so it never takes the Home navigation. */
export const HOME_NAVIGATION_SUPPORTED = !(Platform.OS === "ios" && Platform.isPad);

/** The Home navigation on this device now (`isHomeNavigation`). */
export function useHomeNavigation(): boolean {
  return isHomeNavigation(useMatterNavigationMode(), !HOME_NAVIGATION_SUPPORTED);
}

/** The Home navigation outside React: every chat pushes over the home page. */
export function readHomeNavigation(): boolean {
  return isHomeNavigation(getMatterNavigation(), !HOME_NAVIGATION_SUPPORTED);
}
