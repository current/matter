import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  loadMatterThreadRecap,
  matterRecapMarkdown,
  matterRecapProblemIsFinal,
  type MatterRecapProblem,
  type MatterRecapView,
} from "@t3tools/client-runtime/matter/thread-recap";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterThreadRecap } from "@t3tools/contracts/matterThreadRecap";
import * as Option from "effect/Option";
import { useGT } from "gt-react-native";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppBar } from "../../../components/ui/AppBar";
import type { AppBarAction } from "../../../components/ui/AppBar.types";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { useDeadlinePassed, useNowMinuteMs } from "../../../lib/clock";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { relativeTime } from "../relativeTime";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { useQuietThreadShell } from "../../../state/entities";
import { usePreparedConnection } from "../../../state/session";
import { createMatterRecapApi } from "./matterRecapApi";
import { matterRecapErrorProblem } from "./matterRecapResponse";

const COPY_FEEDBACK_DURATION_MS = 1200;

type RecapTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

/**
 * The thread recap on the phone: Goal / Done so far / Where it stands / Next as grouped lists.
 * Opening it is the only trigger, as on desktop: the cached recap shows when it is current, else
 * the thread's own server makes one.
 */
export function MatterThreadRecapSheet({ route }: StaticScreenProps<RecapTarget>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { environmentId, threadId } = route.params;
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, threadId),
    [environmentId, threadId],
  );
  const thread = useQuietThreadShell(threadRef);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const [loaded, setView] = useState<MatterRecapView>({ phase: "loading", stale: null });
  const [attempt, setAttempt] = useState(0);
  const [copiedAtMs, setCopiedAtMs] = useState<number | null>(null);
  const copyFeedbackEnded = useDeadlinePassed(
    copiedAtMs === null ? null : copiedAtMs + COPY_FEEDBACK_DURATION_MS,
  );
  const copied = copiedAtMs !== null && !copyFeedbackEnded;
  const view: MatterRecapView =
    prepared === null ? { phase: "error", problem: "offline", stale: null } : loaded;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the recap from the thread's server while the sheet is open
  useEffect(() => {
    if (prepared === null) return;
    const controller = new AbortController();
    const api = createMatterRecapApi(prepared);
    void loadMatterThreadRecap({
      read: () => api.read(threadId, controller.signal),
      make: () => api.make(threadId, controller.signal),
      toProblem: matterRecapErrorProblem,
      signal: controller.signal,
      onView: setView,
    });
    return () => controller.abort();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Try again bumps attempt to read the recap again
  }, [prepared, threadId, attempt]);

  const labels = {
    goal: gt`Goal`,
    done: gt`Done so far`,
    state: gt`Where it stands`,
    next: gt`Next`,
  };
  const close = () => navigation.goBack();
  const retry = () => {
    setView({ phase: "loading", stale: view.phase === "ready" ? view.recap : view.stale });
    setAttempt((count) => count + 1);
  };
  const copy = async (recap: MatterThreadRecap) => {
    const markdown = matterRecapMarkdown(thread?.title ?? null, recap, labels);
    if (!(await tryCopyTextWithHaptic(markdown, { target: "thread recap" }))) {
      Dialog.alert(gt`Could not copy`, gt`Try again.`);
      return;
    }
    setCopiedAtMs(Date.now());
  };
  const actions: AppBarAction[] =
    view.phase === "ready"
      ? [
          {
            accessibilityLabel: copied ? gt`Copied` : gt`Copy as Markdown`,
            icon: copied ? "checkmark" : "doc.on.doc",
            onPress: () => void copy(view.recap),
          },
        ]
      : [];

  // Named as the row that opens it.
  const title = Platform.OS === "ios" ? gt`Recap Chat` : gt`Recap`;
  const content = (
    <ScrollView
      className="flex-1"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerClassName="grow gap-6 px-4 pt-2"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
    >
      <RecapBody view={view} labels={labels} onRetry={retry} />
    </ScrollView>
  );

  if (Platform.OS === "ios") {
    return (
      <View collapsable={false} className="flex-1 bg-sheet">
        {/* No subtitle: a long thread title pushes UIKit's title off centre at large text sizes. */}
        <SheetHeader presentation="native" title={title} onClose={close} actions={actions} />
        {content}
      </View>
    );
  }
  return (
    <View collapsable={false} className="flex-1 bg-header">
      <NativeStackScreenOptions options={{ sheetCornerRadius: 28 }} />
      <AppBar sheet title={title} actions={actions} hideBottomBorder onBack={close} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}

