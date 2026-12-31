import { DEFAULT_SEND_TO_TOP } from "@t3tools/client-runtime/matter/chat-scroll";
import type { DesktopDockIcon } from "@t3tools/contracts/ipc";
import { DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS } from "@t3tools/contracts/matterGlobalVoice";
import * as Equal from "effect/Equal";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import {
  DEFAULT_VOICE_ASSISTANT_SETTINGS,
  type VoiceAssistantSettings,
} from "../../../../../matter/voice-assistant/types";
import {
  configureGlobalVoice,
  ISLAND_DEFAULTS,
  updateIslandSettings,
  updateVoiceAssistantSettings,
  useGlobalSettings,
  useIslandSettings,
} from "../../island/islandSettingsStore";
import { DEFAULT_MATTER_ACCOUNT_MARK, useMatterAccountMarkSetting } from "../../matterAccountMark";
import { DEFAULT_MATTER_AI_STATUS_STYLE, useMatterAiStatusStyle } from "../../matterAiStatus";
import { DEFAULT_MATTER_CHAT_MINIMAP, useMatterChatMinimapSetting } from "../../matterChatMinimap";
import {
  DEFAULT_MATTER_COMPOSER_APPEARANCE,
  useMatterComposerAppearance,
} from "../../matterComposerAppearance";
import {
  DEFAULT_MATTER_DICTATION_GLOW,
  useMatterDictationGlowSetting,
} from "../../matterDictationGlow";
import { DEFAULT_MATTER_GOOEY_VOICE, useMatterGooeyVoiceSetting } from "../../matterGooeyVoice";
import {
  DEFAULT_MATTER_NOTIFICATION_SOUNDS,
  useMatterNotificationSounds,
} from "../../matterNotificationSounds";
import {
  DEFAULT_MATTER_PLAN_AUTO_APPROVE,
  useMatterPlanAutoApproveSetting,
} from "../../matterPlanAutoApprove";
import { DEFAULT_MATTER_STATUS_ROWS, useMatterStatusRowsSetting } from "../../matterStatusRows";
import {
  DEFAULT_MATTER_STREAM_ANIMATION,
  useMatterStreamAnimationSetting,
} from "../../matterStreamAnimation";
import { applyMatterUiFont, DEFAULT_MATTER_UI_FONT, useMatterUiFont } from "../../matterUiFont";
import { useMatterTurnSummarySetting } from "../../matterTurnSummary";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { useScrollToNewMessagesSetting } from "../../scrollToNewMessages";
import { useSavedBotHost } from "../bots/matter/useDefaultBotHost";
import {
  DEFAULT_MATTER_THREAD_RIBBON,
  useMatterThreadRibbonSetting,
} from "../chat/matterThreadRibbon.logic";
import {
  DEFAULT_MATTER_STATUS_BAR,
  useMatterStatusBarSetting,
} from "../matter/statusbar/matterStatusBarStore";
import {
  DEFAULT_MATTER_TIMELINE_SUBAGENTS,
  useMatterHiddenUsageMeters,
  useMatterProjectOrder,
  useMatterProjectSort,
  useMatterSubagentStepAlign,
  useMatterTimelineGrouping,
  useMatterTimelineSort,
  useMatterTimelineSubagents,
} from "../sidebar/matter/matterSidebarStore";
import { showMatterAppIcon } from "../../lib/matterAppIcon";
import { DEFAULT_MATTER_APP_ICON } from "./MatterAppIconSetting";

/** The spoken voice is left out: it is saved on the machine and shared with the phone. */
const DEVICE_VOICE_KEYS = [
  "defaultMode",
  "speakReplies",
  "bargeInEnabled",
  "silenceTimeoutMs",
  "proactiveBriefings",
  "announceApprovals",
  "announceQuestions",
  "announceCompletions",
  "announceFailures",
  "soundCuesEnabled",
  "thinkingCueEnabled",
] as const satisfies readonly (keyof VoiceAssistantSettings)[];

const DEVICE_VOICE_DEFAULTS = Object.fromEntries(
  DEVICE_VOICE_KEYS.map((key) => [key, DEFAULT_VOICE_ASSISTANT_SETTINGS[key]]),
) as Pick<VoiceAssistantSettings, (typeof DEVICE_VOICE_KEYS)[number]>;

