import { DEFAULT_SEND_TO_TOP } from "@t3tools/client-runtime/matter/chat-scroll";
import { DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import { useGT } from "gt-react";

import { DEFAULT_ISLAND_SETTINGS } from "../../../../../matter/island/types";
import { DEFAULT_VOICE_ASSISTANT_SETTINGS } from "../../../../../matter/voice-assistant/types";
import {
  resetGlobalVoiceSettings,
  updateIslandSettings,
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
import { DEFAULT_MATTER_GOOEY_VOICE, useMatterGooeyVoiceSetting } from "../../matterGooeyVoice";
import {
  DEFAULT_MATTER_NOTIFICATION_SOUNDS,
  useMatterNotificationSounds,
} from "../../matterNotificationSounds";
import {
  DEFAULT_MATTER_PANEL_ANIMATIONS,
  useMatterPanelAnimationsSetting,
} from "../../matterPanelAnimations";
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
import { useScrollToNewMessagesSetting } from "../../scrollToNewMessages";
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
  useMatterSubagentStepAlign,
  useMatterTimelineSubagents,
} from "../sidebar/matter/matterSidebarStore";

function hasIslandChanges(current: ReturnType<typeof useIslandSettings>): boolean {
  return (
    current.enabled !== DEFAULT_ISLAND_SETTINGS.enabled ||
    current.shortcut !== DEFAULT_ISLAND_SETTINGS.shortcut ||
    current.showNotifications !== DEFAULT_ISLAND_SETTINGS.showNotifications ||
    current.voiceOverlay !== DEFAULT_ISLAND_SETTINGS.voiceOverlay ||
    current.voiceOrbStyle !== DEFAULT_ISLAND_SETTINGS.voiceOrbStyle
  );
}

function hasVoiceAssistantChanges(
  current: ReturnType<typeof useIslandSettings>["voiceAssistant"],
): boolean {
  const defaults = DEFAULT_VOICE_ASSISTANT_SETTINGS;
  return (
    current.defaultMode !== defaults.defaultMode ||
    current.speakReplies !== defaults.speakReplies ||
    current.ttsProvider !== defaults.ttsProvider ||
    current.ttsVoice !== defaults.ttsVoice ||
    current.elevenlabsModel !== defaults.elevenlabsModel ||
    current.elevenlabsVoice !== defaults.elevenlabsVoice ||
    current.elevenlabsCustomVoiceId !== defaults.elevenlabsCustomVoiceId ||
    current.elevenlabsStability !== defaults.elevenlabsStability ||
    current.elevenlabsSimilarityBoost !== defaults.elevenlabsSimilarityBoost ||
    current.elevenlabsStyle !== defaults.elevenlabsStyle ||
    current.elevenlabsSpeed !== defaults.elevenlabsSpeed ||
    current.elevenlabsUseSpeakerBoost !== defaults.elevenlabsUseSpeakerBoost ||
    current.bargeInEnabled !== defaults.bargeInEnabled ||
    current.silenceTimeoutMs !== defaults.silenceTimeoutMs ||
    current.proactiveBriefings !== defaults.proactiveBriefings ||
    current.announceApprovals !== defaults.announceApprovals ||
    current.announceQuestions !== defaults.announceQuestions ||
    current.announceCompletions !== defaults.announceCompletions ||
    current.announceFailures !== defaults.announceFailures ||
    current.soundCuesEnabled !== defaults.soundCuesEnabled ||
    current.thinkingCueEnabled !== defaults.thinkingCueEnabled
  );
}

function hasGlobalVoiceChanges(current: ReturnType<typeof useGlobalSettings>["settings"]): boolean {
  return (
    !Equal.equals(current.shortcut, DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS.shortcut) ||
    !Equal.equals(current.target, DEFAULT_MATTER_GLOBAL_VOICE_SETTINGS.target)
  );
}

/** Tracks and resets every Matter device preference stored outside ClientSettings. */
export function useMatterSettingsRestore() {
  const gt = useGT();
  const [uiFont, setUiFont] = useMatterUiFont();
  const [composerAppearance, updateComposerAppearance] = useMatterComposerAppearance();
  const [aiStatusStyle, setAiStatusStyle] = useMatterAiStatusStyle();
  const [statusRows, setStatusRows] = useMatterStatusRowsSetting();
  const [streamAnimation, setStreamAnimation] = useMatterStreamAnimationSetting();
  const [chatMinimap, setChatMinimap] = useMatterChatMinimapSetting();
  const [accountMark, setAccountMark] = useMatterAccountMarkSetting();
  const [gooeyVoice, setGooeyVoice] = useMatterGooeyVoiceSetting();
  const [threadRibbon, setThreadRibbon] = useMatterThreadRibbonSetting();
  const [statusBar, setStatusBar] = useMatterStatusBarSetting();
  const [panelAnimations, setPanelAnimations] = useMatterPanelAnimationsSetting();
  const [showSubagents, setShowSubagents] = useMatterTimelineSubagents();
  const [subagentStepAlign, setSubagentStepAlign] = useMatterSubagentStepAlign();
  const [hiddenUsageMeters, setHiddenUsageMeters] = useMatterHiddenUsageMeters();
  const [scrollToNewMessages, setScrollToNewMessages] = useScrollToNewMessagesSetting();
  const [planAutoApprove, setPlanAutoApprove] = useMatterPlanAutoApproveSetting();
  const [notificationSounds, setNotificationSounds] = useMatterNotificationSounds();
  const islandSettings = useIslandSettings();
  const globalVoice = useGlobalSettings();

  const composerDefaults = DEFAULT_MATTER_COMPOSER_APPEARANCE;
  const islandDirty = hasIslandChanges(islandSettings);
  const voiceAssistantDirty = hasVoiceAssistantChanges(islandSettings.voiceAssistant);
  const globalVoiceDirty = hasGlobalVoiceChanges(globalVoice.settings);

  const changedMatterLabels = [
    ...(uiFont !== DEFAULT_MATTER_UI_FONT ? [gt`UI font`] : []),
    ...(composerAppearance.scrollEdge !== composerDefaults.scrollEdge ? [gt`Scroll edge`] : []),
    ...(composerAppearance.material !== composerDefaults.material ? [gt`Composer material`] : []),
    ...(composerAppearance.shape !== composerDefaults.shape ? [gt`Composer style`] : []),
    ...(composerAppearance.transparency !== composerDefaults.transparency
      ? [gt`Composer transparency`]
      : []),
    ...(composerAppearance.blur !== composerDefaults.blur ? [gt`Composer blur`] : []),
    ...(composerAppearance.color !== composerDefaults.color ? [gt`Composer color`] : []),
    ...(aiStatusStyle !== DEFAULT_MATTER_AI_STATUS_STYLE ? [gt`AI status`] : []),
    ...(statusRows !== DEFAULT_MATTER_STATUS_ROWS ? [gt`Status rows`] : []),
    ...(streamAnimation !== DEFAULT_MATTER_STREAM_ANIMATION ? [gt`Streaming text`] : []),
    ...(chatMinimap !== DEFAULT_MATTER_CHAT_MINIMAP ? [gt`Chat minimap`] : []),
    ...(accountMark !== DEFAULT_MATTER_ACCOUNT_MARK ? [gt`Account mark`] : []),
    ...(gooeyVoice !== DEFAULT_MATTER_GOOEY_VOICE ? [gt`Gooey voice button`] : []),
    ...(threadRibbon !== DEFAULT_MATTER_THREAD_RIBBON ? [gt`Thread ribbon`] : []),
    ...(statusBar !== DEFAULT_MATTER_STATUS_BAR ? [gt`Status bar`] : []),
    ...(panelAnimations !== DEFAULT_MATTER_PANEL_ANIMATIONS ? [gt`Animate panels`] : []),
    ...(showSubagents !== DEFAULT_MATTER_TIMELINE_SUBAGENTS ? [gt`Show active subagents`] : []),
    ...(subagentStepAlign !== "inline" ? [gt`Subagent status alignment`] : []),
    ...(hiddenUsageMeters.length > 0 ? [gt`Usage meters`] : []),
    ...(scrollToNewMessages !== DEFAULT_SEND_TO_TOP ? [gt`Scroll to new messages`] : []),
    ...(planAutoApprove !== DEFAULT_MATTER_PLAN_AUTO_APPROVE ? [gt`Auto-approve plans`] : []),
    ...(notificationSounds.agentComplete !== DEFAULT_MATTER_NOTIFICATION_SOUNDS.agentComplete
      ? [gt`Agent completion sound`]
      : []),
    ...(notificationSounds.subagentComplete !== DEFAULT_MATTER_NOTIFICATION_SOUNDS.subagentComplete
      ? [gt`Subagent completion sound`]
      : []),
    ...(islandDirty ? [gt`Matter Island`] : []),
    ...(voiceAssistantDirty ? [gt`Voice Assistant`] : []),
    ...(globalVoiceDirty ? [gt`Global Voice Mode`] : []),
  ];

  const restoreMatterDefaults = () => {
    if (uiFont !== DEFAULT_MATTER_UI_FONT) {
      if (typeof document !== "undefined") {
        applyMatterUiFont(document.documentElement, DEFAULT_MATTER_UI_FONT);
      }
      setUiFont(DEFAULT_MATTER_UI_FONT);
    }
    if (
      composerAppearance.scrollEdge !== composerDefaults.scrollEdge ||
      composerAppearance.material !== composerDefaults.material ||
      composerAppearance.shape !== composerDefaults.shape ||
      composerAppearance.transparency !== composerDefaults.transparency ||
      composerAppearance.blur !== composerDefaults.blur ||
      composerAppearance.color !== composerDefaults.color
    ) {
      updateComposerAppearance(composerDefaults);
    }
    if (aiStatusStyle !== DEFAULT_MATTER_AI_STATUS_STYLE) {
      setAiStatusStyle(DEFAULT_MATTER_AI_STATUS_STYLE);
    }
    if (statusRows !== DEFAULT_MATTER_STATUS_ROWS) {
      setStatusRows(DEFAULT_MATTER_STATUS_ROWS);
    }
    if (streamAnimation !== DEFAULT_MATTER_STREAM_ANIMATION) {
      setStreamAnimation(DEFAULT_MATTER_STREAM_ANIMATION);
    }
    if (chatMinimap !== DEFAULT_MATTER_CHAT_MINIMAP) {
      setChatMinimap(DEFAULT_MATTER_CHAT_MINIMAP);
    }
    if (accountMark !== DEFAULT_MATTER_ACCOUNT_MARK) {
      setAccountMark(DEFAULT_MATTER_ACCOUNT_MARK);
    }
    if (gooeyVoice !== DEFAULT_MATTER_GOOEY_VOICE) {
      setGooeyVoice(DEFAULT_MATTER_GOOEY_VOICE);
    }
    if (threadRibbon !== DEFAULT_MATTER_THREAD_RIBBON) {
      setThreadRibbon(DEFAULT_MATTER_THREAD_RIBBON);
    }
    if (statusBar !== DEFAULT_MATTER_STATUS_BAR) {
      setStatusBar(DEFAULT_MATTER_STATUS_BAR);
    }
    if (panelAnimations !== DEFAULT_MATTER_PANEL_ANIMATIONS) {
      setPanelAnimations(DEFAULT_MATTER_PANEL_ANIMATIONS);
    }
    if (showSubagents !== DEFAULT_MATTER_TIMELINE_SUBAGENTS) {
      setShowSubagents(DEFAULT_MATTER_TIMELINE_SUBAGENTS);
    }
    if (subagentStepAlign !== "inline") {
      setSubagentStepAlign("inline");
    }
    if (hiddenUsageMeters.length > 0) {
      setHiddenUsageMeters([]);
    }
    if (scrollToNewMessages !== DEFAULT_SEND_TO_TOP) {
      setScrollToNewMessages(DEFAULT_SEND_TO_TOP);
    }
    if (planAutoApprove !== DEFAULT_MATTER_PLAN_AUTO_APPROVE) {
      setPlanAutoApprove(DEFAULT_MATTER_PLAN_AUTO_APPROVE);
    }
    if (
      notificationSounds.agentComplete !== DEFAULT_MATTER_NOTIFICATION_SOUNDS.agentComplete ||
      notificationSounds.subagentComplete !== DEFAULT_MATTER_NOTIFICATION_SOUNDS.subagentComplete
    ) {
      setNotificationSounds(DEFAULT_MATTER_NOTIFICATION_SOUNDS);
    }
    if (islandDirty || voiceAssistantDirty) {
      updateIslandSettings(DEFAULT_ISLAND_SETTINGS);
    }
    if (globalVoiceDirty) {
      resetGlobalVoiceSettings();
    }
  };

  return { changedMatterLabels, restoreMatterDefaults };
}
