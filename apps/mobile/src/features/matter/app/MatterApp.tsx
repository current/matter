import { useAtomValue } from "@effect/atom-react";
import {
  NavigationContainer,
  type NavigationAction,
  type NavigationState,
} from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useLayoutEffect, type ReactNode } from "react";

import { environmentCatalog } from "../../../connection/catalog";
import { holdLaunchSplashForWelcome } from "../../../lib/launch-splash";
import { useMobileNavigationTheme } from "../../../lib/useMobileNavigationTheme";
import { createV5StackNavigator } from "../../../native/createV5StackNavigator";
import { notePostureCoverPage } from "../../../native/posture-cover";
import { openWaitingLink } from "../../../native/presentedRoutes";
import type { AppScreenOptions } from "../../../native/glass-header-options";
import { setAgentNotificationPathname } from "../../agent-awareness/notificationNavigation";
import { settleLaunchSplashHomeRows } from "../../home/home-launch-splash";
import { AccountRouteScreen } from "../../layout/account-presentation";
import { useChatGround } from "./chat/chatColors";
import { asideSheets } from "./aside/routes";
import { botSheets } from "./bots/routes";
import { canvasPages } from "./canvas/routes";
import { CHAT_ROUTES, ChatScreen } from "./chat/ChatScreen";
import { isComposerFocusHandedOff } from "./composer/composerFocusHandoff";
import { KeyboardHolder } from "./composer/KeyboardHolder";
import { releaseKeyboardUnlessShowing } from "./composer/keyboardHold";
import { OnboardingPairScreen, PairMachineScreen } from "./machines/PairMachineScreen";
import {
  MATTER_INTERFACE_AVAILABLE,
  useMatterInterface,
  matterInterfaceShowing,
} from "./matterInterfaceStore";
import {
  flushMatterLinks,
  linkToMatterPath,
  matterLinking,
  matterNavigationRef,
  matterPageFromState,
  matterPathnameFromState,
} from "./navigation/matterLinking";
import { chatKey, pushedChatShowing } from "./navigation/chatPlacement";
import { isLaunchOpening, noteLaunchRoute } from "./navigation/launchedChat";
import { classicThreadRedirect } from "./navigation/classicThreadRoute";
import type { MatterRootParamList } from "./navigation/matterRoutes";
import { MatterShell } from "./navigation/MatterShell";
import { RootPageNet } from "./navigation/RootPageNet";
import { WindowSafeArea } from "./navigation/WindowSafeArea";
import { isSplitShellNow } from "./navigation/regularShell";
import { pageOptions, sheetOptions, useLargeTitle } from "./navigation/matterScreenOptions";
import { WelcomeScreen } from "./onboarding/WelcomeScreen";
import { orchestrateSheets } from "./orchestrate/routes";
import { phoneSheets } from "./phone/routes";
import { pullRequestPages } from "./pullRequests/routes";
import { SearchScreen } from "./search/SearchScreen";
import { GlassSizeSettle } from "./ui/GlassSurface";
import { UsageScreen } from "./usage/UsageScreen";

const Root = createV5StackNavigator<MatterRootParamList>();

function handleReady() {
  settleLaunchSplashHomeRows();
  noteLaunchRoute(matterNavigationRef.getCurrentRoute()?.name);
  handleStateChange(matterNavigationRef.getRootState());
  flushMatterLinks();
}

function handleStateChange(state: NavigationState | undefined) {
  setAgentNotificationPathname(matterPathnameFromState(state));
  notePostureCoverPage(matterPageFromState(state));
  openWaitingLink();
  releaseKeyboardUnlessShowing(chatKey(pushedChatShowing(state?.routes ?? [])));
}

function handleUnhandledAction(action: NavigationAction) {
  const root = matterNavigationRef.getRootState();
  const redirect = root ? classicThreadRedirect(action, root, isSplitShellNow()) : null;
  if (redirect !== null) matterNavigationRef.dispatch(redirect);
  else if (__DEV__) console.error(`The action '${action.type}' was not handled by any navigator.`);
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
  const large = useLargeTitle();
  const ground = useChatGround().hex;
  const welcomes = catalog.isReady && catalog.entries.size === 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the native launch splash up until Welcome has drawn; nothing once it is gone
  useLayoutEffect(() => {
    if (welcomes) holdLaunchSplashForWelcome();
  }, [welcomes]);
  // The launch splash stays up while the saved machines load.
  if (!catalog.isReady) return null;
  const hasMachines = catalog.entries.size > 0;
  return (
    <NavigationContainer
      ref={matterNavigationRef}
      linking={matterLinking}
      theme={theme}
      onReady={handleReady}
      onStateChange={handleStateChange}
      onUnhandledAction={handleUnhandledAction}
    >
      <RootPageNet>
        <Root.Navigator>
          {hasMachines ? (
            <>
              <Root.Screen
                name="Main"
                component={MatterShell}
                // Its column also paints the iPhone Duo's rail beside the page. The shell keeps its
                // sides clear itself (`ShellSafeArea`).
                options={
                  {
                    headerShown: false,
                    contentStyle: { backgroundColor: ground },
                    nativeContentInsetHorizontally: false,
                  } as AppScreenOptions
                }
              />
              <Root.Screen
                name="Chat"
                component={ChatScreen}
                options={({ route }) => ({
                  ...pageOptions("", false),
                  contentStyle: { backgroundColor: ground },
                  // UIKit's push carries the keyboard off with the page that had it, so a chat just
                  // sent takes New Chat's place at once, its composer where that one was.
                  animation:
                    isLaunchOpening() ||
                    isComposerFocusHandedOff(
                      `${route.params.environmentId}:${route.params.threadId}`,
                    )
                      ? "none"
                      : "default",
                })}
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
                options={pageOptions(gt`Search`, false)}
              />
              {pullRequestPages(Root, gt, large)}
              <Root.Screen
                name="Usage"
                component={UsageScreen}
                options={{ ...pageOptions(gt`Usage`), headerLargeTitle: large }}
              />
              <Root.Screen
                name="PairMachine"
                component={PairMachineScreen}
                options={sheetOptions(gt`Add Machine`)}
              />
              {botSheets(Root, gt)}
              {asideSheets(Root, gt)}
              {phoneSheets(Root, gt)}
              {orchestrateSheets(Root, gt)}
              {canvasPages(Root, gt, large)}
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
                options={pageOptions(gt`Connect a Machine`)}
              />
            </>
          )}
          <Root.Screen
            name="Account"
            component={AccountRouteScreen}
            options={{ headerShown: false, presentation: "modal" }}
          />
        </Root.Navigator>
      </RootPageNet>
      {hasMachines ? <KeyboardHolder /> : null}
    </NavigationContainer>
  );
}

/** Shows the new app or the classic one (`children`) by this device's choice. */
export function MatterInterfaceGate(props: { readonly children: ReactNode }) {
  const shown = useMatterInterface();
  if (!MATTER_INTERFACE_AVAILABLE) return props.children;
  return shown === "matter" ? (
    <WindowSafeArea>
      <GlassSizeSettle>
        <MatterApp />
      </GlassSizeSettle>
    </WindowSafeArea>
  ) : (
    props.children
  );
}

/** In-app links (notification taps, quick actions) go to whichever interface is showing. */
export function matterLinkToAppPath(href: string, classic: () => void) {
  if (matterInterfaceShowing()) linkToMatterPath(href);
  else classic();
}
