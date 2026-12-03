import { useAtomValue } from "@effect/atom-react";
import { NavigationContainer } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";

import { environmentCatalog } from "../../../connection/catalog";
import { useMobileNavigationTheme } from "../../../lib/useMobileNavigationTheme";
import { createV5StackNavigator } from "../../../native/createV5StackNavigator";
import { setAgentNotificationPathname } from "../../agent-awareness/notificationNavigation";
import { settleLaunchSplashHomeRows } from "../../home/home-launch-splash";
import { SettingsAuthRouteScreen } from "../../settings/SettingsAuthRouteScreen";
import { CHAT_GROUND } from "./chat/chatColors";
import { CHAT_ROUTES, ChatScreen } from "./chat/ChatScreen";
import { OnboardingPairScreen, PairMachineScreen } from "./machines/PairMachineScreen";
import {
  MATTER_INTERFACE_AVAILABLE,
  useMatterInterface,
  whenMatterInterfaceKnown,
} from "./matterInterfaceStore";
import {
  flushMatterLinks,
  linkToMatterPath,
  matterLinking,
  matterNavigationRef,
  matterPathnameFromState,
} from "./navigation/matterLinking";
import type { MatterRootParamList } from "./navigation/matterRoutes";
import { MatterShell } from "./navigation/MatterShell";
import { pageOptions, sheetOptions } from "./navigation/matterScreenOptions";
import { WelcomeScreen } from "./onboarding/WelcomeScreen";
import { PullRequestsScreen } from "./pullRequests/PullRequestsScreen";
import { SearchScreen } from "./search/SearchScreen";
import { UsageScreen } from "./usage/UsageScreen";

const Root = createV5StackNavigator<MatterRootParamList>();

function handleReady() {
  settleLaunchSplashHomeRows();
  setAgentNotificationPathname(matterPathnameFromState(matterNavigationRef.getRootState()));
  flushMatterLinks();
}

/**
 * The rebuilt iOS app. Until a machine is saved it is onboarding (Welcome, then pairing); after,
 * the shell (Home with its drawer, and the nav), with chats and pages pushed over it. Shares the classic app's connection and
 * data layer; only the UI is new.
 */
export function MatterApp() {
  const gt = useGT();
  const theme = useMobileNavigationTheme();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  // The launch splash stays up while the saved machines load.
  if (!catalog.isReady) return null;
  const hasMachines = catalog.entries.size > 0;
  return (
    <NavigationContainer
      ref={matterNavigationRef}
      linking={matterLinking}
      theme={theme}
      onReady={handleReady}
      onStateChange={(state) => setAgentNotificationPathname(matterPathnameFromState(state))}
    >
      <Root.Navigator>
        {hasMachines ? (
          <>
            <Root.Screen name="Main" component={MatterShell} options={{ headerShown: false }} />
            <Root.Screen
              name="Chat"
              component={ChatScreen}
              options={{
                ...pageOptions("", false),
                contentStyle: { backgroundColor: CHAT_GROUND },
              }}
            />
            {CHAT_ROUTES.map((route) => (
              <Root.Screen
                key={route.name}
                name={route.name as never}
                component={route.component as never}
                options={route.options}
              />
            ))}
            <Root.Screen
              name="Search"
              component={SearchScreen}
              options={pageOptions(gt("Search"), false)}
            />
            <Root.Screen
              name="PullRequests"
              component={PullRequestsScreen}
              options={pageOptions(gt("Pull Requests"))}
            />
            <Root.Screen name="Usage" component={UsageScreen} options={pageOptions(gt("Usage"))} />
            <Root.Screen
              name="PairMachine"
              component={PairMachineScreen}
              options={sheetOptions(gt("Add Machine"))}
            />
          </>
        ) : (
          <>
            <Root.Screen
              name="Welcome"
              component={WelcomeScreen}
              options={{ headerShown: false }}
            />
            <Root.Screen
              name="Pair"
              component={OnboardingPairScreen}
              options={pageOptions(gt("Connect a Machine"))}
            />
          </>
        )}
        <Root.Screen
          name="Account"
          component={SettingsAuthRouteScreen}
          options={{ headerShown: false, presentation: "modal" }}
        />
      </Root.Navigator>
    </NavigationContainer>
  );
}

/**
 * Shows the new app or the classic one (`children`) by this device's choice. Nothing renders
 * until the choice is read; the launch splash covers that read.
 */
export function MatterInterfaceGate(props: { readonly children: ReactNode }) {
  const { loaded, value } = useMatterInterface();
  if (!MATTER_INTERFACE_AVAILABLE) return props.children;
  if (!loaded) return null;
  return value === "matter" ? <MatterApp /> : props.children;
}

/** In-app links (notification taps, quick actions) go to whichever interface is showing. */
export function matterLinkToAppPath(href: string, classic: () => void) {
  whenMatterInterfaceKnown((matter) => (matter ? linkToMatterPath(href) : classic()));
}
