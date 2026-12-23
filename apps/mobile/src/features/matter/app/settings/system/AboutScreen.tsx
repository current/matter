import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { MATTER_ISSUES_URL } from "@t3tools/shared/matterLinks";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../../../../components/ui/Dialog";
import { useDeadlinePassed } from "../../../../../lib/clock";
import { tryOpenExternalUrl } from "../../../../../lib/openExternalUrl";
import {
  type AppUpdateCheckState,
  isAppUpdateCheckAvailable,
  runAppUpdateCheck,
} from "../../../../updates/app-updates";
import { useMatterNavigation, type SettingsStackParamList } from "../../navigation/matterRoutes";
import { errorHaptic, successHaptic } from "../../ui/haptics";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export function AboutScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const version = Constants.expoConfig?.version ?? "0.0.0";
  // Match app.config.ts's production fallback to avoid mislabeling builds as development.
  const variant = (Constants.expoConfig?.extra?.appVariant as string | undefined) ?? "production";
  // EAS assigns build numbers remotely; only the installed binary knows its own.
  const build = Application.nativeBuildVersion;
  return (
    <MGroupedScreen>
      <MSection>
        <MRow title={gt`Version`} value={version} />
        <MRow title={gt`Build`} value={build ?? gt`Development`} />
        {variant === "production" ? null : <MRow title={gt`Channel`} value={capitalize(variant)} />}
      </MSection>
      {isAppUpdateCheckAvailable() ? <AppUpdateSection /> : null}
      <MSection footer={gt`Matter collects no usage data.`}>
        <MRow
          title={gt`Privacy`}
          onPress={() => navigation.navigate("LegalDocument", { document: "privacy" })}
        />
      </MSection>
      <MSection>
        <MRow title={gt`Storage`} onPress={() => navigation.navigate("Storage")} />
        <MRow title={gt`Diagnostics`} onPress={() => navigation.navigate("Diagnostics")} />
        <MRow title={gt`Licenses`} onPress={() => navigation.navigate("Licenses")} />
        <MRow title={gt`Legal`} onPress={() => navigation.navigate("Legal")} />
      </MSection>
      <MSection footer={gt`Kept on your computer. Report bugs on GitHub.`}>
        <MRow title={gt`Agent Feedback`} value={gt`Off`} />
        <MRow
          title={gt`Report a Bug`}
          action
          accessory="none"
          onPress={() => void tryOpenExternalUrl(MATTER_ISSUES_URL)}
        />
      </MSection>
    </MGroupedScreen>
  );
}

/** Software Update's row: one action, whose title says where the check is. */
function AppUpdateSection() {
  const gt = useGT();
  const [check, setCheck] = useState<{
    readonly state: AppUpdateCheckState;
    // "Up to date" is a confirmation that fades back to idle.
    readonly settledUntil: number | null;
  }>({ state: "idle", settledUntil: null });
  const [failure, setFailure] = useState<string | null>(null);
  const confirmationExpired = useDeadlinePassed(check.settledUntil);
  const state = check.state === "current" && confirmationExpired ? "idle" : check.state;
  const inFlight = useRef(false);
  const busy = state === "checking" || state === "downloading" || state === "restarting";

  async function runCheck() {
    // `busy` updates next render; the ref blocks same-frame double taps.
    if (inFlight.current) return;
    inFlight.current = true;
    setFailure(null);
    // Failures arrive through onFailure; the settled result only matters for unlocking.
    await settlePromise(() =>
      runAppUpdateCheck({
        applyMode: "immediate",
        onFailure: (message) => {
          errorHaptic();
          setFailure(message);
          Dialog.alert(gt`Update failed`, message);
        },
        onStateChange: (next) => {
          if (next === "current") successHaptic();
          setCheck({ state: next, settledUntil: next === "current" ? Date.now() + 3000 : null });
        },
      }),
    );
    inFlight.current = false;
  }

  const title =
    state === "checking"
      ? gt`Checking for Update…`
      : state === "downloading"
        ? gt`Downloading Update…`
        : state === "restarting"
          ? gt`Restarting…`
          : state === "ready"
            ? gt`Restart to Update`
            : state === "current"
              ? gt`Matter Is Up to Date`
              : gt`Check for Update`;
  return (
    <MSection
      footer={
        failure ??
        (state === "ready"
          ? gt`An update is downloaded. Restarting the app installs it; your chats are kept.`
          : gt`Updates download in the background and install when you leave the app.`)
      }
    >
      <MRow
        title={title}
        action={!busy && state !== "current"}
        accessory={busy ? "spinner" : state === "current" ? "check" : "none"}
        disabled={busy || state === "current"}
        onPress={() => void runCheck()}
      />
    </MSection>
  );
}
