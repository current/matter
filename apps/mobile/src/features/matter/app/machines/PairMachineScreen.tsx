import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect } from "react";

import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import type { MatterRootParamList } from "../navigation/matterRoutes";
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
      unstable_headerLeftItems: () => [
        { type: "button", label: gt("Cancel"), onPress: () => navigation.goBack() },
      ],
      ...(routeFor ? { title: gt("Add Route") } : {}),
    });
  }, [navigation, gt, routeFor]);
  return (
    <MGroupedScreen keyboard>
      <MatterPairingForm
        key={route.params?.pairingUrl ?? ""}
        pairingUrl={route.params?.pairingUrl}
        routeFor={routeFor}
        onPaired={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
    </MGroupedScreen>
  );
}

/** Onboarding's pairing page: pairing swaps the whole app over to the tabs, so it never closes. */
export function OnboardingPairScreen() {
  const route = useMatterRoute<MatterRootParamList, "Pair">();
  return (
    <MGroupedScreen keyboard>
      <MatterPairingForm
        key={route.params?.pairingUrl ?? ""}
        pairingUrl={route.params?.pairingUrl}
        onPaired={() => undefined}
      />
    </MGroupedScreen>
  );
}