function RecapBody(props: {
  readonly view: MatterRecapView;
  readonly labels: {
    readonly goal: string;
    readonly done: string;
    readonly state: string;
    readonly next: string;
  };
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const { view } = props;
  if (view.phase === "error" && matterRecapProblemIsFinal(view.problem)) {
    return (
      <View className="flex-1 justify-center">
        <EmptyState variant="plain" {...finalProblemCopy(view.problem, gt)} />
      </View>
    );
  }
  const shown = view.phase === "ready" ? view.recap : view.stale;
  if (shown === null) {
    return view.phase === "error" ? (
      <RecapProblem problem={view.problem} onRetry={props.onRetry} centred />
    ) : (
      <View
        className="flex-1 items-center justify-center gap-3 px-8 py-10"
        accessible
        accessibilityLabel={gt`Reading the thread…`}
        accessibilityState={{ busy: true }}
      >
        <AppActivityIndicator />
        <Text textRole="footnote" className="text-center text-foreground-muted">
          {gt`Reading the thread…`}
        </Text>
      </View>
    );
  }
  return (
    <>
      {view.phase === "error" ? (
        <RecapProblem problem={view.problem} onRetry={props.onRetry} />
      ) : null}
      <View
        className={view.phase === "ready" ? "gap-6" : "gap-6 opacity-60"}
        accessibilityState={{ busy: view.phase === "loading" }}
      >
        <ListSection title={props.labels.goal}>
          <RecapRow>{shown.goal}</RecapRow>
        </ListSection>
        {shown.done.length > 0 ? (
          <ListSection title={props.labels.done}>
            {withOccurrenceKeys(shown.done).map(({ key, value: point }, index) => (
              <Fragment key={key}>
                {index > 0 ? <RecapSeparator /> : null}
                <RecapRow>{point}</RecapRow>
              </Fragment>
            ))}
          </ListSection>
        ) : null}
        <ListSection title={props.labels.state}>
          <RecapRow>{shown.state}</RecapRow>
        </ListSection>
        {shown.next !== null ? (
          <ListSection title={props.labels.next}>
            <RecapRow>{shown.next}</RecapRow>
          </ListSection>
        ) : null}
      </View>
      <RecapStatus view={view} />
    </>
  );
}

function RecapRow(props: { readonly children: ReactNode }) {
  return (
    <View className="px-4 py-3">
      <Text selectable textRole="body" className="leading-normal text-foreground">
        {props.children}
      </Text>
    </View>
  );
}

/** Inset to the text, as UITableView's separators are. */
function RecapSeparator() {
  return <View className="ml-4 bg-separator" style={{ height: StyleSheet.hairlineWidth }} />;
}

function RecapStatus(props: { readonly view: MatterRecapView }) {
  const gt = useGT();
  const nowMs = useNowMinuteMs(props.view.phase === "ready");
  const { view } = props;
  const status =
    view.phase === "loading"
      ? gt`Updating with the newest messages…`
      : view.phase === "ready"
        ? nowMs - Date.parse(view.recap.generatedAt) < 60_000
          ? gt`Updated just now`
          : gt`Updated ${{ age: relativeTime(view.recap.generatedAt, nowMs) }} ago`
        : null;
  if (status === null) return null;
  return (
    <View className="flex-row items-center gap-2 px-4" accessibilityLiveRegion="polite">
      {view.phase === "loading" ? <AppActivityIndicator size="small" /> : null}
      <Text textRole="footnote" className="shrink text-foreground-muted">
        {status}
      </Text>
    </View>
  );
}

function RecapProblem(props: {
  readonly problem: MatterRecapProblem;
  readonly onRetry: () => void;
  readonly centred?: boolean;
}) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const title = gt`Couldn't make a recap`;
  const detail =
    props.problem === "no_account"
      ? gt`No account can make a recap right now. Recaps use a signed-in Claude or Codex account that isn't excluded.`
      : props.problem === "offline"
        ? gt`Couldn't reach the server this thread runs on.`
        : null;
  const retry = <Button tone="primary" label={gt`Try again`} onPress={props.onRetry} />;
  if (!props.centred) {
    return (
      <View className="gap-3">
        <Notice tone="danger" icon="exclamationmark.circle" message={detail ?? title} />
        {retry}
      </View>
    );
  }
  // Where the spinner was, as a ContentUnavailableView: the kit's danger glyph well over the words.
  const well = Math.round(48 * Math.min(Math.max(fontScale, 1), 1.6));
  return (
    <View
      className="flex-1 items-center justify-center px-8 py-10"
      accessibilityLiveRegion="polite"
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="mb-4 items-center justify-center bg-danger-foreground/15"
        style={{ width: well, height: well, borderRadius: well / 2 }}
      >
        <SymbolView
          name="exclamationmark.circle"
          size={Math.round(well * 0.55)}
          tintColorClassName="accent-danger-foreground"
          type="monochrome"
        />
      </View>
      <Text
        accessibilityRole="header"
        textRole="headline"
        className="text-center font-t3-bold text-foreground"
      >
        {title}
      </Text>
      {detail === null ? null : (
        <Text textRole="body" className="mt-2 text-center leading-normal text-foreground-muted">
          {detail}
        </Text>
      )}
      <View className="mt-5">{retry}</View>
    </View>
  );
}

function finalProblemCopy(
  problem: MatterRecapProblem,
  gt: ReturnType<typeof useGT>,
): { readonly title: string; readonly detail: string } {
  switch (problem) {
    case "nothing_to_recap":
      return {
        title: gt`Nothing to recap yet`,
        detail: gt`A recap needs at least one reply from the agent.`,
      };
    case "not_found":
      return { title: gt`Thread not found`, detail: gt`This thread no longer exists.` };
    default:
      return {
        title: gt`Recaps aren't available`,
        detail: gt`The server this thread runs on can't make recaps.`,
      };
  }
}

/** A point's text plus how often it came before, so repeated points still get distinct keys. */
function withOccurrenceKeys(values: ReadonlyArray<string>) {
  const seen = new Map<string, number>();
  return values.map((value) => {
    const count = seen.get(value) ?? 0;
    seen.set(value, count + 1);
    return { key: `${count}:${value}`, value };
  });
}
