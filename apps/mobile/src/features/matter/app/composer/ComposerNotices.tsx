import { useAtomValue } from "@effect/atom-react";
import { codexFeedbackNotice } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageLimitsReport } from "@t3tools/contracts/providerUsageLimits";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";
import { remainingPercent, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ColorValue,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { usageLimitsShowUsedAtom } from "../../../../state/preferences";
import { voiceInputAtom } from "../../../voice-input/VoiceInputProvider";
import { CrampedChatContext, SHORT_PAGE } from "../chat/crampedChat";
import { useMachineAway } from "../machines/useMachineAway";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useMatterTint } from "../ui/tokens";
import { COMPOSER_HIT, resolveComposerDictationNotice } from "./composerLogic";
import { ComposerFold } from "./ComposerFold";
import { ComposerSurface } from "./ComposerSurface";
import type { ComposerController } from "./useComposerController";

const NOTICE_RADIUS = 20;
const WELL = 28;
const USAGE_MAX_HEIGHT = 280;
// The fold clips while it opens; this much room either side keeps a notice's shadow whole.
const SHADOW_ROOM = 16;

type Tone = "neutral" | "warning" | "danger";

const TONE: Record<Tone, { ink: ColorValue; fill: string }> = {
  neutral: { ink: MatterColors.secondaryLabel, fill: "rgba(120, 120, 128, 0.14)" },
  warning: { ink: MatterColors.orange, fill: "rgba(255, 149, 0, 0.16)" },
  danger: { ink: MatterColors.red, fill: "rgba(255, 59, 48, 0.14)" },
};

interface NoticeAction {
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

/**
 * One notice above the card, in the card's material: a tinted glyph well, the words, an optional
 * row of text actions, and a grey × when it can be dismissed.
 */
function NoticeRow(props: {
  readonly symbol: SFSymbol;
  readonly tone?: Tone;
  readonly message: string;
  readonly detail?: string;
  readonly alert?: boolean;
  readonly actions?: ReadonlyArray<NoticeAction>;
  readonly onDismiss?: () => void;
  readonly dismissLabel?: string;
  /** Its actions beside the words, where a page is too short to give them a row. */
  readonly inline?: boolean;
}) {
  const tint = useMatterTint();
  const tone = TONE[props.tone ?? "neutral"];
  const actions =
    props.actions && props.actions.length > 0 ? (
      <View style={props.inline ? styles.inlineActions : styles.actions}>
        {props.actions.map((action) => (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            accessibilityState={{ disabled: action.disabled === true }}
            disabled={action.disabled}
            onPress={action.onPress}
            style={({ pressed }) => [
              styles.action,
              { opacity: action.disabled ? 0.4 : pressed ? 0.5 : 1 },
            ]}
          >
            <MText variant="subheadline" weight="600" style={{ color: tint }}>
              {action.label}
            </MText>
          </Pressable>
        ))}
      </View>
    ) : null;
  return (
    <ComposerSurface radius={NOTICE_RADIUS} style={styles.notice}>
      <View style={styles.noticeRow}>
        <View style={[styles.well, { backgroundColor: tone.fill }]}>
          <MSymbol name={props.symbol} size={13} weight="semibold" tintColor={tone.ink} />
        </View>
        <View
          accessible
          accessibilityRole={props.alert ? "alert" : undefined}
          accessibilityLiveRegion="polite"
          style={styles.noticeText}
        >
          <MText variant="subheadline">{props.message}</MText>
          {props.detail ? (
            <MText variant="footnote" color="secondaryLabel" selectable>
              {props.detail}
            </MText>
          ) : null}
        </View>
        {props.inline ? actions : null}
        {props.onDismiss ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.dismissLabel}
            onPress={props.onDismiss}
            style={({ pressed }) => [styles.close, { opacity: pressed ? 0.45 : 1 }]}
          >
            <MSymbol name="xmark" size={12} weight="semibold" color="tertiaryLabel" />
          </Pressable>
        ) : null}
      </View>
      {props.inline ? null : actions}
    </ComposerSurface>
  );
}

