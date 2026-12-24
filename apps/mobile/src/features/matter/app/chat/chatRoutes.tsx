import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import type { ComponentType } from "react";

import { immersiveRoute, pageRoute, sheetRoute } from "../../../layout/route-options";
import { BrowserPreviewRouteScreen } from "../../../browser/BrowserPreviewRouteScreen";
import { AttachmentFileScreen } from "../../../files/AttachmentFileScreen";
import { ThreadFileScreen, ThreadFilesTreeScreen } from "../../../files/ThreadFilesRouteScreen";
import { MatterVoiceModeScreen } from "../../../matter-voice/MatterVoiceModeScreen";
import { ThreadWorkspaceFolderRoute } from "../../../projects/AddProjectLocalRoute";
import { MatterThreadRecapSheet } from "../../recap/MatterThreadRecapSheet.matter";
import { ReviewCommentComposerSheet } from "../../../review/ReviewCommentComposerSheet";
import { ReviewSheet } from "../../../review/ReviewSheet";
import { GitBranchesSheet } from "../../../threads/git/GitBranchesSheet";
import { GitCommitSheet } from "../../../threads/git/GitCommitSheet";
import { GitConfirmSheet } from "../../../threads/git/GitConfirmSheet";
import { GitOverviewSheet } from "../../../threads/git/GitOverviewSheet";
import { ThreadBackgroundWorkSheet } from "../../../threads/ThreadBackgroundWorkSheet";
import { ThreadGuestShareSheet } from "../../../threads/ThreadGuestShareSheet";
import { ThreadHandoffSheet } from "../../../threads/ThreadHandoffSheet";
import { ThreadPullRequestsSheet } from "../../../threads/ThreadPullRequestsSheet";
import { ThreadQueueSheet } from "../../../threads/ThreadQueueControl";
import { AgentsSheet } from "../agents/AgentsSheet";
import { sheetOptions } from "../navigation/matterScreenOptions";
import { MatterColors } from "../ui/tokens";
import { ChatMoveSheet } from "./ChatMoveSheet";
import { VoiceScreen } from "../voice/VoiceScreen";
import { voiceModeSupported } from "../voice/voiceModeStore";
import { ExistingThreadSettingsRouteScreen } from "../../../threads/ThreadSettingsSheet";

/**
 * @public MatterApp mounts these beside `Chat`.
 *
 * The sheets and pages a chat opens (git, review, files, attachments, queue, agents, recap…).
 * Most are the classic screens, navigated by their classic names from the shared menus and
 * composer, with the classic presentation. The root stack mounts each one beside `Chat`.
 */
export const CHAT_ROUTES = [
  {
    name: "ThreadAttachment",
    component: AttachmentFileScreen,
    options: pageRoute({ header: "solid" }),
  },
  { name: "ThreadFiles", component: ThreadFilesTreeScreen, options: pageRoute() },
  { name: "ThreadFile", component: ThreadFileScreen, options: pageRoute() },
  { name: "ThreadReview", component: ReviewSheet, options: pageRoute() },
  {
    name: "ThreadReviewComment",
    component: ReviewCommentComposerSheet,
    options: sheetRoute({ detent: 0.55, android: "fullScreen" }),
  },
  {
    name: "ThreadSettingsSheet",
    component: ExistingThreadSettingsRouteScreen,
    options: sheetRoute({ detent: "full", header: "none", android: "card", spansRail: true }),
  },
  {
    name: "ThreadQueue",
    component: ThreadQueueSheet,
    options: sheetRoute({ detent: 0.65, androidMaxDetent: 0.95 }),
  },
  {
    name: "ThreadBackgroundWork",
    component: ThreadBackgroundWorkSheet,
    options: sheetRoute({ detent: 0.5, androidMaxDetent: 0.9 }),
  },
  {
    name: "ThreadAgents",
    component: AgentsSheet,
    // It names itself; its list is a plain one, as the chats' are.
    options: { ...sheetOptions(""), contentStyle: { backgroundColor: MatterColors.background } },
  },
  {
    name: "ThreadGuestShare",
    component: ThreadGuestShareSheet,
    options: sheetRoute({ detent: 0.5 }),
  },
  {
    name: "MatterThreadRecap",
    component: MatterThreadRecapSheet,
    options: sheetRoute({ detent: 0.6, androidMaxDetent: 0.95 }),
  },
  {
    name: "ThreadHandoff",
    component: ThreadHandoffSheet,
    options: sheetRoute({ detent: 0.5, androidMaxDetent: 0.9 }),
  },
  {
    name: "ThreadWorkspaceFolder",
    component: ThreadWorkspaceFolderRoute,
    options: pageRoute(),
  },
  {
    name: "ThreadWorkspace",
    component: ChatMoveSheet,
    options: sheetRoute({ detent: 0.62, androidMaxDetent: 0.9 }),
  },
  { name: "GitOverview", component: GitOverviewSheet, options: sheetRoute({ detent: 0.55 }) },
  {
    name: "ThreadPullRequests",
    component: ThreadPullRequestsSheet,
    options: sheetRoute({ detent: 0.55 }),
  },
  {
    name: "GitCommit",
    component: GitCommitSheet,
    options: sheetRoute({ detent: 0.8, androidFit: true }),
  },
  {
    name: "GitBranches",
    component: GitBranchesSheet,
    options: sheetRoute({ detent: 0.55, androidFit: true }),
  },
  {
    name: "GitConfirm",
    component: GitConfirmSheet,
    options: sheetRoute({ detent: 0.55, maxDetent: 0.7, androidFit: true }),
  },
  // The Whisper Pill's servers open the thread's browser preview.
  {
    name: "ThreadBrowserPreview",
    component: BrowserPreviewRouteScreen,
    options: immersiveRoute({ fullWidth: true }),
  },
  // The composer's voice button opens it where there is no chat to run in (Home); a build without
  // the native voice runtime keeps the classic screen.
  {
    name: "MatterVoiceMode",
    component: voiceModeSupported ? VoiceScreen : MatterVoiceModeScreen,
    options: immersiveRoute(),
  },
] as const satisfies ReadonlyArray<{
  readonly name: keyof ReactNavigation.RootParamList;
  readonly component: ComponentType<never>;
  readonly options: NativeStackNavigationOptions;
}>;

/** @public */
export type ChatRouteName = (typeof CHAT_ROUTES)[number]["name"];

/** @public The chat routes' params, as the classic stack declares them, for the root param list. */
export type ChatRouteParamList = Pick<ReactNavigation.RootParamList, ChatRouteName>;