function useDockIcon() {
  const dockIcon = window.desktopBridge?.dockIcon;
  const [icon, setIcon] = useState<DesktopDockIcon>(DEFAULT_MATTER_APP_ICON);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the Dock icon macOS keeps for this app
  useEffect(() => {
    let active = true;
    void dockIcon?.().then(
      (saved) => {
        if (active) setIcon(saved);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [dockIcon]);
  const reset = () =>
    void dockIcon?.(DEFAULT_MATTER_APP_ICON).then(
      (chosen) => {
        setIcon(chosen);
        showMatterAppIcon(chosen);
      },
      () => undefined,
    );
  return [icon, reset] as const;
}

/** Restore device defaults for Matter's own preferences, which live outside ClientSettings. */
export function useMatterSettingsRestore() {
  const gt = useGT();
  const [uiFont, setUiFont] = useMatterUiFont();
  const [composer, updateComposer] = useMatterComposerAppearance();
  const [aiStatusStyle, setAiStatusStyle] = useMatterAiStatusStyle();
  const [statusRows, setStatusRows] = useMatterStatusRowsSetting();
  const [streamAnimation, setStreamAnimation] = useMatterStreamAnimationSetting();
  const [chatMinimap, setChatMinimap] = useMatterChatMinimapSetting();
  const [accountMark, setAccountMark] = useMatterAccountMarkSetting();
  const [dictationGlow, setDictationGlow] = useMatterDictationGlowSetting();
  const [gooeyVoice, setGooeyVoice] = useMatterGooeyVoiceSetting();
  const [threadRibbon, setThreadRibbon] = useMatterThreadRibbonSetting();
  const [statusBar, setStatusBar] = useMatterStatusBarSetting();
  const [showSubagents, setShowSubagents] = useMatterTimelineSubagents();
  const [subagentStepAlign, setSubagentStepAlign] = useMatterSubagentStepAlign();
  const [grouping, setGrouping] = useMatterTimelineGrouping();
  const [threadSort, setThreadSort] = useMatterTimelineSort();
  const [projectSort, setProjectSort] = useMatterProjectSort();
  const [projectOrder, setProjectOrder] = useMatterProjectOrder();
  const [hiddenUsageMeters, setHiddenUsageMeters] = useMatterHiddenUsageMeters();
  const [scrollToNewMessages, setScrollToNewMessages] = useScrollToNewMessagesSetting();
  const [planAutoApprove, setPlanAutoApprove] = useMatterPlanAutoApproveSetting();
  const turnSummary = useMatterTurnSummarySetting();
  const [botHost, setBotHost] = useSavedBotHost();
  const heldBackAddons = useClientSettings((settings) => settings.matterHeldBackAddonsShown);
  const [sounds, setSounds] = useMatterNotificationSounds();
  const [dockIcon, resetDockIcon] = useDockIcon();
  const island = useIslandSettings();
  const globalVoice = useGlobalSettings().settings;
  const hasIsland = window.desktopBridge?.island !== undefined;

  const composerDefaults = DEFAULT_MATTER_COMPOSER_APPEARANCE;
  const preferences: readonly (readonly [changed: boolean, label: string, reset: () => void])[] = [
    [dockIcon !== DEFAULT_MATTER_APP_ICON, gt`App icon`, resetDockIcon],
    [
      uiFont !== DEFAULT_MATTER_UI_FONT,
      gt`Interface font`,
      () => {
        applyMatterUiFont(document.documentElement, DEFAULT_MATTER_UI_FONT);
        setUiFont(DEFAULT_MATTER_UI_FONT);
      },
    ],
    [
      composer.scrollEdge !== composerDefaults.scrollEdge,
      gt`Scroll edge`,
      () => updateComposer({ scrollEdge: composerDefaults.scrollEdge }),
    ],
    [
      (["material", "shape", "transparency", "blur", "color"] as const).some(
        (key) => composer[key] !== composerDefaults[key],
      ),
      gt`Composer appearance`,
      () => updateComposer({ ...composerDefaults }),
    ],
    [
      aiStatusStyle !== DEFAULT_MATTER_AI_STATUS_STYLE,
      gt`AI status`,
      () => setAiStatusStyle(DEFAULT_MATTER_AI_STATUS_STYLE),
    ],
    [
      statusRows !== DEFAULT_MATTER_STATUS_ROWS,
      gt`Status rows`,
      () => setStatusRows(DEFAULT_MATTER_STATUS_ROWS),
    ],
    [
      streamAnimation !== DEFAULT_MATTER_STREAM_ANIMATION,
      gt`Streaming text`,
      () => setStreamAnimation(DEFAULT_MATTER_STREAM_ANIMATION),
    ],
    [
      chatMinimap !== DEFAULT_MATTER_CHAT_MINIMAP,
      gt`Chat minimap`,
      () => setChatMinimap(DEFAULT_MATTER_CHAT_MINIMAP),
    ],
    [
      accountMark !== DEFAULT_MATTER_ACCOUNT_MARK,
      gt`Account mark`,
      () => setAccountMark(DEFAULT_MATTER_ACCOUNT_MARK),
    ],
    [
      dictationGlow !== DEFAULT_MATTER_DICTATION_GLOW,
      gt`Dictation glow`,
      () => setDictationGlow(DEFAULT_MATTER_DICTATION_GLOW),
    ],
    [
      gooeyVoice !== DEFAULT_MATTER_GOOEY_VOICE,
      gt`Gooey voice button`,
      () => setGooeyVoice(DEFAULT_MATTER_GOOEY_VOICE),
    ],
    [
      threadRibbon !== DEFAULT_MATTER_THREAD_RIBBON,
      gt`Thread ribbon`,
      () => setThreadRibbon(DEFAULT_MATTER_THREAD_RIBBON),
    ],
    [
      statusBar !== DEFAULT_MATTER_STATUS_BAR,
      gt`Status bar`,
      () => setStatusBar(DEFAULT_MATTER_STATUS_BAR),
    ],
    [grouping !== "activity", gt`Group threads by`, () => setGrouping("activity")],
    [
      projectSort !== "recent" || projectOrder.length > 0,
      gt`Order projects by`,
      () => {
        setProjectSort("recent");
        setProjectOrder([]);
      },
    ],
    [threadSort !== "updated", gt`Sort threads by`, () => setThreadSort("updated")],
    [
      showSubagents !== DEFAULT_MATTER_TIMELINE_SUBAGENTS,
      gt`Show active subagents`,
      () => setShowSubagents(DEFAULT_MATTER_TIMELINE_SUBAGENTS),
    ],
    [
      subagentStepAlign !== "inline",
      gt`Subagent status alignment`,
      () => setSubagentStepAlign("inline"),
    ],
    [hiddenUsageMeters.length > 0, gt`Usage meters`, () => setHiddenUsageMeters([])],
    [
      scrollToNewMessages !== DEFAULT_SEND_TO_TOP,
      gt`Scroll to new messages`,
      () => setScrollToNewMessages(DEFAULT_SEND_TO_TOP),
    ],
    [
      planAutoApprove !== DEFAULT_MATTER_PLAN_AUTO_APPROVE,
      gt`Auto-approve plans`,
      () => setPlanAutoApprove(DEFAULT_MATTER_PLAN_AUTO_APPROVE),
    ],
    [turnSummary.changed, gt`What changed after each turn`, turnSummary.reset],
    [botHost !== null, gt`Run bots on`, () => setBotHost(null)],
    [
      heldBackAddons,
      gt`More add-ons`,
      () => void updateClientSettings({ matterHeldBackAddonsShown: false }),
    ],
    [
      !Equal.equals(sounds, DEFAULT_MATTER_NOTIFICATION_SOUNDS),
      gt`Notification sounds`,
      () => setSounds(DEFAULT_MATTER_NOTIFICATION_SOUNDS),
    ],
    [
      hasIsland &&
        (["enabled", "shortcut", "showNotifications"] as const).some(
          (key) => island[key] !== ISLAND_DEFAULTS[key],
        ),
      gt`Matter Island`,
      () => {
        const { enabled, shortcut, showNotifications } = ISLAND_DEFAULTS;
        updateIslandSettings({ enabled, shortcut, showNotifications });
      },
    ],
    [
      island.voiceOrbStyle !== ISLAND_DEFAULTS.voiceOrbStyle ||
        (hasIsland && island.voiceOverlay !== ISLAND_DEFAULTS.voiceOverlay) ||
        DEVICE_VOICE_KEYS.some((key) => island.voiceAssistant[key] !== DEVICE_VOICE_DEFAULTS[key]),
      gt`Voice Mode`,
      () => {
        updateIslandSettings({
          voiceOrbStyle: ISLAND_DEFAULTS.voiceOrbStyle,
          voiceOverlay: ISLAND_DEFAULTS.voiceOverlay,
        });
        updateVoiceAssistantSettings(DEVICE_VOICE_DEFAULTS);
      },
    ],
    [
      hasIsland && !Equal.equals(globalVoice, DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS),
      gt`Global Voice Mode`,
      () => void configureGlobalVoice(DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS),
    ],
  ];
  const changed = preferences.filter(([isChanged]) => isChanged);

  return {
    changedMatterLabels: changed.map(([, label]) => label),
    restoreMatterDefaults: () => {
      for (const [, , reset] of changed) reset();
    },
  };
}