/** Folds a notice in and out with the composer's height; it keeps the last notice while closing. */
function Folded<T>(props: {
  readonly value: T | null;
  readonly children: (value: T) => ReactNode;
}) {
  const [shown, setShown] = useState(props.value);
  if (props.value !== null && props.value !== shown) setShown(props.value);
  const value = props.value ?? shown;
  return (
    <View style={styles.shadowRoom}>
      <ComposerFold open={props.value !== null} anchor="bottom" fade={false}>
        {value === null ? null : <View style={styles.gap}>{props.children(value)}</View>}
      </ComposerFold>
    </View>
  );
}

function UsageLimitsPanel(props: {
  readonly report: UsageLimitsReport;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  return (
    <ComposerSurface radius={NOTICE_RADIUS} clip>
      <View style={styles.usageHeader}>
        <MText variant="headline" style={styles.flex}>
          {gt`Usage limits`}
        </MText>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Dismiss usage limits`}
          onPress={props.onClose}
          style={({ pressed }) => [styles.close, { opacity: pressed ? 0.45 : 1 }]}
        >
          <MSymbol name="xmark" size={12} weight="semibold" color="tertiaryLabel" />
        </Pressable>
      </View>
      <ScrollView bounces={false} style={{ maxHeight: USAGE_MAX_HEIGHT }}>
        {props.report.accounts.map((account) => (
          <View key={account.id} style={styles.account}>
            <MText variant="footnote" weight="600" color="secondaryLabel" numberOfLines={1}>
              {account.displayName?.trim() || account.label}
              {account.plan ? ` · ${account.plan}` : ""}
            </MText>
            {account.limits.windows.map((window) => {
              const left = remainingPercent(window);
              const displayed = usageLimitDisplayPercent(left, showUsed);
              return (
                <View
                  key={window.id}
                  accessible
                  accessibilityLabel={
                    showUsed
                      ? gt`${{ window: window.label }}: ${{ percent: displayed }}% used`
                      : gt`${{ window: window.label }}: ${{ percent: displayed }}% left`
                  }
                  style={styles.window}
                >
                  <View style={styles.windowLine}>
                    <MText variant="subheadline" style={styles.flex} numberOfLines={1}>
                      {window.label}
                    </MText>
                    <MText variant="subheadline" color="secondaryLabel" tabular>
                      {showUsed
                        ? gt`${{ used: displayed }}% used`
                        : gt`${{ percent: displayed }}% left`}
                    </MText>
                  </View>
                  <View style={styles.track}>
                    <View
                      style={[
                        styles.bar,
                        {
                          width: `${displayed}%`,
                          backgroundColor: left <= 10 ? MatterColors.red : tint,
                        },
                      ]}
                    />
                  </View>
                  {window.resetsAt ? (
                    <MText variant="footnote" color="secondaryLabel">
                      {gt`Resets ${{ time: formatDateTimeShort(window.resetsAt) }}`}
                    </MText>
                  ) : null}
                </View>
              );
            })}
          </View>
        ))}
        {props.report.notices.map((notice) => (
          <MText key={notice} variant="footnote" color="secondaryLabel" style={styles.usageNote}>
            {notice}
          </MText>
        ))}
      </ScrollView>
    </ComposerSurface>
  );
}

/**
 * The machine this composer writes to can't be reached, and what happens to a message sent now.
 * The chat's dock shows it alone while a question stands in for the composer.
 */
export function MachineAwayNotice(props: { readonly environmentId: EnvironmentId | null }) {
  const away = useMachineAway(props.environmentId);
  // The Duo folded has room for the chat, held sideways or over the keyboard, only if this is one line.
  const keyboard = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const short = useWindowDimensions().height - keyboard < SHORT_PAGE;
  // Its words by value: Folded keeps a new value, and the hook hands a new object every render.
  const cramped = use(CrampedChatContext);
  const words =
    away && !cramped && JSON.stringify([away.title, away.detail, away.retry?.label ?? null]);
  return (
    <Folded value={words || null}>
      {(shown) => {
        const [title, detail, retry] = JSON.parse(shown) as [string, string, string | null];
        return (
          <NoticeRow
            symbol="wifi.slash"
            tone="warning"
            message={title}
            inline={short}
            {...(short ? {} : { detail })}
            {...(retry ? { actions: [{ label: retry, onPress: () => away?.retry?.run() }] } : {})}
          />
        );
      }}
    </Folded>
  );
}

/**
 * What the composer needs to tell the user before they send: a queued message being edited, an
 * error, `/clear` armed, a managed mode the server will refuse, a model that can't run, and so on.
 * Each folds in above the card.
 */
export function ComposerNotices(props: {
  readonly controller: ComposerController;
  readonly suggestionsOpen?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { source, thread, voice, attachments } = props.controller;
  const { session } = useAtomValue(voiceInputAtom);
  const dictationNotice = resolveComposerDictationNotice({
    state: voice.controller.state,
    isAvailable: voice.controller.isAvailable,
    suggestionsOpen: props.suggestionsOpen === true,
  });
  const silenceNote = dictationNotice?.kind === "silence" ? dictationNotice.message : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notify the session and VoiceOver when the silence note first becomes visible
  useEffect(() => {
    if (silenceNote === null || !session.showSilenceNote()) return;
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(silenceNote);
  }, [silenceNote, session]);
  const advisory = source.provider?.compatibilityAdvisory;
  const shownAdvisory =
    advisory?.message && (advisory.status === "unsupported" || advisory.status === "broken")
      ? advisory
      : null;
  const usage = thread?.usageLimits.report ?? null;
  return (
    <View pointerEvents="box-none">
      {thread?.notices.feedback.map((submission) => {
        const notice = codexFeedbackNotice(submission, messages);
        if (!notice) return null;
        return (
          <View key={submission.id} style={styles.gap}>
            <NoticeRow
              symbol="paperplane"
              message={notice.title}
              {...(notice.description ? { detail: notice.description } : {})}
              {...(submission.status === "sent"
                ? {
                    actions: [
                      {
                        label: gt`Copy ID`,
                        onPress: () =>
                          copyTextWithHaptic(submission.feedbackId, {
                            target: "Codex feedback thread ID",
                          }),
                      },
                    ],
                  }
                : {})}
              {...(submission.status !== "uploading"
                ? {
                    onDismiss: () => thread.notices.dismissFeedback(submission.id),
                    dismissLabel: gt`Dismiss feedback notice`,
                  }
                : {})}
            />
          </View>
        );
      })}
      <Folded value={usage}>
        {(report) => (
          <UsageLimitsPanel report={report} onClose={() => thread?.usageLimits.show(null)} />
        )}
      </Folded>
      <MachineAwayNotice environmentId={source.environmentId} />
      <Folded value={thread?.notices.managedRuntime ?? null}>
        {(managed) => {
          const target = managed.switchTo;
          return (
            <NoticeRow
              symbol="lock.shield"
              tone="warning"
              message={gt`${{ denial: managed.denial }} Switch this chat's mode to continue.`}
              {...(target
                ? {
                    actions: [
                      {
                        label: gt`Switch to ${{ mode: target.label }}`,
                        onPress: () => managed.apply(target.mode),
                      },
                    ],
                  }
                : {})}
            />
          );
        }}
      </Folded>
      <Folded value={thread?.operateDenied && source.connectionState === "connected" ? true : null}>
        {() => (
          <NoticeRow
            symbol="lock"
            message={gt`This connection cannot control this task. You can still edit your draft.`}
          />
        )}
      </Folded>
      <Folded value={shownAdvisory}>
        {(shown) => (
          <NoticeRow
            symbol="exclamationmark.triangle"
            tone={shown.status === "broken" ? "danger" : "warning"}
            alert={shown.status === "broken"}
            message={shown.message ?? ""}
          />
        )}
      </Folded>
      <Folded value={source.model.unavailable ? true : null}>
        {() => (
          <NoticeRow
            symbol="exclamationmark.triangle"
            tone="warning"
            message={gt`This model can't run right now. Choose another from the + menu.`}
            {...(source.model.openOptions
              ? {
                  actions: [
                    {
                      label: gt`Model Settings`,
                      onPress: () => source.model.openOptions?.(),
                    },
                  ],
                }
              : {})}
          />
        )}
      </Folded>
      <Folded value={thread?.freshSessionArmed ? thread.notices.keepSession : null}>
        {(keepSession) => (
          <NoticeRow
            symbol="arrow.clockwise"
            message={gt`Your next message starts a fresh session. The agent won't see earlier messages in this chat.`}
            onDismiss={keepSession}
            dismissLabel={gt`Keep the current session`}
          />
        )}
      </Folded>
      <Folded value={thread?.notices.error ?? null}>
        {(error) => (
          <NoticeRow
            symbol="exclamationmark.circle"
            tone="danger"
            alert
            message={error.message}
            onDismiss={error.dismiss}
            dismissLabel={gt`Dismiss error`}
          />
        )}
      </Folded>
      <Folded value={dictationNotice}>
        {(notice) =>
          notice.kind === "silence" ? (
            <NoticeRow symbol="mic" tone="neutral" message={notice.message} />
          ) : (
            <NoticeRow
              symbol="mic.slash"
              tone="danger"
              alert
              message={notice.message}
              {...(notice.action === "settings"
                ? {
                    actions: [
                      {
                        label: gt`Open Settings`,
                        onPress: () => {
                          voice.controller.cancel();
                          void Linking.openSettings();
                        },
                      },
                    ],
                  }
                : notice.action === "voice-settings"
                  ? {
                      actions: [
                        {
                          label: gt`Voice settings`,
                          onPress: () => {
                            voice.controller.cancel();
                            voice.openSettings();
                          },
                        },
                      ],
                    }
                  : {})}
              onDismiss={voice.controller.cancel}
              dismissLabel={gt`Dismiss`}
            />
          )
        }
      </Folded>
      <Folded value={attachments.blockReason}>
        {(reason) => (
          <NoticeRow symbol="exclamationmark.triangle" tone="warning" alert message={reason} />
        )}
      </Folded>
      <Folded value={thread?.queuedEdit ?? null}>
        {(edit) => (
          <NoticeRow
            symbol="pencil"
            message={gt`Editing queued message`}
            actions={[
              {
                label: gt`Cancel`,
                accessibilityLabel: gt`Cancel editing queued message`,
                disabled: edit.saving,
                onPress: edit.cancel,
              },
            ]}
          />
        )}
      </Folded>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  shadowRoom: { marginHorizontal: -SHADOW_ROOM },
  gap: { paddingBottom: 8, paddingHorizontal: SHADOW_ROOM },
  notice: { paddingLeft: 12 },
  noticeRow: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: COMPOSER_HIT + 8 },
  well: {
    width: WELL,
    height: WELL,
    borderRadius: WELL / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  noticeText: { flex: 1, minWidth: 0, paddingVertical: 10, gap: 2 },
  close: {
    width: COMPOSER_HIT,
    minHeight: COMPOSER_HIT,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
  },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 16,
    paddingLeft: WELL + 10,
    marginTop: -6,
  },
  inlineActions: { paddingRight: 16 },
  action: { minHeight: COMPOSER_HIT, justifyContent: "center" },
  usageHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 16,
    minHeight: COMPOSER_HIT + 4,
  },
  account: { paddingHorizontal: 16, paddingBottom: 12, gap: 10 },
  window: { gap: 5 },
  windowLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: MatterColors.fill,
    overflow: "hidden",
  },
  bar: { height: 4, borderRadius: 2 },
  usageNote: { paddingHorizontal: 16, paddingBottom: 12 },
});
