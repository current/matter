import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Application from "expo-application";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { tryCopyTextWithHaptic } from "../../../../../lib/copyTextWithHaptic";
import {
  formatStartupCrashReport,
  parseStartupCrashRecords,
  type StartupCrashRecord,
} from "../../../../diagnostics/crash-log-model";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MText } from "../../ui/MText";

// expo-updates retains only seven days of logs.
const LOG_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

type CrashLogState =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "ready"; readonly records: ReadonlyArray<StartupCrashRecord> };

class CrashLogReadError extends Schema.TaggedError<CrashLogReadError>()("CrashLogReadError", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "Could not read the expo-updates log.";
  }
}

// Not kept alive: each visit to the page re-reads the log.
const crashLogAtom = Atom.make(
  Effect.tryPromise({
    try: () => Updates.readLogEntriesAsync(LOG_WINDOW_MS),
    catch: (cause) => new CrashLogReadError({ cause }),
  }).pipe(
    Effect.map((entries): CrashLogState => ({
      status: "ready",
      records: parseStartupCrashRecords(entries),
    })),
    Effect.catch((error) =>
      Effect.logWarning("[diagnostics] could not read the expo-updates log", error).pipe(
        Effect.as<CrashLogState>({ status: "unavailable" }),
      ),
    ),
  ),
).pipe(Atom.withLabel("matter:diagnostics-crash-log"));

const UNAVAILABLE_CRASH_LOG_ATOM = Atom.make(
  AsyncResult.success<CrashLogState>({ status: "unavailable" }),
);

function useCrashLogState(): CrashLogState {
  const result = useAtomValue(Updates.isEnabled ? crashLogAtom : UNAVAILABLE_CRASH_LOG_ATOM);
  return AsyncResult.isSuccess(result) ? result.value : { status: "loading" };
}

function appIdentity() {
  return {
    version: Constants.expoConfig?.version ?? "0.0.0",
    // EAS assigns build numbers remotely, so only the installed binary knows its own.
    build: Application.nativeBuildVersion ?? "dev",
  };
}

export function DiagnosticsScreen() {
  const gt = useGT();
  const state = useCrashLogState();
  const [copied, setCopied] = useState(false);
  const records = state.status === "ready" ? state.records : [];
  const copyReport = async () => {
    const ok = await tryCopyTextWithHaptic(formatStartupCrashReport(records, appIdentity()), {
      target: "crash report",
    });
    if (ok) setCopied(true);
  };

  return (
    <MGroupedScreen>
      <MSection
        header={gt("Sharing")}
        footer={gt(
          "Matter sends no crash reports and no connection traces. To share a startup crash, copy its report below.",
        )}
      >
        <MSwitchRow
          title={gt("Send Crash Reports")}
          value={false}
          disabled
          onValueChange={() => {}}
        />
        <MSwitchRow
          title={gt("Send Connection Traces")}
          value={false}
          disabled
          onValueChange={() => {}}
        />
      </MSection>
      {state.status === "loading" ? (
        <MSection header={gt("Startup Crashes")}>
          <MRow title={gt("Reading crash log…")} accessory="spinner" />
        </MSection>
      ) : state.status === "unavailable" ? (
        <View style={styles.empty}>
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt("Crash Log Unavailable")}
            description={gt("Startup crash records are only kept in store and TestFlight builds.")}
          />
        </View>
      ) : records.length === 0 ? (
        <View style={styles.empty}>
          <MEmptyState
            symbol="checkmark.circle"
            title={gt("No Startup Crashes")}
            description={gt("Nothing has taken the app down during launch in the last 7 days.")}
          />
        </View>
      ) : (
        <MSection header={gt("Startup Crashes")}>
          {records.map((record) => (
            <CrashRow key={record.timestamp} record={record} />
          ))}
        </MSection>
      )}
      <MSection
        footer={gt(
          "Paste the report into a GitHub issue. It contains the app version, the JavaScript error message, and the component stack. Error messages can quote values from the app, so read it over before sharing.",
        )}
      >
        <MRow
          title={copied ? gt("Copied") : gt("Copy Crash Report")}
          action={!copied}
          accessory={copied ? "check" : "none"}
          disabled={state.status !== "ready"}
          onPress={() => void copyReport()}
        />
      </MSection>
    </MGroupedScreen>
  );
}

function CrashRow(props: { readonly record: StartupCrashRecord }) {
  const { record } = props;
  return (
    <View style={styles.crash}>
      <MText variant="footnote" color="secondaryLabel">
        {new Date(record.timestamp).toLocaleString()}
      </MText>
      <MText selectable color="red">
        {record.description}
      </MText>
      {record.frames.length > 0 ? (
        <MText selectable variant="caption1" color="secondaryLabel" style={styles.mono}>
          {record.frames.slice(0, 4).join("\n")}
        </MText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { marginBottom: 35 },
  crash: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  mono: { fontFamily: "ui-monospace" },
});
