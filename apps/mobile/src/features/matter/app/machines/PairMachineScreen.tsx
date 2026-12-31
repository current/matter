import { useAuth } from "@clerk/expo";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useLayoutEffect, type ComponentProps, type ReactNode } from "react";
import { View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { isDuoDevice } from "../../../../lib/device-type";
import { useDeviceType } from "../../../../native/native-layout-metrics";
import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { useConnectionController } from "../../../connection/useConnectionController";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import type { MatterRootParamList } from "../navigation/matterRoutes";
import { useDuoSpread } from "../navigation/useShellLayout";
import { FormErrorReveal, useFormErrorReveal } from "../ui/formErrorReveal";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterPairingForm } from "./MatterPairingForm";

/** The Add Machine sheet, opened from Machines, onboarding, or a pairing link. */
export function PairMachineScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const route = useMatterRoute<MatterRootParamList, "PairMachine">();
  const routeFor = route.params?.routeFor as EnvironmentId | undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel is a native bar button, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      // Large only: the medium detent rests the sheet off the pixel grid, where the fields' hairline
      // vanishes, and it hid the Matter Connect section under the fold anyway.
      sheetAllowedDetents: [1],
      unstable_headerLeftItems: () => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
      ...(routeFor ? { title: gt`Add Route` } : {}),
    });
  }, [navigation, gt, routeFor]);
  return (
    <PairingGroupedScreen allowRelayRefresh={routeFor === undefined}>
      <MatterPairingForm
        key={route.params?.pairingUrl ?? ""}
        pairingUrl={route.params?.pairingUrl}
        routeFor={routeFor}
        onPaired={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
    </PairingGroupedScreen>
  );
}

/**
 * Onboarding's pairing page: pairing swaps the whole app over to the tabs, so it never closes. On
 * the iPhone Duo held as a book it lies across both halves, under a large title on the left one,
 * since a centred title would sit on the crease. The Duo keeps the large title in every pose:
 * switching it while the page shows leaves the content scrolled under the bar.
 */
export function OnboardingPairScreen() {
  const navigation = useMatterNavigation();
  const route = useMatterRoute<MatterRootParamList, "Pair">();
  const spread = useDuoSpread();
  const book = spread?.axis === "vertical";
  const duo = isDuoDevice(useDeviceType());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the title is the native bar's, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({ headerLargeTitle: duo });
  }, [navigation, duo]);
  return (
    <PairingGroupedScreen allowRelayRefresh>
      <MatterPairingForm
        key={route.params?.pairingUrl ?? ""}
        pairingUrl={route.params?.pairingUrl}
        onPaired={() => undefined}
        page
        spread={book ? spread : null}
      />
    </PairingGroupedScreen>
  );
}

function PairingGroupedScreen(props: {
  readonly allowRelayRefresh: boolean;
  readonly children: ReactNode;
}) {
  return props.allowRelayRefresh && hasCloudPublicConfig() ? (
    <CloudRefreshPairingGroupedScreen>{props.children}</CloudRefreshPairingGroupedScreen>
  ) : (
    <PairingScroll>{props.children}</PairingScroll>
  );
}

/** Connect sits in the bar, so a refused pairing brings its error above the keyboard. */
function PairingScroll(props: {
  readonly refreshControl?: ComponentProps<typeof MGroupedScreen>["refreshControl"];
  readonly children: ReactNode;
}) {
  const { reveal, scroll, form } = useFormErrorReveal();
  return (
    <MGroupedScreen keyboard scrollRef={scroll} refreshControl={props.refreshControl}>
      <FormErrorReveal value={reveal}>
        <View ref={form} collapsable={false}>
          {props.children}
        </View>
      </FormErrorReveal>
    </MGroupedScreen>
  );
}

function CloudRefreshPairingGroupedScreen(props: { readonly children: ReactNode }) {
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const controller = useConnectionController();
  return (
    <PairingScroll
      refreshControl={
        isSignedIn ? (
          <RefreshControl
            refreshing={controller.relayDiscovery.isRefreshing}
            onRefresh={() => void controller.refreshRelayEnvironments()}
          />
        ) : undefined
      }
    >
      {props.children}
    </PairingScroll>
  );
}
