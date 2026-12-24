import type { NavigationState } from "@react-navigation/native";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AppState, Dimensions } from "react-native";

import { isRootPageMissing } from "../../../../native/root-page";
import { RootStackContext } from "../../../../native/v5-workspace-context";
import { matterNavigationRef } from "./matterLinking";
import { createRootPageWatch } from "./rootPageWatch";

/** Gives the root navigator a new native stack when UIKit left the old one without its page. */
export function RootPageNet(props: { readonly children: ReactNode }) {
  const [host, setHost] = useState<{ mount: number; state?: NavigationState }>({ mount: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- watches what UIKit shows after navigation, a fold or turn, and a return to the app
  useEffect(() => {
    const watch = createRootPageWatch(isRootPageMissing, () => {
      const state = matterNavigationRef.getRootState();
      setHost((now) => ({ mount: now.mount + 1, state }));
    });
    const unsubscribe = matterNavigationRef.addListener("state", watch.changed);
    const events = [
      Dimensions.addEventListener("change", watch.changed),
      AppState.addEventListener("change", watch.changed),
    ];
    watch.changed();
    return () => {
      watch.stop();
      unsubscribe();
      for (const event of events) event.remove();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the navigators inside the old stack clear their state from the container as they unmount, so the open tab, chat and pages go back in once the new ones have mounted
  useEffect(() => {
    if (host.state) matterNavigationRef.resetRoot(host.state);
  }, [host]);
  const root = useMemo(() => ({ mount: host.mount }), [host.mount]);
  return <RootStackContext value={root}>{props.children}</RootStackContext>;
}
