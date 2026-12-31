import { makeThreadAction, type VoiceChatScope } from "../matter/voiceRuntime/threadAction.ts";
import {
  pickVoiceName,
  voiceNameMatches,
  type VoiceNamedDestination,
} from "../matter/voiceRuntime/voiceChatWords.ts";
import type { VoiceDelivery } from "../matter/voiceRuntime/VoiceRuntimeSession.ts";
import type { VoiceBotPersona } from "../matter/voiceRuntime/VoiceRuntimeSession.ts";
import * as MatterBotStore from "../matter/bots/MatterBotStore.ts";
import {
  makeVoiceDirectTools,
  type VoiceBotDispatchResult,
  type VoiceDirectToolResult,
} from "../matter/voiceRuntime/voiceDirectTools.ts";
import { readOnly } from "@t3tools/shared/nodeSqliteClient";
import * as SqlClient from "effect/sql/SqlClient";
import * as Clock from "effect/Clock";
import {
  CommandId,
  RunId,
  MessageId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { isClaudeCodeDriver } from "@t3tools/contracts/matterClaudeCloudInstances";
import type { MatterVoiceWork } from "@t3tools/contracts/matterVoiceSession";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderRequestKind, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
import type {
  ServerSettings as ServerSettingsContract,
  TextGeneratorConfig,
} from "@t3tools/contracts/settings";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { extractJsonObject } from "@t3tools/shared/schemaJson";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";
import { rankByUsagePace } from "@t3tools/shared/matterUsagePace";
import {
  isOnPaidOverage,
  mayUsePaidOverage,
  resolveNewThreadModelSelection,
} from "@t3tools/shared/usageLimits";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import type {
  VoiceAssistantClientAction,
  VoiceAssistantToolResult,
  VoiceAssistantTurnRequest,
  VoiceAssistantTurnResponse,
  VoiceBriefingRequest,
  VoiceBriefingResponse,
  VoiceThreadLaunch,
  VoiceWorkspaceApprovalSummary,
  VoiceWorkspaceContext,
  VoiceWorkspaceProjectSummary,
  VoiceWorkspaceQuestionSummary,
  VoiceWorkspaceThreadSummary,
} from "../../../../matter/voice-assistant/types.ts";
import * as ServerConfig from "../config.ts";
import * as StateFile from "../matter/stateFile.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import { createJsonStringFieldReader } from "./voiceSentenceChunker.ts";
import { sanitizeSpeechText } from "./VoiceTtsService.ts";
import { capVoiceLaunchModel } from "./voiceLaunchModel.ts";
import { VOICE_LLM_ROUTES } from "../matter/voiceRuntime/voiceLlm.ts";
import {
  encodeVoiceTranscriptFile,
  decodeVoiceTranscriptFile,
  EMPTY_VOICE_TRANSCRIPTS,
  upsertVoiceTranscriptMessage,
  VOICE_TRANSCRIPTS_FILENAME,
  type VoiceTranscriptFile,
  type VoiceTranscriptMessage,
} from "../matter/voiceRuntime/voiceThreadTranscripts.ts";
import {
  chooseVoiceDelegationInstance,
  hasExplicitDelegationIntent,
  requestedVoiceDriver,
} from "../matter/voiceRuntime/voiceDelegationGuard.ts";
import { hydrateVoiceWorkspaceContext, voiceChatContext } from "./voiceWorkspaceHydrator.ts";
import {
  readSafeProjectFile,
  searchWorkspace,
  type SafeProjectFileResult,
  type WorkspaceSearchResult,
} from "./voiceWorkspaceSearch.ts";

const DIRECT_TURN_TIMEOUT_MS = 15_000;
const FALLBACK_TURN_TIMEOUT_MS = 4_000;
const BRIEFING_LLM_TIMEOUT_MS = 4_000;
const ANTHROPIC_API_VERSION = "2023-06-01";
// Voice Mode's model IDs live in one place (VOICE_LLM_ROUTES), checked against OpenRouter at startup.
const OPENROUTER_PRIMARY_ROUTE = VOICE_LLM_ROUTES[0]!;
const OPENROUTER_FALLBACK_ROUTE = VOICE_LLM_ROUTES[1] ?? OPENROUTER_PRIMARY_ROUTE;
/** Pins an OpenRouter voice model to the host it was measured on, with no silent reroute. */
function openRouterRoutePin(target: { readonly baseUrl: string; readonly model: string }) {
  if (!target.baseUrl.includes("openrouter.ai")) return {};
  const route = VOICE_LLM_ROUTES.find((candidate) => candidate.model === target.model);
  return route ? { provider: { order: route.openRouterOrder, allow_fallbacks: false } } : {};
}

const isApprovalRequestKind = Schema.is(ProviderRequestKind);

export type VoicePlannedAction =
  | {
      readonly type: "create_project";
      readonly title: string;
      readonly workspaceRoot?: string | undefined;
    }
  | {
      readonly type: "launch_thread";
      readonly projectId?: string | undefined;
      readonly projectName?: string | undefined;
      readonly prompt?: string | undefined;
      readonly title?: string | undefined;
      readonly useWorktree?: boolean | undefined;
    }
  | {
      readonly type: "send_to_thread";
      readonly threadId?: string | undefined;
      readonly threadTitle?: string | undefined;
      readonly text: string;
      readonly dispatchMode?: "auto" | "steer" | "queue" | undefined;
    }
  | {
      readonly type: "read_thread";
      readonly threadId?: string | undefined;
      readonly threadTitle?: string | undefined;
    }
  | {
      readonly type: "interrupt_thread";
      readonly threadId?: string | undefined;
      readonly threadTitle?: string | undefined;
    }
  | {
      readonly type: "organize_thread";
      readonly threadId?: string | undefined;
      readonly threadTitle?: string | undefined;
      readonly operation:
        | "settle"
        | "unsettle"
        | "archive"
        | "unarchive"
        | "pin"
        | "unpin"
        | "snooze";
      readonly snoozeMinutes?: number | undefined;
    }
  | {
      readonly type: "respond_approval";
    }
  | {
      readonly type: "respond_question";
      readonly environmentId?: string | undefined;
      readonly threadId?: string | undefined;
      readonly threadTitle?: string | undefined;
      readonly requestId?: string | undefined;
      readonly answers: Record<string, string | ReadonlyArray<string>>;
    }
  | {
      readonly type: "dismiss_question";
      readonly environmentId?: string | undefined;
      readonly threadId?: string | undefined;
      readonly threadTitle?: string | undefined;
      readonly requestId?: string | undefined;
    }
  | {
      readonly type: "search_workspace";
      readonly query: string;
      readonly projectName?: string | undefined;
      readonly depth?: "quick" | "deep" | undefined;
    }
  | {
      readonly type: "read_project_file";
      readonly projectName?: string | undefined;
      readonly relativePath: string;
      readonly maxChars?: number | undefined;
    }
  | {
      readonly type: "navigate_thread";
      readonly environmentId?: string | undefined;
      readonly threadId?: string | undefined;
      readonly threadTitle?: string | undefined;
    }
  | {
      readonly type: "navigate_route";
      readonly to: string;
    }
  | {
      readonly type: "insert_dictation";
      readonly text: string;
      readonly autoSend?: boolean | undefined;
    }
  | {
      readonly type: "focus_window";
    };

export interface VoiceAssistantPlan {
  readonly route: VoiceAssistantTurnResponse["route"];
  readonly actions: ReadonlyArray<VoicePlannedAction>;
  readonly spokenReply: string;
  readonly displayReply: string;
  readonly expectFollowUp: boolean;
}

class VoiceAssistantLlmError extends Schema.TaggedError<VoiceAssistantLlmError>()(
  "VoiceAssistantLlmError",
  {
    stage: Schema.Literals(["direct-http", "text-generation"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const isVoiceAssistantLlmError = Schema.is(VoiceAssistantLlmError);

/** Streaming callbacks for `streamTurn`; each runs in order on the turn's fiber. */
export interface VoiceTurnStreamHooks {
  /** Spoken reply text as the model writes it, only when no tool round can change it. */
  readonly onSpokenDelta: (text: string) => Effect.Effect<void>;
  /**
   * Tool results and client actions, once every planned action has run and before the final
   * answer streams, so a client that cuts the reply short still applies them.
   */
  readonly onToolResults: (
    results: ReadonlyArray<VoiceAssistantToolResult>,
    actions: ReadonlyArray<VoiceAssistantClientAction>,
  ) => Effect.Effect<void>;
}

const PLAN_ACTIONS_EMPTY = /"actions"\s*:\s*\[\s*\]/;
const PLAN_ROUTE_DICTATION = /"route"\s*:\s*"dictation"/;

/** A home holding this file in its state dir is a voice bench: voice never starts threads there. */
const VOICE_BENCH_MARKER = "matter-voice-bench";
const readBenchLaunchAllowed = Config.Boolean("MATTER_VOICE_BENCH_ALLOW_LAUNCH").pipe(
  Config.withDefault(false),
  Effect.orElseSucceed(() => false),
);

// oxlint-disable-next-line t3code/prefer-redacted-config -- the key is read once and passed straight to the provider's request headers
const readEnvOpenAiKey = Config.String("OPENAI_API_KEY").pipe(
  Config.withDefault(""),
  Effect.map((value) => value.trim()),
  Effect.orElseSucceed(() => ""),
);

export class VoiceAssistantService extends Context.Service<
  VoiceAssistantService,
  {
    readonly handleTurn: (
      req: VoiceAssistantTurnRequest,
    ) => Effect.Effect<VoiceAssistantTurnResponse>;
    /**
     * `handleTurn` with the spoken reply streamed through `hooks` as the model writes it. The
     * resolved response is the same one `handleTurn` returns.
     */
    readonly streamTurn: (
      req: VoiceAssistantTurnRequest,
      hooks: VoiceTurnStreamHooks,
    ) => Effect.Effect<VoiceAssistantTurnResponse>;
    readonly generateBriefing: (req: VoiceBriefingRequest) => Effect.Effect<VoiceBriefingResponse>;
    /** What the Voice Mode runtime (`matter/voiceRuntime`) needs from the workspace. */
    readonly threadAction: ReturnType<typeof makeThreadAction>;
    readonly runtime: VoiceRuntimeWorkspaceHooks;
    /** Voice turns said in a chat, which its timeline shows as messages. */
    readonly transcripts: {
      readonly read: (threadId: string) => Effect.Effect<ReadonlyArray<VoiceTranscriptMessage>>;
      readonly upsert: (threadId: string, message: VoiceTranscriptMessage) => Effect.Effect<void>;
    };
  }
>()("t3/voiceAssistant/VoiceAssistantService") {}

/** How the id of a message that is a Quick answer reads (`sideAnswerMessageId` in client-runtime). */
const SIDE_ANSWER_ID = ":native-item:side-answer%3A";
const decodeQuickAnswers = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ id: Schema.String, text: Schema.NullOr(Schema.String) })),
  ),
);
/** A run's Quick answers without the heading the server gives them, by the message answered. */
const voiceQuickAnswers = (json: string | null) =>
  Option.getOrElse(decodeQuickAnswers(json ?? "[]"), () => []).map(({ id, text }) => ({
    messageId: decodeURIComponent(id.slice(id.indexOf(SIDE_ANSWER_ID) + SIDE_ANSWER_ID.length)),
    text: (text ?? "").replace(/^\*\*Side answer\*\* to "[^\n]*\n+/, ""),
  }));

export interface VoiceRuntimeWorkspaceHooks {
  readonly environmentId?: Effect.Effect<string>;
  readonly botPersona?: (botId: string) => Effect.Effect<VoiceBotPersona | null>;
  readonly scopedAction?: (scope: VoiceChatScope) => ReturnType<typeof makeThreadAction>;
  /** Words for another thread or bot named out loud; null when the name is no other's. */
  readonly sendToNamed?: (
    input: VoiceNamedDestination & {
      readonly activeThreadId: string | null;
      readonly sessionId: string;
      readonly turnId: number;
      readonly actionId: string;
    },
    linked: Parameters<ReturnType<typeof makeThreadAction>>[1],
  ) => Effect.Effect<
    | (VoiceDelivery & {
        readonly threadId?: string;
        readonly runId?: string;
        readonly queued?: boolean;
      })
    | null
  >;
  readonly work?: (
    event: MatterVoiceWork,
    cancel: boolean,
  ) => Effect.Effect<import("../matter/voiceRuntime/voiceWork.ts").WorkSnapshot | null>;

  readonly openRouterKey: Effect.Effect<string | null>;
  readonly workspace: (activeThreadId: string | null) => Effect.Effect<VoiceWorkspaceContext>;
  /** Which account a voice-started thread would run on, with the exclusion lists applied. */
  readonly delegationTarget: (
    requestedDriver: string | null,
    activeThreadId: string | null,
  ) => Effect.Effect<{ readonly ok: boolean; readonly label: string; readonly reason?: string }>;
  readonly launchThread: (input: {
    readonly task: string;
    readonly project: string | null;
    readonly requestedDriver: string | null;
    readonly activeThreadId: string | null;
  }) => Effect.Effect<{
    readonly ok: boolean;
    readonly spoken: string;
    readonly runId?: string;
    readonly threadId?: string;
  }>;
  readonly checkEmail?: (input: {
    readonly query?: string;
    readonly limit?: number;
  }) => Effect.Effect<VoiceDirectToolResult>;
  readonly checkCalendar?: (input: {
    readonly range?: string;
    readonly query?: string;
  }) => Effect.Effect<VoiceDirectToolResult>;
  readonly webSearch?: (input: { readonly query: string }) => Effect.Effect<VoiceDirectToolResult>;
  readonly dispatchBot?: (input: {
    readonly task: string;
    readonly preferredBot?: string | null;
    readonly linkedRequests?: import("../peer/RemoteDelegation.ts").RemoteDelegation["Service"]["requestsWaiting"];
  }) => Effect.Effect<VoiceBotDispatchResult>;
}

const VOICE_ASSISTANT_SYSTEM_PROMPT = `You are Matter, a warm, sharp conversational voice engineering co-pilot built directly into the user's coding agent workspace.

Your replies are SPOKEN ALOUD through natural neural TTS (often while the user is driving, walking, or talking hands-free on desktop or phone).

CRITICAL VOICE RULES:
- spokenReply MUST sound like a real human engineer riding shotgun: warm, natural, crisp spoken English with contractions ("I'm", "it's", "you've") and smooth transitions.
- Keep spokenReply to 1 to 3 short sentences by default, or up to 4 to 6 natural spoken sentences when the user explicitly asks you to dig deeper, explain more thoroughly, or walk through how something works. Zero markdown, zero backticks, zero bullet lists, zero URLs, zero raw file paths or UUIDs read out loud.
- NEVER say "User is asking...", "The user wants...", or narrate your internal reasoning or thoughts. Always talk directly to the user in natural second person ("you", "your").
- Never sound robotic: never say "As an AI", "I have executed the tool", "Action completed successfully", or narrate JSON/tool names. Speak naturally about what you did or found.
- Voice transcripts frequently mishear workspace terms: threat/threats = thread/threads, matter/madre = Matter, devon = Devin, grock = Grok, sub-agents = delegated child threads. Always interpret naturally in workspace context.
- When summarizing running threads, group delegated subagents under their parent/main thread (e.g., "Your main thread Matter setup check has two subagents running right now: Claude Cloud and Devin Bot."). Never claim you cannot access the main chat: you have authoritative server-side workspace state in context.
- When the user asks if any threads are waiting on input or approvals, check pendingQuestions and pendingApprovals, name the thread, briefly explain what it's asking, and read the concrete numbered options clearly so they can choose by number or name (set expectFollowUp: true). When they answer a question with a choice (like "option 1", "the second one", or a custom answer), immediately emit respond_question / dismiss_question with the exact threadId, requestId, and answers! You can never approve or deny anything: approvals are decided on their card in the chat, so say that and offer to open the thread.
- When the user asks how something works in their codebase, docs, or past threads (even with no thread open), or asks to "dig deeper" / "explain more thoroughly", emit search_workspace (with depth: "quick" for normal questions or depth: "deep" for thorough explanations) and/or read_project_file or read_thread so you answer from real source files and thread history instead of guessing.
- In mode="voice-mode", be genuinely conversational and proactive like a trusted co-pilot.
- Conversational greetings, casual banter, brainstorming, open-ended engineering questions, and quick status check-ins that are already answered by the hydrated workspace context work in ONE single fast turn with actions: [] and route: "assistant".
- displayReply is a concise 1 to 2 line plain-text summary for the UI card (also zero markdown).
- Set expectFollowUp to true when you ask a question, read options waiting for a choice, offer a next step, need clarification, or expect a natural back-and-forth; false when the user is clearly wrapping up or a one-shot action is complete.

ROUTING MODES:
- mode="voice-mode" or mode="assistant": treat every utterance as a live conversation or workspace command for Matter.
- mode="smart": if context.composerFocused is true AND the utterance sounds like prompt text to type into the active thread (not a command to Matter, not asking about workspace status, not answering an approval/question, not navigating), choose route="dictation" with action { "type": "insert_dictation", "text": "<cleaned text>", "autoSend": false } and empty spokenReply "". Otherwise handle as assistant/approval/question/direct-reply.
- If the user tries to approve, allow or deny a request, don't act on it: say it is decided on its card, and use navigate_thread to open that chat.
- If there are pending questions and the user answers one, use route="question" with respond_question (or dismiss_question if they say dismiss/skip/cancel the question).
- If the user asks to tell or reply to a specific thread (or the active thread), use route="direct-reply" with send_to_thread.

AVAILABLE ACTIONS (return an array in "actions"):
1. { "type": "create_project", "title": "Project Name", "workspaceRoot": "/optional/path" }
   - Omit workspaceRoot to create a brand-new managed git project from title.
2. { "type": "launch_thread", "projectId": "optional-id", "projectName": "optional-name", "prompt": "task prompt", "title": "optional short title", "useWorktree": true }
   - If you emit create_project followed by one or more launch_thread actions in the same turn, set projectName to the new project's title (or omit projectId) and Matter automatically links the newly created projectId!
3. { "type": "send_to_thread", "threadId": "optional-id", "threadTitle": "optional-title", "text": "message to send", "dispatchMode": "auto" | "steer" | "queue" }
4. { "type": "read_thread", "threadId": "optional-id", "threadTitle": "optional-title" }
   - Fetches recent messages, pending questions/approvals, and child subagent summaries of that thread, then asks you to synthesize a reply.
5. { "type": "search_workspace", "query": "search terms", "projectName": "optional-project", "depth": "quick" | "deep" }
   - Searches across workspace threads (titles + messages) AND registered project files/docs/code. Use depth="deep" when asked to dig deeper or give a thorough explanation.
6. { "type": "read_project_file", "projectName": "optional-project", "relativePath": "path/from/project/root", "maxChars": 4000 }
   - Reads a bounded excerpt of a specific file inside a registered project root.
7. { "type": "interrupt_thread", "threadId": "optional-id", "threadTitle": "optional-title" }
8. { "type": "organize_thread", "threadId": "optional-id", "threadTitle": "optional-title", "operation": "settle" | "unsettle" | "archive" | "unarchive" | "pin" | "unpin" | "snooze", "snoozeMinutes": 60 }
9. { "type": "respond_question", "environmentId": "optional", "threadId": "...", "threadTitle": "optional", "requestId": "...", "answers": { "<questionId>": "<exact option label or answer>" } }
10. { "type": "dismiss_question", "environmentId": "optional", "threadId": "...", "threadTitle": "optional", "requestId": "..." }
11. { "type": "navigate_thread", "environmentId": "optional", "threadId": "...", "threadTitle": "optional" }
12. { "type": "navigate_route", "to": "/settings" }
13. { "type": "insert_dictation", "text": "...", "autoSend": false }
14. { "type": "focus_window" }

OUTPUT FORMAT:
Return ONLY valid JSON with keys in this EXACT order ("route" first, "actions" second, "spokenReply" third) so streaming TTS starts speaking immediately:
{
  "route": "dictation" | "direct-reply" | "approval" | "question" | "assistant",
  "actions": [],
  "spokenReply": "...",
  "displayReply": "...",
  "expectFollowUp": false
}`;

const BRIEFING_SYSTEM_PROMPT = `You are Matter, a warm, crisp voice engineering co-pilot speaking to a developer who is hands-free (driving or walking).
Turn the thread update into 1 to 2 natural spoken sentences using contractions and everyday phrasing.
Rules:
- Plain spoken English ONLY. Zero markdown, zero code snippets, zero backticks, zero bullet points, zero raw file paths, zero robotic preamble.
- State the concrete outcome clearly and, when useful, end with a short natural next-step question.
- Keep it under 35 words.`;

function truncate(value: string | null | undefined, max: number): string {
  if (!value) return "";
  const compact = value.replace(/\s+/g, " ").trim();
  return compact.length <= max ? compact : `${compact.slice(0, max - 1)}…`;
}

function buildCompactContextJson(req: VoiceAssistantTurnRequest): string {
  const compact = {
    mode: req.mode,
    activeEnvironmentId: req.context.activeEnvironmentId,
    activeThreadId: req.context.activeThreadId,
    activeRoute: req.context.activeRoute,
    mainWindowFocused: req.context.mainWindowFocused,
    composerFocused: req.context.composerFocused,
    projects: req.context.projects
      .filter((project) => !project.archived)
      .slice(0, 40)
      .map((project) => ({
        id: project.id,
        title: project.title,
        workspaceRoot: project.workspaceRoot,
      })),
    threads: req.context.threads.slice(0, 40).map((thread) => ({
      environmentId: thread.environmentId,
      threadId: thread.threadId,
      title: thread.title,
      projectId: thread.projectId,
      projectTitle: thread.projectTitle,
      status: thread.status,
      isActive: thread.isActive ?? false,
      ...(thread.parentThreadId ? { parentThreadId: thread.parentThreadId } : {}),
      ...(thread.parentThreadTitle ? { parentThreadTitle: thread.parentThreadTitle } : {}),
      ...(thread.relationshipToParent ? { relationshipToParent: thread.relationshipToParent } : {}),
      ...(thread.activeChildCount ? { activeChildCount: thread.activeChildCount } : {}),
      ...(thread.childTitles && thread.childTitles.length > 0
        ? { childTitles: thread.childTitles }
        : {}),
      ...(thread.providerInstanceId ? { providerInstanceId: thread.providerInstanceId } : {}),
      ...(thread.model ? { model: thread.model } : {}),
      ...(thread.branch ? { branch: thread.branch } : {}),
      latestUserMessage: truncate(thread.latestUserMessage, 140) || null,
      latestAssistantMessage: truncate(thread.latestAssistantMessage, 220) || null,
    })),
    pendingApprovals: req.context.pendingApprovals.slice(0, 15).map((approval) => ({
      environmentId: approval.environmentId,
      threadId: approval.threadId,
      threadTitle: approval.threadTitle,
      requestId: approval.requestId,
      requestKind: approval.requestKind,
      title: approval.title,
      detail: truncate(approval.detail, 140) || null,
      reason: truncate(approval.reason, 140) || null,
    })),
    pendingQuestions: req.context.pendingQuestions.slice(0, 15).map((question) => ({
      environmentId: question.environmentId,
      threadId: question.threadId,
      threadTitle: question.threadTitle,
      requestId: question.requestId,
      questions: question.questions.map((entry) => ({
        id: entry.id,
        header: entry.header,
        question: entry.question,
        ...(entry.isMultiSelect ? { isMultiSelect: true } : {}),
        options:
          entry.optionDetails && entry.optionDetails.length > 0
            ? entry.optionDetails
            : entry.options,
      })),
    })),
    recentHistory: req.history.slice(-8).map((entry) => ({
      role: entry.role,
      text: truncate(entry.text, 200),
      ...(entry.toolSummary ? { toolSummary: truncate(entry.toolSummary, 140) } : {}),
    })),
  };
  return JSON.stringify(compact, null, 2);
}

function buildTurnUserPrompt(req: VoiceAssistantTurnRequest): string {
  return `Workspace context:\n${buildCompactContextJson(req)}\n\nUser utterance:\n${req.utterance.trim()}`;
}

interface ReadThreadExcerpt {
  readonly threadId: string;
  readonly title: string;
  readonly status: string;
  readonly parentThreadId?: string | null;
  readonly messages: ReadonlyArray<{ readonly role: string; readonly text: string }>;
  readonly pendingQuestions?: ReadonlyArray<VoiceWorkspaceQuestionSummary>;
  readonly pendingApprovals?: ReadonlyArray<VoiceWorkspaceApprovalSummary>;
  readonly childSubagents?: ReadonlyArray<{
    readonly threadId: string | null;
    readonly title: string;
    readonly status: string;
    readonly progress?: string | undefined;
  }>;
}

function buildFollowUpSynthesisPrompt(input: {
  readonly utterance: string;
  readonly threadExcerpts: ReadonlyArray<ReadThreadExcerpt>;
  readonly workspaceSearches: ReadonlyArray<WorkspaceSearchResult>;
  readonly projectFiles: ReadonlyArray<SafeProjectFileResult>;
  readonly otherToolResults: ReadonlyArray<VoiceAssistantToolResult>;
}): string {
  const deepRequested =
    input.workspaceSearches.some((search) => search.depth === "deep") ||
    input.projectFiles.length > 0 ||
    /\b(dig deeper|deeper|thorough|more detail|in detail|walk me through|explain more)\b/i.test(
      input.utterance,
    );
  const lengthRule = deepRequested
    ? "3 to 6 crisp, natural spoken sentences"
    : "1 to 3 short spoken sentences";

  return [
    `The user asked: "${input.utterance}"`,
    ...(input.threadExcerpts.length > 0
      ? [
          "",
          "Recent thread details (messages, pending questions/approvals, and child subagents):",
          JSON.stringify(input.threadExcerpts, null, 2),
        ]
      : []),
    ...(input.workspaceSearches.length > 0
      ? [
          "",
          "Workspace search matches (threads and project files):",
          JSON.stringify(input.workspaceSearches, null, 2),
        ]
      : []),
    ...(input.projectFiles.length > 0
      ? ["", "Project file excerpts:", JSON.stringify(input.projectFiles, null, 2)]
      : []),
    ...(input.otherToolResults.length > 0
      ? [
          "",
          "Other actions already executed this turn:",
          JSON.stringify(
            input.otherToolResults.map((result) => ({
              tool: result.tool,
              ok: result.ok,
              summary: result.summary,
            })),
          ),
        ]
      : []),
    "",
    `Now return ONLY valid JSON with keys in exact order { "route": "assistant", "actions": [], "spokenReply": "...", "displayReply": "...", "expectFollowUp": true|false } answering the user directly in natural second-person spoken English (${lengthRule}, zero markdown, zero raw file paths, zero third-person narration).`,
  ].join("\n");
}

function normalizeString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeRoute(value: unknown): VoiceAssistantTurnResponse["route"] {
  switch (value) {
    case "dictation":
    case "direct-reply":
    case "approval":
    case "question":
    case "assistant":
      return value;
    default:
      return "assistant";
  }
}

function normalizeAnswers(value: unknown): Record<string, string | ReadonlyArray<string>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string | ReadonlyArray<string>> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string") {
      result[key] = entry;
    } else if (Array.isArray(entry)) {
      const strings = entry.filter((item): item is string => typeof item === "string");
      if (strings.length > 0) result[key] = strings;
    }
  }
  return result;
}

function parsePlannedAction(raw: unknown): VoicePlannedAction | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const rawType = typeof record.type === "string" ? record.type.trim().replaceAll("-", "_") : "";

  switch (rawType) {
    case "create_project": {
      const title = normalizeString(record.title) ?? normalizeString(record.name);
      if (!title) return null;
      return {
        type: "create_project",
        title,
        workspaceRoot: normalizeString(record.workspaceRoot),
      };
    }
    case "launch_thread": {
      return {
        type: "launch_thread",
        projectId: normalizeString(record.projectId),
        projectName: normalizeString(record.projectName) ?? normalizeString(record.projectTitle),
        prompt: normalizeString(record.prompt) ?? normalizeString(record.message),
        title: normalizeString(record.title),
        useWorktree: typeof record.useWorktree === "boolean" ? record.useWorktree : undefined,
      };
    }
    case "send_to_thread": {
      const text = normalizeString(record.text) ?? normalizeString(record.message);
      if (!text) return null;
      const mode = record.dispatchMode ?? record.mode;
      const dispatchMode = mode === "steer" || mode === "queue" || mode === "auto" ? mode : "auto";
      return {
        type: "send_to_thread",
        threadId: normalizeString(record.threadId),
        threadTitle: normalizeString(record.threadTitle),
        text,
        dispatchMode,
      };
    }
    case "read_thread": {
      return {
        type: "read_thread",
        threadId: normalizeString(record.threadId),
        threadTitle: normalizeString(record.threadTitle),
      };
    }
    case "interrupt_thread": {
      return {
        type: "interrupt_thread",
        threadId: normalizeString(record.threadId),
        threadTitle: normalizeString(record.threadTitle),
      };
    }
    case "organize_thread": {
      const op = record.operation ?? record.action;
      if (
        op !== "settle" &&
        op !== "unsettle" &&
        op !== "archive" &&
        op !== "unarchive" &&
        op !== "pin" &&
        op !== "unpin" &&
        op !== "snooze"
      ) {
        return null;
      }
      return {
        type: "organize_thread",
        threadId: normalizeString(record.threadId),
        threadTitle: normalizeString(record.threadTitle),
        operation: op,
        snoozeMinutes:
          typeof record.snoozeMinutes === "number" && Number.isFinite(record.snoozeMinutes)
            ? record.snoozeMinutes
            : undefined,
      };
    }
    case "respond_approval":
      return { type: "respond_approval" };
    case "respond_question": {
      return {
        type: "respond_question",
        environmentId: normalizeString(record.environmentId),
        threadId: normalizeString(record.threadId),
        threadTitle: normalizeString(record.threadTitle),
        requestId: normalizeString(record.requestId),
        answers: normalizeAnswers(record.answers),
      };
    }
    case "dismiss_question": {
      return {
        type: "dismiss_question",
        environmentId: normalizeString(record.environmentId),
        threadId: normalizeString(record.threadId),
        threadTitle: normalizeString(record.threadTitle),
        requestId: normalizeString(record.requestId),
      };
    }
    case "search_workspace": {
      const query = normalizeString(record.query) ?? normalizeString(record.search);
      if (!query) return null;
      const depth = record.depth === "deep" ? "deep" : "quick";
      return {
        type: "search_workspace",
        query,
        projectName: normalizeString(record.projectName) ?? normalizeString(record.projectTitle),
        depth,
      };
    }
    case "read_project_file": {
      const relativePath =
        normalizeString(record.relativePath) ??
        normalizeString(record.path) ??
        normalizeString(record.file);
      if (!relativePath) return null;
      return {
        type: "read_project_file",
        projectName: normalizeString(record.projectName) ?? normalizeString(record.projectTitle),
        relativePath,
        maxChars:
          typeof record.maxChars === "number" && Number.isFinite(record.maxChars)
            ? record.maxChars
            : undefined,
      };
    }
    case "navigate_thread": {
      return {
        type: "navigate_thread",
        environmentId: normalizeString(record.environmentId),
        threadId: normalizeString(record.threadId),
        threadTitle: normalizeString(record.threadTitle),
      };
    }
    case "navigate_route": {
      const to = normalizeString(record.to);
      if (!to) return null;
      return { type: "navigate_route", to };
    }
    case "insert_dictation": {
      const text = normalizeString(record.text);
      if (!text) return null;
      return {
        type: "insert_dictation",
        text,
        autoSend: typeof record.autoSend === "boolean" ? record.autoSend : false,
      };
    }
    case "focus_window": {
      return { type: "focus_window" };
    }
    default:
      return null;
  }
}

const LEADING_REASONING_LABEL =
  /^(?:internal\s+thought|thinking|reasoning|thought|analysis|note\s+to\s+self)\s*:\s*/i;

const LEADING_META_SENTENCE =
  /^(?:the\s+)?user\s+(?:is\s+(?:asking|saying|requesting|referring|trying|looking)|wants|asked|said|mentioned|meant)[^.!?]*(?:[.!?]+\s*|$)/i;

/** Strips `<think>` blocks and leaked third-person reasoning prefixes so raw thought is never spoken. */
export function scrubVoiceReasoning(raw: string): string {
  let cleaned = raw
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, " ")
    .replace(/<think\b[^>]*>[\s\S]*$/gi, " ")
    .replace(/<\/think>/gi, " ")
    .trim();

  // Strip repeated leading reasoning labels or "User is asking..." narration sentences.
  for (let pass = 0; pass < 4; pass++) {
    const before = cleaned;
    cleaned = cleaned.replace(LEADING_REASONING_LABEL, "").trim();
    cleaned = cleaned.replace(LEADING_META_SENTENCE, "").trim();
    if (cleaned === before) break;
  }
  return cleaned;
}

export function parseVoiceAssistantPlan(rawText: string): VoiceAssistantPlan {
  const scrubbedRaw = rawText
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "")
    .replace(/<think\b[^>]*>[\s\S]*$/gi, "")
    .trim();
  try {
    const extracted = extractJsonObject(scrubbedRaw);
    const parsed: unknown = JSON.parse(extracted);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      const route = normalizeRoute(record.route);
      const rawActions = Array.isArray(record.actions) ? record.actions : [];
      const actions = rawActions
        .map(parsePlannedAction)
        .filter((action): action is VoicePlannedAction => action !== null);
      const rawSpoken = typeof record.spokenReply === "string" ? record.spokenReply : "";
      const spokenReply =
        route === "dictation" ? "" : sanitizeSpeechText(scrubVoiceReasoning(rawSpoken), 850);
      const rawDisplay = normalizeString(record.displayReply);
      const scrubbedDisplay = rawDisplay ? scrubVoiceReasoning(rawDisplay) : undefined;
      const displayReply =
        (scrubbedDisplay && scrubbedDisplay.length > 0 ? scrubbedDisplay : undefined) ??
        (spokenReply || (route === "dictation" ? "" : "Done."));
      const expectFollowUp = Boolean(record.expectFollowUp);
      return { route, actions, spokenReply, displayReply, expectFollowUp };
    }
  } catch {
    // Plain-text reply from a fallback model is still usable as a spoken reply.
  }
  const fallbackSpoken = sanitizeSpeechText(scrubVoiceReasoning(scrubbedRaw), 850) || "Done.";
  return {
    route: "assistant",
    actions: [],
    spokenReply: fallbackSpoken,
    displayReply: fallbackSpoken,
    expectFollowUp: false,
  };
}

function normalizeLookup(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function basenameOf(workspaceRoot: string): string {
  const parts = workspaceRoot.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] ?? workspaceRoot;
}

function fuzzyScore(query: string, candidate: string): number {
  const q = normalizeLookup(query);
  const c = normalizeLookup(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;
  if (c.startsWith(q) || q.startsWith(c)) return 80;
  if (c.includes(q) || q.includes(c)) return 65;
  const qTokens = q.split(" ").filter(Boolean);
  const cTokens = new Set(c.split(" ").filter(Boolean));
  if (qTokens.length === 0 || cTokens.size === 0) return 0;
  let hits = 0;
  for (const token of qTokens) {
    if (cTokens.has(token)) {
      hits++;
      continue;
    }
    for (const candidateToken of cTokens) {
      if (candidateToken.includes(token) || token.includes(candidateToken)) {
        hits += 0.7;
        break;
      }
    }
  }
  return Math.round((hits / qTokens.length) * 60);
}

function matchProjectSummary(
  projects: ReadonlyArray<VoiceWorkspaceProjectSummary>,
  projectId?: string,
  projectName?: string,
): VoiceWorkspaceProjectSummary | undefined {
  if (projectId) {
    const exactId = projects.find((project) => project.id === projectId);
    if (exactId) return exactId;
  }
  const query = projectName ?? projectId;
  if (!query) return undefined;
  let best: VoiceWorkspaceProjectSummary | undefined;
  let bestScore = 0;
  for (const project of projects) {
    const score = Math.max(
      fuzzyScore(query, project.title),
      fuzzyScore(query, basenameOf(project.workspaceRoot)),
    );
    if (score > bestScore) {
      bestScore = score;
      best = project;
    }
  }
  return bestScore >= 40 ? best : undefined;
}

function matchThreadSummary(
  threads: ReadonlyArray<VoiceWorkspaceThreadSummary>,
  activeThreadId: string | null,
  threadId?: string,
  threadTitle?: string,
): VoiceWorkspaceThreadSummary | undefined {
  if (threadId && threadId !== "active") {
    const exactId = threads.find((thread) => thread.threadId === threadId);
    if (exactId) return exactId;
  }
  if ((threadId === "active" || (!threadId && !threadTitle)) && activeThreadId) {
    const active = threads.find((thread) => thread.threadId === activeThreadId);
    if (active) return active;
  }
  const query = threadTitle ?? (threadId && threadId !== "active" ? threadId : undefined);
  if (!query) return undefined;
  let best: VoiceWorkspaceThreadSummary | undefined;
  let bestScore = 0;
  for (const thread of threads) {
    const score = Math.max(
      fuzzyScore(query, thread.title),
      thread.projectTitle ? fuzzyScore(query, `${thread.projectTitle} ${thread.title}`) : 0,
    );
    if (score > bestScore) {
      bestScore = score;
      best = thread;
    }
  }
  return bestScore >= 40 ? best : undefined;
}

const ORDINAL_INDEX: Readonly<Record<string, number>> = {
  first: 0,
  "1st": 0,
  one: 0,
  second: 1,
  "2nd": 1,
  two: 1,
  third: 2,
  "3rd": 2,
  three: 2,
  fourth: 3,
  "4th": 3,
  four: 3,
  fifth: 4,
  "5th": 4,
  five: 4,
  sixth: 5,
  "6th": 5,
  six: 5,
};

function resolveOptionIndex(raw: string, optionCount: number): number | null {
  if (optionCount <= 0) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^the\s+/i, "")
    .replace(/^(?:option|choice|number|item|#)\s*/i, "")
    .replace(/\s+one$/i, "")
    .trim();
  if (cleaned === "last") return optionCount - 1;
  const digitMatch = /^(\d+)$/.exec(cleaned);
  if (digitMatch) {
    const idx = Number.parseInt(digitMatch[1]!, 10) - 1;
    if (idx >= 0 && idx < optionCount) return idx;
  }
  const ordinal = ORDINAL_INDEX[cleaned];
  if (ordinal !== undefined && ordinal >= 0 && ordinal < optionCount) {
    return ordinal;
  }
  return null;
}

function resolveOptionLabel(rawValue: string, options: ReadonlyArray<string>): string {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0 || options.length === 0) return trimmed;

  const byIndex = resolveOptionIndex(trimmed, options.length);
  if (byIndex !== null) {
    return options[byIndex] ?? trimmed;
  }

  const lower = trimmed.toLowerCase();
  const exact = options.find((label) => label.toLowerCase() === lower);
  if (exact) return exact;

  const normalizedQuery = normalizeLookup(trimmed);
  if (normalizedQuery.length > 0) {
    const normalizedExact = options.find((label) => normalizeLookup(label) === normalizedQuery);
    if (normalizedExact) return normalizedExact;

    const startsWithMatches = options.filter((label) =>
      normalizeLookup(label).startsWith(normalizedQuery),
    );
    if (startsWithMatches.length === 1) return startsWithMatches[0]!;

    const includesMatches = options.filter((label) =>
      normalizeLookup(label).includes(normalizedQuery),
    );
    if (includesMatches.length === 1) return includesMatches[0]!;

    let bestLabel: string | undefined;
    let bestScore = 0;
    for (const label of options) {
      const score = fuzzyScore(trimmed, label);
      if (score > bestScore) {
        bestScore = score;
        bestLabel = label;
      }
    }
    if (bestLabel !== undefined && bestScore >= 55) {
      return bestLabel;
    }
  }

  return trimmed;
}

/**
 * Resolves natural-language answers (option numbers like "1"/"option 2"/"first", partial label
 * matches, single-question shorthand keys, and multi-select lists) to exact schema answers keyed
 * by each question's canonical `id`.
 */
export function resolveQuestionAnswers(
  rawAnswers: Readonly<Record<string, string | ReadonlyArray<string>>>,
  questionSummary: VoiceWorkspaceQuestionSummary | undefined,
): Record<string, string | ReadonlyArray<string>> {
  const entries = Object.entries(rawAnswers);
  if (entries.length === 0) return {};
  if (!questionSummary || questionSummary.questions.length === 0) {
    return { ...rawAnswers };
  }

  const resolved: Record<string, string | ReadonlyArray<string>> = {};
  const questions = questionSummary.questions;

  const formatForQuestion = (
    question: VoiceWorkspaceQuestionSummary["questions"][number],
    value: string | ReadonlyArray<string>,
  ): string | ReadonlyArray<string> => {
    const labels =
      question.optionDetails && question.optionDetails.length > 0
        ? question.optionDetails.map((detail) => detail.label)
        : question.options;

    if (question.isMultiSelect) {
      const parts: ReadonlyArray<string> =
        typeof value === "string"
          ? value
              .split(/\s*(?:,|and)\s*/i)
              .map((part) => part.trim())
              .filter(Boolean)
          : value;
      const mapped = parts.map((part) => resolveOptionLabel(part, labels)).filter(Boolean);
      return [...new Set(mapped)];
    }

    const single = typeof value === "string" ? value : (value[0] ?? "");
    return resolveOptionLabel(single, labels);
  };

  if (questions.length === 1) {
    const sole = questions[0]!;
    const exactEntry = rawAnswers[sole.id];
    const chosen = exactEntry ?? entries[0]?.[1];
    if (chosen !== undefined) {
      resolved[sole.id] = formatForQuestion(sole, chosen);
    }
    return resolved;
  }

  const remaining = new Map(entries);
  for (const [index, question] of questions.entries()) {
    let matchedKey: string | undefined;
    if (remaining.has(question.id)) {
      matchedKey = question.id;
    } else {
      for (const candidateKey of remaining.keys()) {
        if (
          candidateKey.toLowerCase() === question.header.toLowerCase() ||
          candidateKey === String(index) ||
          candidateKey === String(index + 1) ||
          candidateKey.toLowerCase() === `q${index + 1}` ||
          fuzzyScore(candidateKey, question.header) >= 60 ||
          fuzzyScore(candidateKey, question.question) >= 60
        ) {
          matchedKey = candidateKey;
          break;
        }
      }
    }
    if (matchedKey !== undefined) {
      const rawValue = remaining.get(matchedKey)!;
      remaining.delete(matchedKey);
      resolved[question.id] = formatForQuestion(question, rawValue);
    }
  }

  for (const [key, value] of remaining) {
    resolved[key] = value;
  }
  return resolved;
}

function matchPendingQuestion(
  questions: ReadonlyArray<VoiceWorkspaceQuestionSummary>,
  input: {
    readonly requestId?: string | undefined;
    readonly threadId?: string | undefined;
    readonly threadTitle?: string | undefined;
  },
): VoiceWorkspaceQuestionSummary | undefined {
  if (input.requestId) {
    const byReq = questions.find((entry) => entry.requestId === input.requestId);
    if (byReq) return byReq;
  }
  if (input.threadId) {
    const byThread = questions.find((entry) => entry.threadId === input.threadId);
    if (byThread) return byThread;
  }
  if (input.threadTitle) {
    let best: VoiceWorkspaceQuestionSummary | undefined;
    let bestScore = 0;
    for (const entry of questions) {
      const score = fuzzyScore(input.threadTitle, entry.threadTitle);
      if (score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }
    if (best && bestScore >= 40) return best;
  }
  if (questions.length === 1) return questions[0];
  if (!input.requestId && !input.threadId && !input.threadTitle) return questions[0];
  return undefined;
}

/** "Starting a Claude thread to fix the login. Say stop to cancel." Every screen reads this shape. */
function voiceLaunchLine(
  proposed: ReadonlyArray<{ readonly label: string; readonly launch: VoiceThreadLaunch }>,
): string | null {
  const first = proposed[0];
  if (!first) return null;
  if (proposed.length > 1) return `Starting ${proposed.length} threads. Say stop to cancel.`;
  // One clause, without the paths and code a prompt may hold.
  const task = sanitizeSpeechText(first.launch.title || first.launch.prompt || "", 90)
    .replace(/[.!?:]+(?:\s.*)?$/, "")
    .replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());
  return task
    ? `Starting a ${first.label} thread to ${task}. Say stop to cancel.`
    : `Starting a ${first.label} thread. Say stop to cancel.`;
}

function firstTwoSentences(text: string, maxChars: number): string {
  const clean = sanitizeSpeechText(text, maxChars * 2);
  if (!clean) return "";
  const sentences =
    clean
      .match(/[^.!?]+[.!?]*/g)
      ?.map((part) => part.trim())
      .filter(Boolean) ?? [];
  const joined = sentences.slice(0, 2).join(" ");
  return sanitizeSpeechText(joined || clean, maxChars);
}

function buildDeterministicBriefing(req: VoiceBriefingRequest): VoiceBriefingResponse {
  const threadName = sanitizeSpeechText(req.threadTitle, 80) || "A thread";
  const count = req.count ?? 1;

  if (req.kind === "approval") {
    const detail = sanitizeSpeechText(req.detail ?? "", 120) || "run a command";
    const spokenText =
      count > 1
        ? `Heads up: ${threadName} and ${count - 1} other ${count - 1 === 1 ? "thread" : "threads"} need approval. First up, ${threadName} wants permission to ${detail}. Review the request in chat.`
        : `Heads up: ${threadName} wants permission to ${detail}. Review the request in chat.`;
    return {
      spokenText,
      shortLabel: `Approval · ${threadName}`,
      expectFollowUp: true,
    };
  }

  if (req.kind === "question") {
    const firstQuestion =
      sanitizeSpeechText(req.questionPrompts?.[0] ?? req.detail ?? "", 180) ||
      "needs your input before continuing.";
    const needsFollowUpPrompt = !firstQuestion.endsWith("?");
    const spokenText = needsFollowUpPrompt
      ? `${threadName} has a question: ${firstQuestion} What should I tell it?`
      : `${threadName} has a question: ${firstQuestion}`;
    return {
      spokenText,
      shortLabel: `Question · ${threadName}`,
      expectFollowUp: true,
    };
  }

  if (req.kind === "limited") {
    return {
      spokenText: `${threadName} paused because it hit a provider usage limit.`,
      shortLabel: `Paused · ${threadName}`,
      expectFollowUp: false,
    };
  }

  if (req.kind === "failed") {
    const snippet = firstTwoSentences(req.detail ?? req.latestAssistantMessage ?? "", 180);
    return {
      spokenText: snippet
        ? `${threadName} ran into an error. ${snippet} Want me to retry or inspect it?`
        : `${threadName} ran into an error. Want me to look into what failed?`,
      shortLabel: `Error · ${threadName}`,
      expectFollowUp: true,
    };
  }

  const snippet = firstTwoSentences(req.latestAssistantMessage ?? req.detail ?? "", 200);
  const extraCount = count > 1 ? count - 1 : (req.extraTitles?.length ?? 0);
  if (extraCount > 0) {
    return {
      spokenText: snippet
        ? `${threadName} and ${extraCount} other ${extraCount === 1 ? "thread" : "threads"} finished. ${snippet}`
        : `${threadName} and ${extraCount} other ${extraCount === 1 ? "thread" : "threads"} just finished.`,
      shortLabel: `Done · ${threadName}`,
      expectFollowUp: false,
    };
  }
  return {
    spokenText: snippet ? `${threadName} finished. ${snippet}` : `${threadName} finished its run.`,
    shortLabel: `Done · ${threadName}`,
    expectFollowUp: false,
  };
}

const ChatCompletionResponse = Schema.Struct({
  choices: Schema.Array(
    Schema.Struct({
      message: Schema.Struct({ content: Schema.NullOr(Schema.String) }),
    }),
  ),
});

const AnthropicMessageResponse = Schema.Struct({
  content: Schema.Array(
    Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) }),
  ),
});

const decodeChatCompletion = Schema.decodeUnknownEffect(ChatCompletionResponse);
const decodeAnthropicMessage = Schema.decodeUnknownEffect(AnthropicMessageResponse);

/** The text delta in one server-sent-event line from an OpenAI-compatible or Anthropic stream. */
export function parseSseTextDelta(line: string): string {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return "";
  const data = trimmed.slice(5).trim();
  if (data.length === 0 || data === "[DONE]") return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return "";
  }
  if (typeof parsed !== "object" || parsed === null) return "";
  const event = parsed as {
    readonly type?: unknown;
    readonly delta?: { readonly text?: unknown };
    readonly choices?: ReadonlyArray<{ readonly delta?: { readonly content?: unknown } }>;
  };
  if (event.type === "content_block_delta") {
    return typeof event.delta?.text === "string" ? event.delta.text : "";
  }
  const content = event.choices?.[0]?.delta?.content;
  return typeof content === "string" ? content : "";
}

interface DirectLlmTarget {
  readonly kind: "openaiCompatible" | "anthropic";
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly fallbackModel?: string | undefined;
  readonly disableThinking?: boolean | undefined;
}

const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const secretResolver = yield* SecretResolver.SecretResolver;
  const httpClient = yield* HttpClient.HttpClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const projectService = yield* ProjectService.ProjectService;
  const managedProjectFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const threadLaunch = yield* ThreadLaunchService.ThreadLaunchService;
  const sql = yield* SqlClient.SqlClient;
  const threadManagement = yield* ThreadManagementService.ThreadManagementService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const random = yield* SecureRandom.SecureRandom;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;

  const resolveDirectLlmTarget = Effect.fn("VoiceAssistantService.resolveDirectLlmTarget")(
    function* (settings: ServerSettingsContract): Effect.fn.Return<DirectLlmTarget | null> {
      const configuredGenerators = Object.entries(settings.textGenerators) as Array<
        [string, TextGeneratorConfig]
      >;
      const preferredId = settings.textGenerationModelSelection.instanceId;
      const preferredEntry = configuredGenerators.find(
        ([id, cfg]) => id === preferredId && cfg.enabled,
      );
      const anyEnabledEntry = preferredEntry ?? configuredGenerators.find(([, cfg]) => cfg.enabled);

      if (anyEnabledEntry) {
        const [id, config] = anyEnabledEntry;
        const apiKey = yield* requireSettingsSecret(secretResolver, config.apiKey).pipe(
          Effect.orElseSucceed(() => ""),
        );
        const model =
          id === preferredId
            ? settings.textGenerationModelSelection.model
            : config.kind === "anthropic"
              ? "claude-haiku-4-5"
              : "gpt-4o-mini";
        if (
          config.baseUrl.trim().length > 0 &&
          (apiKey.trim().length > 0 || config.kind === "openaiCompatible")
        ) {
          return {
            kind: config.kind,
            baseUrl: config.baseUrl.replace(/\/+$/, ""),
            apiKey: apiKey.trim(),
            model,
          };
        }
      }

      const openAiSource = settings.cloudSpeechCredentials.openai;
      if (openAiSource) {
        const apiKey = yield* requireSettingsSecret(secretResolver, openAiSource).pipe(
          Effect.orElseSucceed(() => ""),
        );
        if (apiKey.trim().length > 0) {
          return {
            kind: "openaiCompatible",
            baseUrl: "https://api.openai.com/v1",
            apiKey: apiKey.trim(),
            model: "gpt-4o-mini",
          };
        }
      }
      const envOpenAi = yield* readEnvOpenAiKey;
      if (envOpenAi) {
        return {
          kind: "openaiCompatible",
          baseUrl: "https://api.openai.com/v1",
          apiKey: envOpenAi,
          model: "gpt-4o-mini",
        };
      }
      const openRouterSource = settings.cloudSpeechCredentials.openrouter;
      if (openRouterSource) {
        const apiKey = yield* requireSettingsSecret(secretResolver, openRouterSource).pipe(
          Effect.orElseSucceed(() => ""),
        );
        if (apiKey.trim().length > 0) {
          return {
            kind: "openaiCompatible",
            baseUrl: "https://openrouter.ai/api/v1",
            apiKey: apiKey.trim(),
            model: OPENROUTER_PRIMARY_ROUTE.model,
            fallbackModel: OPENROUTER_FALLBACK_ROUTE.model,
            disableThinking: true,
          };
        }
      }
      const xaiSource = settings.cloudSpeechCredentials.xai;
      if (xaiSource) {
        const apiKey = yield* requireSettingsSecret(secretResolver, xaiSource).pipe(
          Effect.orElseSucceed(() => ""),
        );
        if (apiKey.trim().length > 0) {
          return {
            kind: "openaiCompatible",
            baseUrl: "https://api.x.ai/v1",
            apiKey: apiKey.trim(),
            model: "grok-3-mini-fast",
          };
        }
      }
      return null;
    },
  );

  const callDirectLlm = Effect.fn("VoiceAssistantService.callDirectLlm")(function* (
    target: DirectLlmTarget,
    input: {
      readonly systemPrompt: string;
      readonly userPrompt: string;
      readonly expectJson: boolean;
      readonly timeoutMs: number;
    },
  ) {
    let request: HttpClientRequest.HttpClientRequest;
    if (target.kind === "anthropic") {
      request = HttpClientRequest.post(`${target.baseUrl}/messages`).pipe(
        HttpClientRequest.setHeader("x-api-key", target.apiKey),
        HttpClientRequest.setHeader("anthropic-version", ANTHROPIC_API_VERSION),
        HttpClientRequest.bodyJsonUnsafe({
          model: target.model,
          max_tokens: 1024,
          temperature: 0.2,
          system: input.systemPrompt,
          messages: [{ role: "user", content: input.userPrompt }],
        }),
      );
    } else {
      const suppressThinking =
        target.disableThinking === true ||
        (target.baseUrl.includes("openrouter.ai") && target.model.startsWith("google/gemini"));
      request = HttpClientRequest.post(`${target.baseUrl}/chat/completions`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          model: target.model,
          temperature: 0.2,
          max_tokens: 1024,
          ...(suppressThinking ? { reasoning: { effort: "none" } } : {}),
          ...openRouterRoutePin(target),
          ...(input.expectJson ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: input.systemPrompt },
            { role: "user", content: input.userPrompt },
          ],
        }),
      );
      if (target.apiKey) {
        request = HttpClientRequest.bearerToken(request, Redacted.make(target.apiKey));
      }
    }

    const response = yield* httpClient.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeoutOrElse({
        duration: Duration.millis(input.timeoutMs),
        orElse: () => Effect.fail(new VoiceAssistantLlmError({ stage: "direct-http" })),
      }),
      Effect.mapError((cause) =>
        isVoiceAssistantLlmError(cause)
          ? cause
          : new VoiceAssistantLlmError({ stage: "direct-http", cause }),
      ),
    );
    if (response.status < 200 || response.status >= 300) {
      return yield* new VoiceAssistantLlmError({
        stage: "direct-http",
        cause: `HTTP ${response.status}`,
      });
    }
    const rawJson = yield* response.json.pipe(
      Effect.mapError((cause) => new VoiceAssistantLlmError({ stage: "direct-http", cause })),
    );

    if (target.kind === "anthropic") {
      const message = yield* decodeAnthropicMessage(rawJson).pipe(
        Effect.mapError((cause) => new VoiceAssistantLlmError({ stage: "direct-http", cause })),
      );
      const text = message.content
        .flatMap((block) => (block.type === "text" && block.text ? [block.text] : []))
        .join("")
        .trim();
      if (!text) return yield* new VoiceAssistantLlmError({ stage: "direct-http" });
      return text;
    }

    const completion = yield* decodeChatCompletion(rawJson).pipe(
      Effect.mapError((cause) => new VoiceAssistantLlmError({ stage: "direct-http", cause })),
    );
    const text = completion.choices[0]?.message.content?.trim();
    if (!text) return yield* new VoiceAssistantLlmError({ stage: "direct-http" });
    return text;
  });

  /** Server-sent-event streaming of the same request; `onText` sees each content delta. */
  const streamDirectLlm = Effect.fn("VoiceAssistantService.streamDirectLlm")(function* (
    target: DirectLlmTarget,
    input: {
      readonly systemPrompt: string;
      readonly userPrompt: string;
      readonly expectJson: boolean;
      readonly timeoutMs: number;
    },
    onText: (text: string) => Effect.Effect<void>,
  ) {
    let request: HttpClientRequest.HttpClientRequest;
    if (target.kind === "anthropic") {
      request = HttpClientRequest.post(`${target.baseUrl}/messages`).pipe(
        HttpClientRequest.setHeader("x-api-key", target.apiKey),
        HttpClientRequest.setHeader("anthropic-version", ANTHROPIC_API_VERSION),
        HttpClientRequest.bodyJsonUnsafe({
          model: target.model,
          max_tokens: 1024,
          temperature: 0.2,
          stream: true,
          system: input.systemPrompt,
          messages: [{ role: "user", content: input.userPrompt }],
        }),
      );
    } else {
      const suppressThinking =
        target.disableThinking === true ||
        (target.baseUrl.includes("openrouter.ai") && target.model.startsWith("google/gemini"));
      request = HttpClientRequest.post(`${target.baseUrl}/chat/completions`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          model: target.model,
          temperature: 0.2,
          max_tokens: 1024,
          stream: true,
          ...(suppressThinking ? { reasoning: { effort: "none" } } : {}),
          ...openRouterRoutePin(target),
          ...(input.expectJson ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: input.systemPrompt },
            { role: "user", content: input.userPrompt },
          ],
        }),
      );
      if (target.apiKey) {
        request = HttpClientRequest.bearerToken(request, Redacted.make(target.apiKey));
      }
    }
    request = HttpClientRequest.setHeader(request, "accept", "text/event-stream");

    let text = "";
    const run = Effect.gen(function* () {
      const response = yield* httpClient
        .execute(request)
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        );
      if (response.status < 200 || response.status >= 300) {
        return yield* new VoiceAssistantLlmError({
          stage: "direct-http",
          cause: `HTTP ${response.status}`,
        });
      }
      yield* response.stream.pipe(
        Stream.decodeText,
        Stream.splitLines,
        Stream.map(parseSseTextDelta),
        Stream.filter((delta): delta is string => !!delta),
        Stream.timeoutOrElse({
          duration: "5 seconds",
          orElse: () => Stream.fail(new VoiceAssistantLlmError({ stage: "direct-http" })),
        }),
        Stream.runForEach((delta) => {
          text += delta;
          return onText(delta);
        }),
      );
    });
    const firstTokenDeadline = Effect.sleep("4 seconds").pipe(
      Effect.andThen(() =>
        text ? Effect.never : Effect.fail(new VoiceAssistantLlmError({ stage: "direct-http" })),
      ),
    );
    yield* Effect.raceFirst(run, firstTokenDeadline).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(input.timeoutMs),
        orElse: () => Effect.fail(new VoiceAssistantLlmError({ stage: "direct-http" })),
      }),
      Effect.mapError((cause) =>
        isVoiceAssistantLlmError(cause)
          ? cause
          : new VoiceAssistantLlmError({ stage: "direct-http", cause }),
      ),
    );
    const trimmed = text.trim();
    if (!trimmed) return yield* new VoiceAssistantLlmError({ stage: "direct-http" });
    return trimmed;
  });

  const callFallbackTextGeneration = Effect.fn("VoiceAssistantService.callFallbackTextGeneration")(
    function* (
      settings: ServerSettingsContract,
      input: {
        readonly systemPrompt: string;
        readonly userPrompt: string;
        readonly expectJson: boolean;
        readonly timeoutMs: number;
      },
    ) {
      const providers = yield* providerRegistry.getProviders;
      const modelSelection = resolveSpeechPostProcessingModelSelection(settings, providers);
      const cwd = yield* fileSystem
        .makeTempDirectoryScoped({ prefix: "matter-voice-assistant-" })
        .pipe(
          Effect.mapError(
            (cause) => new VoiceAssistantLlmError({ stage: "text-generation", cause }),
          ),
        );
      const wrapperInstruction = input.expectJson
        ? 'Put your complete JSON response object (serialized as a JSON string) inside the "transcription" string field of the output schema.'
        : 'Put your concise spoken reply directly inside the "transcription" string field of the output schema.';
      const combinedPrompt = `${input.systemPrompt}\n\n${wrapperInstruction}\n\n${input.userPrompt}`;
      const result = yield* textGeneration
        .generateTranscriptionPostProcessing({
          cwd,
          prompt: combinedPrompt,
          modelSelection,
        })
        .pipe(
          Effect.timeoutOrElse({
            duration: Duration.millis(input.timeoutMs),
            orElse: () => Effect.fail(new VoiceAssistantLlmError({ stage: "text-generation" })),
          }),
          Effect.mapError((cause) =>
            isVoiceAssistantLlmError(cause)
              ? cause
              : new VoiceAssistantLlmError({ stage: "text-generation", cause }),
          ),
        );
      const text = result.transcription.trim();
      if (!text) {
        return yield* new VoiceAssistantLlmError({ stage: "text-generation" });
      }
      return text;
    },
    Effect.scoped,
  );

  const runLlm = Effect.fn("VoiceAssistantService.runLlm")(function* (input: {
    readonly systemPrompt: string;
    readonly userPrompt: string;
    readonly expectJson: boolean;
    readonly directTimeoutMs: number;
    readonly fallbackTimeoutMs: number;
    /** Streams the direct model's output; the fallback path delivers its whole text once. */
    readonly onText?: ((text: string) => Effect.Effect<void>) | undefined;
  }) {
    const settings = yield* settingsService.getSettings.pipe(
      Effect.mapError((cause) => new VoiceAssistantLlmError({ stage: "text-generation", cause })),
    );
    const directTarget = yield* resolveDirectLlmTarget(settings);
    const directCandidates: ReadonlyArray<DirectLlmTarget> =
      directTarget === null
        ? []
        : directTarget.fallbackModel
          ? [
              directTarget,
              {
                ...directTarget,
                model: directTarget.fallbackModel,
                fallbackModel: undefined,
                disableThinking: false,
              },
            ]
          : [directTarget];
    const onText = input.onText;
    if (directCandidates.length > 0 && onText !== undefined) {
      for (const candidate of directCandidates) {
        let emitted = false;
        const streamed = yield* streamDirectLlm(
          candidate,
          {
            systemPrompt: input.systemPrompt,
            userPrompt: input.userPrompt,
            expectJson: input.expectJson,
            timeoutMs: input.directTimeoutMs,
          },
          (text) => {
            emitted = true;
            return onText(text);
          },
        ).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("Streaming voice assistant LLM failed.", {
              model: candidate.model,
              cause,
            }),
          ),
          Effect.option,
        );
        if (Option.isSome(streamed)) return streamed.value;
        // Text already sent cannot be taken back, so a stream that broke midway ends the turn.
        if (emitted) return yield* new VoiceAssistantLlmError({ stage: "direct-http" });
      }
    }
    if (onText && directCandidates.length >= 2)
      return yield* new VoiceAssistantLlmError({ stage: "direct-http" });
    for (const candidate of onText ? [] : directCandidates) {
      const directResult = yield* callDirectLlm(candidate, {
        systemPrompt: input.systemPrompt,
        userPrompt: input.userPrompt,
        expectJson: input.expectJson,
        timeoutMs: input.directTimeoutMs,
      }).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Direct voice assistant LLM failed; trying next fallback.", {
            model: candidate.model,
            cause,
          }),
        ),
        Effect.option,
      );
      if (Option.isSome(directResult)) return directResult.value;
    }
    const fallback = yield* callFallbackTextGeneration(settings, {
      systemPrompt: input.systemPrompt,
      userPrompt: input.userPrompt,
      expectJson: input.expectJson,
      timeoutMs: input.fallbackTimeoutMs,
    });
    if (onText !== undefined) yield* onText(fallback);
    return fallback;
  });

  /**
   * Feeds a streaming plan's `spokenReply` to `hooks` as it arrives. `speculate` decides from the
   * fields written before it whether the text can still change (a tool round would rewrite it).
   */
  const spokenStreamer = (
    hooks: VoiceTurnStreamHooks | undefined,
    speculate: (prefix: string) => boolean,
  ) => {
    if (hooks === undefined) return { onText: undefined, spoken: () => "" };
    const reader = createJsonStringFieldReader("spokenReply");
    let allowed: boolean | null = null;
    let spoken = "";
    return {
      onText: Effect.fn("VoiceAssistantService.streamSpokenReply")(function* (delta: string) {
        const text = reader.push(delta);
        if (!reader.started) return;
        allowed ??= speculate(reader.prefix);
        if (!allowed || text.length === 0) return;
        spoken += text;
        yield* hooks.onSpokenDelta(text);
      }),
      spoken: () => spoken,
    };
  };

  // Server recovery resumes any thread a bench run starts, so a bench home refuses launches outright.
  const benchBlocksLaunch = Effect.gen(function* () {
    const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
    if (Option.isNone(config)) return false;
    const marked = yield* fileSystem
      .exists(path.join(config.value.stateDir, VOICE_BENCH_MARKER))
      .pipe(Effect.orElseSucceed(() => false));
    return marked && !(yield* readBenchLaunchAllowed);
  });
  const BENCH_REFUSAL = "This is a voice bench home, so I won't start real threads here.";

  const threadInstanceId = (threadId: string | null) =>
    threadId === null
      ? Effect.succeed(null)
      : threadManagement.getThreadShell(ThreadId.make(threadId)).pipe(
          Effect.map((shell) => shell?.modelSelection.instanceId ?? null),
          Effect.orElseSucceed(() => null),
        );

  // Same pool as delegate_task: excluded accounts never, Claude by pace rank, Codex only when named.
  const chooseVoiceInstance = Effect.fn("VoiceAssistantService.chooseVoiceInstance")(function* (
    settings: ServerSettingsContract | null,
    providers: ReadonlyArray<ServerProvider>,
    requestedDriver: string | null,
    activeThreadId: string | null,
  ) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const activeInstanceId = yield* threadInstanceId(activeThreadId);
    return chooseVoiceDelegationInstance({
      candidates: rankByUsagePace(providers, now).map(({ provider }) => ({
        instanceId: provider.instanceId,
        driverKind: provider.driver,
        enabled: provider.enabled && provider.models.length > 0,
      })),
      excludedInstanceIds: [
        ...(settings?.mattrDelegationExcludedInstanceIds ?? []),
        ...(settings?.fallbackExcludedInstanceIds ?? []),
        // An account Voice picks by itself never spends past its included usage.
        ...providers
          .filter(
            (provider) =>
              requestedDriver === null &&
              provider.instanceId !== activeInstanceId &&
              isOnPaidOverage(provider, now, null) &&
              !(settings !== null && mayUsePaidOverage(settings, provider.instanceId)),
          )
          .map((provider) => provider.instanceId),
      ],
      requestedDriver,
      threadInstanceId: activeInstanceId,
    });
  });

  const resolveLaunchModelAndMode = Effect.fn("VoiceAssistantService.resolveLaunchModelAndMode")(
    function* (
      projectId: ProjectId,
      requestedDriver: string | null,
      activeThreadId: string | null,
    ) {
      const [settings, providers, projectOption] = yield* Effect.all(
        [
          settingsService.getSettings.pipe(Effect.orElseSucceed(() => null)),
          providerRegistry.getProviders,
          projectService.getById(projectId).pipe(Effect.orElseSucceed(() => Option.none())),
        ],
        { concurrency: "unbounded" },
      );
      const project = Option.getOrUndefined(projectOption);
      const projectSettings =
        settings === null ? null : resolveProjectSettings(settings, projectId, project).settings;

      let modelSelection: ModelSelection | null = null;
      if (projectSettings !== null) {
        modelSelection = resolveNewThreadModelSelection({
          defaultSelection: projectSettings.defaultModelSelection,
          fallbackSelection: projectSettings.fallbackModelSelection,
          providers,
          settings: projectSettings,
          projectId,
          now: DateTime.toEpochMillis(yield* DateTime.now),
        }).selection;
      }
      if (modelSelection === null) {
        const enabledProvider = providers.find(
          (provider) => provider.enabled && provider.models.length > 0,
        );
        if (enabledProvider && enabledProvider.models[0]) {
          modelSelection = {
            instanceId: enabledProvider.instanceId,
            model: enabledProvider.models[0].slug,
          };
        } else if (settings !== null) {
          modelSelection = settings.textGenerationModelSelection;
        }
      }
      // Voice never starts work on an account excluded from delegation or from account fallback.
      let delegationProblem: "excluded" | "none" | null = null;
      const target = yield* chooseVoiceInstance(
        settings,
        providers,
        requestedDriver,
        activeThreadId,
      );
      if (!target.ok) {
        delegationProblem = target.reason;
        modelSelection = null;
      } else if (modelSelection?.instanceId !== target.instanceId) {
        const provider = providers.find((candidate) => candidate.instanceId === target.instanceId);
        const model = provider?.models[0]?.slug;
        modelSelection = model ? { instanceId: provider.instanceId, model } : null;
      }
      if (modelSelection !== null) modelSelection = capVoiceLaunchModel(modelSelection, providers);

      const defaultRuntimeMode: RuntimeMode =
        projectSettings?.defaultRuntimeMode ?? settings?.defaultRuntimeMode ?? "approval-required";
      const provider = modelSelection
        ? providers.find((candidate) => candidate.instanceId === modelSelection.instanceId)
        : undefined;
      const supported = provider?.supportedRuntimeModes;
      const runtimeMode: RuntimeMode =
        supported && supported.length > 0 && !supported.includes(defaultRuntimeMode)
          ? (supported[0] ?? defaultRuntimeMode)
          : defaultRuntimeMode;

      return { modelSelection, runtimeMode, project, projectSettings, delegationProblem };
    },
  );

  const resolveWorktreeStrategy = Effect.fn("VoiceAssistantService.resolveWorktreeStrategy")(
    function* (input: {
      readonly projectId: ProjectId;
      readonly workspaceRoot: string;
      readonly wantWorktree: boolean;
      readonly startFromOrigin: boolean;
    }): Effect.fn.Return<ThreadLaunchService.ThreadLaunchWorkspaceStrategy> {
      if (!input.wantWorktree) return { type: "root" };
      const head = yield* git
        .execute({
          operation: "VoiceAssistant.symbolicRefHead",
          cwd: input.workspaceRoot,
          args: ["symbolic-ref", "--quiet", "--short", "HEAD"],
          allowNonZeroExit: true,
          timeoutMs: 5_000,
        })
        .pipe(Effect.orElseSucceed(() => null));
      const branch = head?.exitCode === 0 ? head.stdout.trim() : "";
      if (!branch) return { type: "root" };
      const candidate: ThreadLaunchService.ThreadLaunchWorkspaceStrategy = {
        type: "worktree",
        baseRef: branch,
        startFromOrigin: input.startFromOrigin,
      };
      const valid = yield* threadLaunch
        .checkWorktreeBase({ projectId: input.projectId, workspaceStrategy: candidate })
        .pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      return valid ? candidate : { type: "root" };
    },
  );

  const runTurn = Effect.fn("VoiceAssistantService.runTurn")(function* (
    req: VoiceAssistantTurnRequest,
    hooks: VoiceTurnStreamHooks | undefined,
  ) {
    const utterance = req.utterance.trim();
    if (utterance.length === 0) {
      return {
        route: "assistant",
        spokenReply: "I didn't catch that. What would you like me to do?",
        displayReply: "Didn't catch that.",
        expectFollowUp: true,
        toolResults: [],
        clientActions: [],
      } satisfies VoiceAssistantTurnResponse;
    }

    if (req.mode === "dictation") {
      return {
        route: "dictation",
        spokenReply: "",
        displayReply: utterance,
        expectFollowUp: false,
        toolResults: [],
        clientActions: [{ type: "insert-dictation", text: utterance, autoSend: false }],
      } satisfies VoiceAssistantTurnResponse;
    }

    const localEnvironmentId = yield* serverEnvironment.getEnvironmentId;
    const hydratedContext = yield* hydrateVoiceWorkspaceContext({
      reqContext: req.context,
      localEnvironmentId,
      projectService,
      threadManagement,
    });
    const hydratedReq: VoiceAssistantTurnRequest = {
      ...req,
      context: hydratedContext,
    };

    // Only a plan with no actions can be spoken while it streams: tools may rewrite the reply.
    const planSpoken = spokenStreamer(
      hooks,
      (prefix) => PLAN_ACTIONS_EMPTY.test(prefix) && !PLAN_ROUTE_DICTATION.test(prefix),
    );
    const rawPlanText = req.launches
      ? Option.some("{}")
      : yield* runLlm({
          systemPrompt: VOICE_ASSISTANT_SYSTEM_PROMPT,
          userPrompt: buildTurnUserPrompt(hydratedReq),
          expectJson: true,
          directTimeoutMs: DIRECT_TURN_TIMEOUT_MS,
          fallbackTimeoutMs: FALLBACK_TURN_TIMEOUT_MS,
          onText: planSpoken.onText,
        }).pipe(Effect.option);

    if (Option.isNone(rawPlanText)) {
      return {
        route: "assistant",
        spokenReply: "I couldn't reach a model to process that right now. Try again in a moment.",
        displayReply: "Voice assistant model unavailable.",
        expectFollowUp: false,
        toolResults: [],
        clientActions: [],
      } satisfies VoiceAssistantTurnResponse;
    }

    const plan: VoiceAssistantPlan = req.launches
      ? {
          route: "assistant",
          spokenReply: "",
          displayReply: "",
          expectFollowUp: false,
          actions: req.launches.map((launch) => ({ type: "launch_thread", ...launch })),
        }
      : parseVoiceAssistantPlan(rawPlanText.value);
    // Legacy HTTP clips have no trusted playback or finality evidence for permission grants.
    if (
      plan.actions.some(
        (action) =>
          action.type === "respond_approval" ||
          (action.type === "send_to_thread" &&
            (hydratedContext.pendingApprovals.length > 0 ||
              hydratedContext.pendingQuestions.length > 0)) ||
          ((action.type === "respond_question" || action.type === "dismiss_question") &&
            (plan.actions.length !== 1 ||
              hydratedContext.pendingQuestions.length !== 1 ||
              !hydratedContext.pendingQuestions.some(
                (q) =>
                  (!action.requestId || q.requestId === action.requestId) &&
                  (!action.threadId || q.threadId === action.threadId) &&
                  (!action.environmentId || q.environmentId === action.environmentId),
              ) ||
              !(
                action.type === "dismiss_question"
                  ? /^(?:skip|dismiss|cancel) (?:that |the )?question[.!]?$/i
                  : /^(?:pick|select|choose|answer) .+/i
              ).test(req.utterance.trim()))),
      )
    ) {
      const text = "Please review that request in chat.";
      return {
        route: "assistant",
        spokenReply: text,
        displayReply: text,
        expectFollowUp: false,
        toolResults: [],
        clientActions: [],
      } satisfies VoiceAssistantTurnResponse;
    }
    const defaultEnvId = hydratedContext.activeEnvironmentId ?? localEnvironmentId;

    const toolResults: Array<VoiceAssistantToolResult> = [];
    const clientActions: Array<VoiceAssistantClientAction> = [];
    const createdProjects: Array<VoiceWorkspaceProjectSummary> = [];
    const launchedThreads: Array<VoiceWorkspaceThreadSummary> = [];
    const proposedLaunches: Array<{ readonly label: string; readonly launch: VoiceThreadLaunch }> =
      [];
    const readThreadExcerpts: Array<ReadThreadExcerpt> = [];
    const workspaceSearches: Array<WorkspaceSearchResult> = [];
    const projectFileExcerpts: Array<SafeProjectFileResult> = [];

    const allKnownProjects = () => [...createdProjects, ...hydratedContext.projects];
    const allKnownThreads = () => [...launchedThreads, ...hydratedContext.threads];

    const resolveProject = Effect.fnUntraced(function* (
      projectId?: string,
      projectName?: string,
    ): Effect.fn.Return<VoiceWorkspaceProjectSummary | undefined> {
      const fromCreated = matchProjectSummary(createdProjects, projectId, projectName);
      if (fromCreated) return fromCreated;

      if (!projectId && !projectName && createdProjects.length > 0) {
        return createdProjects[createdProjects.length - 1];
      }

      const fromContext = matchProjectSummary(allKnownProjects(), projectId, projectName);
      if (fromContext) return fromContext;

      const page = yield* projectService
        .listPage({ cursor: 0, limit: 100 })
        .pipe(Effect.orElseSucceed(() => ({ projects: [], nextCursor: null })));
      const serverProjects: ReadonlyArray<VoiceWorkspaceProjectSummary> = page.projects.map(
        (project) => ({
          id: project.id,
          title: project.title,
          workspaceRoot: project.workspaceRoot,
          archived: project.archivedAt !== null,
        }),
      );
      return matchProjectSummary(serverProjects, projectId, projectName);
    });

    const resolveThread = Effect.fnUntraced(function* (
      threadId?: string,
      threadTitle?: string,
    ): Effect.fn.Return<
      | {
          readonly environmentId: string;
          readonly threadId: ThreadId;
          readonly projectId: ProjectId;
          readonly title: string;
        }
      | undefined
    > {
      const matched = matchThreadSummary(
        allKnownThreads(),
        hydratedContext.activeThreadId,
        threadId,
        threadTitle,
      );
      if (matched) {
        const projectId =
          matched.projectId !== null
            ? ProjectId.make(matched.projectId)
            : (yield* threadManagement
                .getThreadShell(ThreadId.make(matched.threadId))
                .pipe(Effect.orElseSucceed(() => null)))?.projectId;
        if (projectId !== undefined) {
          return {
            environmentId: matched.environmentId,
            threadId: ThreadId.make(matched.threadId),
            projectId,
            title: matched.title,
          };
        }
      }
      if (threadId && threadId !== "active") {
        const shell = yield* threadManagement
          .getThreadShell(ThreadId.make(threadId))
          .pipe(Effect.orElseSucceed(() => null));
        if (shell && shell.deletedAt === null) {
          return {
            environmentId: defaultEnvId,
            threadId: shell.id,
            projectId: shell.projectId,
            title: shell.title,
          };
        }
      }
      return undefined;
    });

    const newId = (prefix: string) =>
      random.uuidV4().pipe(Effect.map((uuid) => `${prefix}:${uuid}`));

    for (const action of plan.actions) {
      switch (action.type) {
        case "create_project": {
          if (action.workspaceRoot) {
            const commandId = CommandId.make(yield* newId("voice-project-create"));
            const projectId = ProjectId.make(yield* newId("project"));
            const created = yield* projectService
              .create({
                commandId,
                projectId,
                title: action.title,
                workspaceRoot: action.workspaceRoot,
                createWorkspaceRootIfMissing: true,
              })
              .pipe(
                Effect.map((project) => ({ ok: true as const, project, existed: false })),
                Effect.catchTags({
                  ProjectConflictError: (conflict) =>
                    projectService.getById(conflict.conflictingProjectId).pipe(
                      Effect.map((existing) =>
                        Option.isSome(existing)
                          ? { ok: true as const, project: existing.value, existed: true }
                          : { ok: false as const, error: conflict.message },
                      ),
                      Effect.orElseSucceed(() => ({
                        ok: false as const,
                        error: conflict.message,
                      })),
                    ),
                  ProjectNotFoundError: (error) =>
                    Effect.succeed({ ok: false as const, error: error.message }),
                  ProjectNotEmptyError: (error) =>
                    Effect.succeed({ ok: false as const, error: error.message }),
                  ProjectInvalidError: (error) =>
                    Effect.succeed({ ok: false as const, error: error.message }),
                  ProjectOperationError: (error) =>
                    Effect.succeed({ ok: false as const, error: error.message }),
                }),
              );
            if (created.ok) {
              const summary: VoiceWorkspaceProjectSummary = {
                id: created.project.id,
                title: created.project.title,
                workspaceRoot: created.project.workspaceRoot,
              };
              createdProjects.push(summary);
              toolResults.push({
                tool: "create_project",
                ok: true,
                summary: created.existed
                  ? `Using existing project "${created.project.title}".`
                  : `Created project "${created.project.title}".`,
                environmentId: localEnvironmentId,
                projectId: created.project.id,
              });
            } else {
              toolResults.push({
                tool: "create_project",
                ok: false,
                summary: created.error,
              });
            }
          } else {
            const created = yield* managedProjectFolders
              .createNamedProject({ name: action.title })
              .pipe(
                Effect.map((result) => ({ ok: true as const, result })),
                Effect.catch((error) =>
                  Effect.succeed({ ok: false as const, error: error.message }),
                ),
              );
            if (created.ok) {
              const summary: VoiceWorkspaceProjectSummary = {
                id: created.result.projectId,
                title: action.title,
                workspaceRoot: created.result.workspaceRoot,
              };
              createdProjects.push(summary);
              toolResults.push({
                tool: "create_project",
                ok: true,
                summary: `Created project "${action.title}".`,
                environmentId: localEnvironmentId,
                projectId: created.result.projectId,
              });
            } else {
              toolResults.push({
                tool: "create_project",
                ok: false,
                summary: created.error,
              });
            }
          }
          break;
        }

        case "launch_thread": {
          // Threads start only when the words ask for one, never from a stray or clipped utterance.
          if (!hasExplicitDelegationIntent(utterance)) {
            toolResults.push({
              tool: "launch_thread",
              ok: false,
              summary: 'Say "start a thread" to put an agent on that.',
            });
            break;
          }
          if (yield* benchBlocksLaunch) {
            toolResults.push({ tool: "launch_thread", ok: false, summary: BENCH_REFUSAL });
            break;
          }
          let matchedProject = yield* resolveProject(action.projectId, action.projectName);
          if (!matchedProject && !action.projectId && !action.projectName) {
            const activeThread = hydratedContext.activeThreadId
              ? hydratedContext.threads.find(
                  (thread) => thread.threadId === hydratedContext.activeThreadId,
                )
              : undefined;
            if (activeThread?.projectId) {
              matchedProject = yield* resolveProject(activeThread.projectId, undefined);
            }
          }
          // A confirmed launch names the project this turn already settled on, No project included.
          const settledId = matchedProject?.id ?? (req.launches ? action.projectId : undefined);
          let projectId: ProjectId | undefined = settledId ? ProjectId.make(settledId) : undefined;
          let projectTitle = matchedProject?.title ?? null;

          if (projectId === undefined && !action.projectName && !action.projectId) {
            const scratch = yield* managedProjectFolders.ensureScratchProject.pipe(
              Effect.orElseSucceed(() => null),
            );
            if (scratch) {
              projectId = scratch.projectId;
              projectTitle = "No project";
            }
          }

          if (projectId === undefined) {
            toolResults.push({
              tool: "launch_thread",
              ok: false,
              summary: `Could not find project "${action.projectName ?? action.projectId ?? ""}".`,
            });
            break;
          }

          const { modelSelection, runtimeMode, project, projectSettings, delegationProblem } =
            yield* resolveLaunchModelAndMode(
              projectId,
              requestedVoiceDriver(utterance),
              hydratedContext.activeThreadId ?? null,
            );
          if (modelSelection === null) {
            toolResults.push({
              tool: "launch_thread",
              ok: false,
              summary:
                delegationProblem === "excluded"
                  ? "That account is excluded from delegation."
                  : "No model provider is configured to launch a thread.",
              projectId,
            });
            break;
          }

          if (req.confirmLaunches && !req.launches) {
            const provider = (yield* providerRegistry.getProviders).find(
              (candidate) => candidate.instanceId === modelSelection.instanceId,
            );
            proposedLaunches.push({
              label: providerLabel(provider?.driver),
              launch: {
                projectId,
                prompt: action.prompt,
                title: action.title,
                useWorktree: action.useWorktree,
              },
            });
            break;
          }

          const wantWorktree =
            action.useWorktree ?? projectSettings?.defaultThreadEnvMode === "worktree";
          const workspaceStrategy =
            project !== undefined
              ? yield* resolveWorktreeStrategy({
                  projectId,
                  workspaceRoot: project.workspaceRoot,
                  wantWorktree,
                  startFromOrigin: projectSettings?.newWorktreesStartFromOrigin ?? true,
                })
              : ({ type: "root" } as const);

          const commandId = CommandId.make(yield* newId("voice-thread-launch"));
          const threadId = ThreadId.make(yield* newId("thread"));
          const messageId = MessageId.make(yield* newId("message"));
          const title = action.title?.trim() || "New thread";
          const prompt = action.prompt?.trim();

          const launched = yield* threadLaunch
            .launch({
              commandId,
              threadId,
              projectId,
              title,
              generateTitle: !action.title?.trim() && Boolean(prompt),
              ...(action.title?.trim() ? { titleRenamed: true } : {}),
              modelSelection,
              runtimeMode,
              interactionMode: "default",
              workspaceStrategy,
              ...(prompt
                ? {
                    initialMessage: {
                      messageId,
                      text: prompt,
                      attachments: [],
                    },
                  }
                : {}),
              createdBy: "user",
              creationSource: "server",
            })
            .pipe(
              Effect.map((result) => ({ ok: true as const, result })),
              Effect.catch((error) => Effect.succeed({ ok: false as const, error: error.message })),
            );

          if (launched.ok) {
            const createdThread = launched.result.projection.thread;
            launchedThreads.push({
              environmentId: localEnvironmentId,
              threadId: createdThread.id,
              title: createdThread.title,
              projectId: createdThread.projectId,
              projectTitle,
              status: prompt ? "running" : "idle",
              updatedAt: DateTime.formatIso(createdThread.updatedAt),
              latestUserMessage: prompt ?? null,
              latestAssistantMessage: null,
            });
            toolResults.push({
              tool: "launch_thread",
              ok: true,
              summary: `Started thread "${createdThread.title}"${projectTitle ? ` in ${projectTitle}` : ""}.`,
              environmentId: localEnvironmentId,
              threadId: createdThread.id,
              projectId: createdThread.projectId,
            });
          } else {
            toolResults.push({
              tool: "launch_thread",
              ok: false,
              summary: launched.error,
              projectId,
            });
          }
          break;
        }

        case "send_to_thread": {
          const target = yield* resolveThread(action.threadId, action.threadTitle);
          if (!target) {
            toolResults.push({
              tool: "send_to_thread",
              ok: false,
              summary: `Could not find thread "${action.threadTitle ?? action.threadId ?? ""}".`,
            });
            break;
          }
          const commandId = CommandId.make(yield* newId("voice-thread-send"));
          const messageId = MessageId.make(yield* newId("message"));
          const sent = yield* threadManagement
            .sendToThread({
              projectId: target.projectId,
              commandId,
              threadId: target.threadId,
              messageId,
              text: action.text,
              attachments: [],
              mode: action.dispatchMode ?? "auto",
              createdBy: "user",
              creationSource: "server",
            })
            .pipe(
              Effect.map((result) => ({ ok: true as const, result })),
              Effect.catch((error) => Effect.succeed({ ok: false as const, error: error.message })),
            );
          toolResults.push(
            sent.ok
              ? {
                  tool: "send_to_thread",
                  ok: true,
                  summary: `Sent message to "${target.title}" (${sent.result.delivery}).`,
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                  projectId: target.projectId,
                }
              : {
                  tool: "send_to_thread",
                  ok: false,
                  summary: sent.error,
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                },
          );
          break;
        }

        case "read_thread": {
          const target = yield* resolveThread(action.threadId, action.threadTitle);
          if (!target) {
            toolResults.push({
              tool: "read_thread",
              ok: false,
              summary: `Could not find thread "${action.threadTitle ?? action.threadId ?? ""}".`,
            });
            break;
          }
          const loaded = yield* threadManagement.getThreadProjection(target.threadId).pipe(
            Effect.map((projection) => ({ ok: true as const, projection })),
            Effect.catch((error) => Effect.succeed({ ok: false as const, error: error.message })),
          );
          if (loaded.ok) {
            const latest = loaded.projection.runs.toSorted(
              (left, right) => right.ordinal - left.ordinal,
            )[0];
            const messages = loaded.projection.messages.slice(-8).map((message) => ({
              role: message.role,
              text: truncate(message.text, 600),
            }));
            const runtimeRequests = loaded.projection.runtimeRequests ?? [];
            const turnItems = loaded.projection.turnItems ?? [];
            const pendingQuestions: Array<VoiceWorkspaceQuestionSummary> = [];
            const pendingApprovals: Array<VoiceWorkspaceApprovalSummary> = [];
            for (const request of runtimeRequests) {
              if (request.status !== "pending") continue;
              if (request.kind === "user_input") {
                const item = turnItems.find(
                  (candidate) =>
                    candidate.type === "user_input_request" && candidate.requestId === request.id,
                );
                if (item?.type === "user_input_request") {
                  pendingQuestions.push({
                    environmentId: target.environmentId,
                    threadId: target.threadId,
                    threadTitle: loaded.projection.thread.title,
                    requestId: request.id,
                    questions: item.questions.map((question) => ({
                      id: question.id,
                      header: question.header,
                      question: question.question,
                      isMultiSelect: question.multiSelect === true,
                      options: question.options.map((option) => option.label),
                      optionDetails: question.options.map((option) => ({
                        label: option.label,
                        ...(option.description ? { description: option.description } : {}),
                      })),
                    })),
                  });
                }
              } else if (isApprovalRequestKind(request.kind)) {
                const item = turnItems.find(
                  (candidate) =>
                    candidate.type === "approval_request" && candidate.requestId === request.id,
                );
                const prompt = item?.type === "approval_request" ? item.prompt : undefined;
                const reason = item?.type === "approval_request" ? item.reason : undefined;
                const appName = item?.type === "approval_request" ? item.appName : undefined;
                pendingApprovals.push({
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                  threadTitle: loaded.projection.thread.title,
                  requestId: request.id,
                  requestKind: request.kind,
                  title: truncate(prompt ?? appName, 120) || `${request.kind} approval`,
                  detail: truncate(prompt, 200) || null,
                  reason: truncate(reason, 200) || null,
                });
              }
            }

            const childMap = new Map<
              string,
              {
                readonly threadId: string | null;
                readonly title: string;
                readonly status: string;
                readonly progress?: string | undefined;
              }
            >();
            for (const subagent of loaded.projection.subagents ?? []) {
              const key = subagent.childThreadId ?? subagent.id;
              childMap.set(key, {
                threadId: subagent.childThreadId,
                title: subagent.title ?? truncate(subagent.prompt, 60) ?? "Subagent",
                status: subagent.status,
                ...(subagent.progress ? { progress: truncate(subagent.progress, 160) } : {}),
              });
            }
            for (const thread of allKnownThreads()) {
              if (thread.parentThreadId === target.threadId && !childMap.has(thread.threadId)) {
                childMap.set(thread.threadId, {
                  threadId: thread.threadId,
                  title: thread.title,
                  status: thread.status,
                  ...(thread.latestAssistantMessage
                    ? { progress: truncate(thread.latestAssistantMessage, 160) }
                    : {}),
                });
              }
            }
            const childSubagents = [...childMap.values()].slice(0, 8);

            readThreadExcerpts.push({
              threadId: target.threadId,
              title: loaded.projection.thread.title,
              status: latest?.status ?? "idle",
              ...(loaded.projection.thread.lineage?.parentThreadId
                ? { parentThreadId: loaded.projection.thread.lineage.parentThreadId }
                : {}),
              messages,
              ...(pendingQuestions.length > 0 ? { pendingQuestions } : {}),
              ...(pendingApprovals.length > 0 ? { pendingApprovals } : {}),
              ...(childSubagents.length > 0 ? { childSubagents } : {}),
            });
            toolResults.push({
              tool: "read_thread",
              ok: true,
              summary: `Read recent updates from "${loaded.projection.thread.title}".`,
              environmentId: target.environmentId,
              threadId: target.threadId,
              projectId: target.projectId,
            });
          } else {
            toolResults.push({
              tool: "read_thread",
              ok: false,
              summary: loaded.error,
              environmentId: target.environmentId,
              threadId: target.threadId,
            });
          }
          break;
        }

        case "search_workspace": {
          const allProjects = allKnownProjects().filter((project) => !project.archived);
          const scopedProject = action.projectName
            ? yield* resolveProject(undefined, action.projectName)
            : undefined;
          const projectsToSearch = scopedProject ? [scopedProject] : allProjects;
          const projectTitleById = new Map(
            allProjects.map((project) => [project.id, project.title]),
          );
          const depth = action.depth ?? "quick";
          const found = yield* searchWorkspace({
            query: action.query,
            depth,
            projects: projectsToSearch,
            projectTitleById,
            threadManagement,
            fileSystem,
            path,
          });
          workspaceSearches.push(found);
          toolResults.push({
            tool: "search_workspace",
            ok: true,
            summary: `Searched workspace for "${action.query}" (${found.threadHits.length} thread hits, ${found.fileHits.length} file hits).`,
            environmentId: localEnvironmentId,
            ...(scopedProject ? { projectId: scopedProject.id } : {}),
          });
          break;
        }

        case "read_project_file": {
          const allProjects = allKnownProjects().filter((project) => !project.archived);
          let targetProject = action.projectName
            ? yield* resolveProject(undefined, action.projectName)
            : undefined;
          if (!targetProject && hydratedContext.activeThreadId) {
            const activeThread = hydratedContext.threads.find(
              (thread) => thread.threadId === hydratedContext.activeThreadId,
            );
            if (activeThread?.projectId) {
              targetProject = yield* resolveProject(activeThread.projectId, undefined);
            }
          }
          if (!targetProject && allProjects.length === 1) {
            targetProject = allProjects[0];
          }
          const candidateProjects = targetProject ? [targetProject] : allProjects;
          if (candidateProjects.length === 0) {
            toolResults.push({
              tool: "read_project_file",
              ok: false,
              summary: "No registered project is available to read files from.",
            });
            break;
          }

          let readOutcome:
            | { readonly ok: true; readonly result: SafeProjectFileResult }
            | { readonly ok: false; readonly error: string } = {
            ok: false,
            error: `File "${action.relativePath}" was not found.`,
          };
          for (const candidate of candidateProjects) {
            readOutcome = yield* readSafeProjectFile({
              project: candidate,
              relativePath: action.relativePath,
              maxChars: action.maxChars,
              fileSystem,
              path,
            });
            if (readOutcome.ok) break;
            // Stop immediately on security/traversal rejections rather than probing other projects.
            if (!readOutcome.error.includes("was not found")) break;
          }

          if (readOutcome.ok) {
            projectFileExcerpts.push(readOutcome.result);
            toolResults.push({
              tool: "read_project_file",
              ok: true,
              summary: `Read "${readOutcome.result.relativePath}" from ${readOutcome.result.projectTitle}.`,
              environmentId: localEnvironmentId,
              projectId: readOutcome.result.projectId,
            });
          } else {
            toolResults.push({
              tool: "read_project_file",
              ok: false,
              summary: readOutcome.error,
              environmentId: localEnvironmentId,
              ...(targetProject ? { projectId: targetProject.id } : {}),
            });
          }
          break;
        }

        case "interrupt_thread": {
          const target = yield* resolveThread(action.threadId, action.threadTitle);
          if (!target) {
            toolResults.push({
              tool: "interrupt_thread",
              ok: false,
              summary: `Could not find thread "${action.threadTitle ?? action.threadId ?? ""}".`,
            });
            break;
          }
          const commandId = CommandId.make(yield* newId("voice-thread-interrupt"));
          const stopped = yield* threadManagement
            .interruptThread({
              projectId: target.projectId,
              commandId,
              threadId: target.threadId,
              reason: "Interrupted by voice assistant",
            })
            .pipe(
              Effect.map((result) => ({ ok: true as const, result })),
              Effect.catch((error) => Effect.succeed({ ok: false as const, error: error.message })),
            );
          toolResults.push(
            stopped.ok
              ? {
                  tool: "interrupt_thread",
                  ok: true,
                  summary:
                    stopped.result.type === "interrupt_requested"
                      ? `Stopped "${target.title}".`
                      : `"${target.title}" is not currently running.`,
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                }
              : {
                  tool: "interrupt_thread",
                  ok: false,
                  summary: stopped.error,
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                },
          );
          break;
        }

        case "organize_thread": {
          const target = yield* resolveThread(action.threadId, action.threadTitle);
          if (!target) {
            toolResults.push({
              tool: "organize_thread",
              ok: false,
              summary: `Could not find thread "${action.threadTitle ?? action.threadId ?? ""}".`,
            });
            break;
          }
          const commandId = CommandId.make(yield* newId("voice-thread-organize"));
          const runOrganize = (): Effect.Effect<void, { readonly message: string }> => {
            switch (action.operation) {
              case "settle":
                return threadManagement
                  .closeThread({
                    action: "settle",
                    threadId: target.threadId,
                    commandId,
                    byOwnAgent: false,
                  })
                  .pipe(Effect.asVoid);
              case "unsettle":
                return threadManagement
                  .dispatch({
                    type: "thread.unsettle",
                    commandId,
                    threadId: target.threadId,
                    reason: "user",
                  })
                  .pipe(Effect.asVoid);
              case "archive":
                return threadManagement
                  .dispatch({ type: "thread.archive", commandId, threadId: target.threadId })
                  .pipe(Effect.asVoid);
              case "unarchive":
                return threadManagement
                  .dispatch({ type: "thread.unarchive", commandId, threadId: target.threadId })
                  .pipe(Effect.asVoid);
              case "pin":
                return threadManagement
                  .dispatch({ type: "thread.pin", commandId, threadId: target.threadId })
                  .pipe(Effect.asVoid);
              case "unpin":
                return threadManagement
                  .dispatch({ type: "thread.unpin", commandId, threadId: target.threadId })
                  .pipe(Effect.asVoid);
              case "snooze":
                return DateTime.now.pipe(
                  Effect.flatMap((now) =>
                    threadManagement.dispatch({
                      type: "thread.snooze",
                      commandId,
                      threadId: target.threadId,
                      snoozedUntil: DateTime.formatIso(
                        DateTime.add(now, {
                          minutes: Math.max(5, Math.round(action.snoozeMinutes ?? 60)),
                        }),
                      ),
                    }),
                  ),
                  Effect.asVoid,
                );
            }
          };
          const organized = yield* runOrganize().pipe(
            Effect.as({ ok: true as const }),
            Effect.catch((error) => Effect.succeed({ ok: false as const, error: error.message })),
          );
          toolResults.push(
            organized.ok
              ? {
                  tool: "organize_thread",
                  ok: true,
                  summary: `Applied ${action.operation} to "${target.title}".`,
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                }
              : {
                  tool: "organize_thread",
                  ok: false,
                  summary: organized.error,
                  environmentId: target.environmentId,
                  threadId: target.threadId,
                },
          );
          break;
        }

        case "respond_approval":
          // Refused above: a request is decided on its card.
          break;

        case "respond_question": {
          const matchedQuestion = matchPendingQuestion(hydratedContext.pendingQuestions, {
            requestId: action.requestId,
            threadId: action.threadId,
            threadTitle: action.threadTitle,
          });
          const environmentId =
            action.environmentId ?? matchedQuestion?.environmentId ?? localEnvironmentId;
          const threadId = action.threadId ?? matchedQuestion?.threadId;
          const requestId = action.requestId ?? matchedQuestion?.requestId;
          const threadLabel = matchedQuestion?.threadTitle ?? action.threadTitle ?? "the thread";
          if (!threadId || !requestId) {
            toolResults.push({
              tool: "respond_question",
              ok: false,
              summary: "Could not find a matching pending question.",
            });
            break;
          }
          const resolvedAnswers = resolveQuestionAnswers(action.answers, matchedQuestion);
          if (Object.keys(resolvedAnswers).length === 0) {
            toolResults.push({
              tool: "respond_question",
              ok: false,
              summary: `No answer was provided for the pending question on "${threadLabel}".`,
              environmentId,
              threadId,
            });
            break;
          }
          const isLocal = !environmentId || environmentId === localEnvironmentId;
          if (isLocal && typeof threadManagement.dispatch === "function") {
            const commandId = CommandId.make(yield* newId("voice-question-respond"));
            const responded = yield* threadManagement
              .dispatch({
                type: "runtime-request.respond",
                commandId,
                threadId: ThreadId.make(threadId),
                requestId: RuntimeRequestId.make(requestId),
                answers: resolvedAnswers,
              })
              .pipe(
                Effect.as({ ok: true as const }),
                Effect.catch((error) =>
                  Effect.succeed({ ok: false as const, error: error.message }),
                ),
              );
            const answerSummary = Object.values(resolvedAnswers)
              .map((value) => (Array.isArray(value) ? value.join(", ") : value))
              .join("; ");
            toolResults.push(
              responded.ok
                ? {
                    tool: "respond_question",
                    ok: true,
                    summary: `Answered pending question on "${threadLabel}" with "${truncate(answerSummary, 100)}".`,
                    environmentId: localEnvironmentId,
                    threadId,
                  }
                : {
                    tool: "respond_question",
                    ok: false,
                    summary: responded.error,
                    environmentId: localEnvironmentId,
                    threadId,
                  },
            );
          } else {
            clientActions.push({
              type: "respond-question",
              environmentId,
              threadId,
              requestId,
              answers: resolvedAnswers,
            });
            toolResults.push({
              tool: "respond_question",
              ok: true,
              summary: `Forwarded answer for "${threadLabel}".`,
              environmentId,
              threadId,
            });
          }
          break;
        }

        case "dismiss_question": {
          const matchedQuestion = matchPendingQuestion(hydratedContext.pendingQuestions, {
            requestId: action.requestId,
            threadId: action.threadId,
            threadTitle: action.threadTitle,
          });
          const environmentId =
            action.environmentId ?? matchedQuestion?.environmentId ?? localEnvironmentId;
          const threadId = action.threadId ?? matchedQuestion?.threadId;
          const requestId = action.requestId ?? matchedQuestion?.requestId;
          const threadLabel = matchedQuestion?.threadTitle ?? action.threadTitle ?? "the thread";
          if (!threadId || !requestId) {
            toolResults.push({
              tool: "dismiss_question",
              ok: false,
              summary: "Could not find a matching pending question to dismiss.",
            });
            break;
          }
          const isLocal = !environmentId || environmentId === localEnvironmentId;
          if (isLocal && typeof threadManagement.dispatch === "function") {
            const commandId = CommandId.make(yield* newId("voice-question-dismiss"));
            const dismissed = yield* threadManagement
              .dispatch({
                type: "thread.user-input.dismiss",
                commandId,
                threadId: ThreadId.make(threadId),
                requestId: RuntimeRequestId.make(requestId),
              })
              .pipe(
                Effect.as({ ok: true as const }),
                Effect.catch((error) =>
                  // Live blocking questions reject `thread.user-input.dismiss` and cancel via `runtime-request.respond`.
                  error.message.includes("needs an answer")
                    ? newId("voice-question-cancel").pipe(
                        Effect.flatMap((cancelId) =>
                          threadManagement.dispatch({
                            type: "runtime-request.respond",
                            commandId: CommandId.make(cancelId),
                            threadId: ThreadId.make(threadId),
                            requestId: RuntimeRequestId.make(requestId),
                            decision: "cancel",
                          }),
                        ),
                        Effect.as({ ok: true as const }),
                        Effect.catch((cancelError) =>
                          Effect.succeed({ ok: false as const, error: cancelError.message }),
                        ),
                      )
                    : Effect.succeed({ ok: false as const, error: error.message }),
                ),
              );
            toolResults.push(
              dismissed.ok
                ? {
                    tool: "dismiss_question",
                    ok: true,
                    summary: `Dismissed pending question on "${threadLabel}".`,
                    environmentId: localEnvironmentId,
                    threadId,
                  }
                : {
                    tool: "dismiss_question",
                    ok: false,
                    summary: dismissed.error,
                    environmentId: localEnvironmentId,
                    threadId,
                  },
            );
          } else {
            clientActions.push({
              type: "dismiss-question",
              environmentId,
              threadId,
              requestId,
            });
            toolResults.push({
              tool: "dismiss_question",
              ok: true,
              summary: `Forwarded dismiss for "${threadLabel}".`,
              environmentId,
              threadId,
            });
          }
          break;
        }

        case "navigate_thread": {
          const target = yield* resolveThread(action.threadId, action.threadTitle);
          const environmentId = action.environmentId ?? target?.environmentId ?? defaultEnvId;
          const threadId = target?.threadId ?? action.threadId;
          if (environmentId && threadId) {
            clientActions.push({ type: "navigate-thread", environmentId, threadId });
          }
          break;
        }

        case "navigate_route": {
          clientActions.push({ type: "navigate-route", to: action.to });
          break;
        }

        case "insert_dictation": {
          clientActions.push({
            type: "insert-dictation",
            text: action.text,
            ...(action.autoSend !== undefined ? { autoSend: action.autoSend } : {}),
          });
          break;
        }

        case "focus_window": {
          clientActions.push({ type: "focus-window" });
          break;
        }
      }
    }

    let spokenReply = plan.spokenReply;
    let displayReply = plan.displayReply;
    let expectFollowUp = plan.expectFollowUp;
    const launchLine = voiceLaunchLine(proposedLaunches);
    if (launchLine)
      clientActions.push({
        type: "launch-thread",
        line: launchLine,
        launches: proposedLaunches.map(({ launch }) => launch),
      });

    if (hooks !== undefined && (toolResults.length > 0 || clientActions.length > 0)) {
      yield* hooks.onToolResults(toolResults, clientActions);
    }

    // One follow-up pass when read_thread, search_workspace, or read_project_file fetched detail
    // the initial plan could not see.
    if (
      readThreadExcerpts.length > 0 ||
      workspaceSearches.length > 0 ||
      projectFileExcerpts.length > 0
    ) {
      const followUpSpoken = spokenStreamer(
        planSpoken.spoken().length > 0 ? undefined : hooks,
        () => true,
      );
      const followUpRaw = yield* runLlm({
        systemPrompt: VOICE_ASSISTANT_SYSTEM_PROMPT,
        userPrompt: buildFollowUpSynthesisPrompt({
          utterance,
          threadExcerpts: readThreadExcerpts,
          workspaceSearches,
          projectFiles: projectFileExcerpts,
          otherToolResults: toolResults.filter(
            (result) =>
              result.tool !== "read_thread" &&
              result.tool !== "search_workspace" &&
              result.tool !== "read_project_file",
          ),
        }),
        expectJson: true,
        directTimeoutMs: DIRECT_TURN_TIMEOUT_MS,
        fallbackTimeoutMs: FALLBACK_TURN_TIMEOUT_MS,
        onText: followUpSpoken.onText,
      }).pipe(Effect.option);

      if (Option.isSome(followUpRaw)) {
        const followUpPlan = parseVoiceAssistantPlan(followUpRaw.value);
        if (followUpPlan.spokenReply) {
          spokenReply = followUpPlan.spokenReply;
          displayReply = followUpPlan.displayReply || followUpPlan.spokenReply;
          expectFollowUp = followUpPlan.expectFollowUp;
        }
      } else {
        const first = readThreadExcerpts[0];
        const latestMsg = first?.messages[first.messages.length - 1]?.text;
        if (first) {
          spokenReply = latestMsg
            ? sanitizeSpeechText(`${first.title} is ${first.status}. ${latestMsg}`, 280)
            : `${first.title} is currently ${first.status}.`;
          displayReply = spokenReply;
        } else if (workspaceSearches[0]) {
          const search = workspaceSearches[0];
          const topFile = search.fileHits[0];
          const topThread = search.threadHits[0];
          spokenReply = topFile
            ? sanitizeSpeechText(
                `I found matching details in ${topFile.projectTitle}. ${topFile.snippet}`,
                280,
              )
            : topThread
              ? sanitizeSpeechText(`I found a matching thread called ${topThread.title}.`, 240)
              : `I searched your workspace for ${search.query} but didn't find a strong match.`;
          displayReply = spokenReply;
        } else if (projectFileExcerpts[0]) {
          const file = projectFileExcerpts[0];
          spokenReply = sanitizeSpeechText(file.content, 280);
          displayReply = spokenReply;
        }
      }
    }

    const failedTools = toolResults.filter((result) => !result.ok);
    const succeededTools = toolResults.filter((result) => result.ok);
    if (failedTools.length > 0 && succeededTools.length === 0 && clientActions.length === 0) {
      const errorNote = sanitizeSpeechText(failedTools[0]?.summary ?? "That action failed.", 220);
      spokenReply = `I ran into a problem: ${errorNote}`;
      displayReply = failedTools.map((result) => result.summary).join(" ");
    }

    if (launchLine) {
      spokenReply = launchLine;
      displayReply = launchLine;
      expectFollowUp = false;
    }

    if (plan.route !== "dictation" && !spokenReply) {
      spokenReply =
        succeededTools.length > 0
          ? sanitizeSpeechText(succeededTools.map((result) => result.summary).join(" "), 260)
          : "Done.";
    }
    if (!displayReply) {
      displayReply = spokenReply || utterance;
    }

    return {
      route: plan.route,
      spokenReply,
      displayReply,
      expectFollowUp,
      toolResults,
      clientActions,
    } satisfies VoiceAssistantTurnResponse;
  });

  const handleTurn: VoiceAssistantService["Service"]["handleTurn"] = (req) =>
    runTurn(req, undefined);
  const streamTurn: VoiceAssistantService["Service"]["streamTurn"] = (req, hooks) =>
    runTurn(req, hooks);

  const generateBriefing: VoiceAssistantService["Service"]["generateBriefing"] = Effect.fn(
    "VoiceAssistantService.generateBriefing",
  )(function* (req) {
    const fallback = buildDeterministicBriefing(req);
    if (req.kind === "approval" || req.kind === "question") {
      return fallback;
    }

    const richSource = req.latestAssistantMessage?.trim() || req.detail?.trim() || "";
    if (richSource.length < 40) {
      return fallback;
    }

    const userPrompt = [
      `Event kind: ${req.kind}`,
      `Thread: ${req.threadTitle}`,
      ...(req.projectTitle ? [`Project: ${req.projectTitle}`] : []),
      ...(req.count && req.count > 1 ? [`Total threads in batch: ${req.count}`] : []),
      ...(req.extraTitles && req.extraTitles.length > 0
        ? [`Other threads: ${req.extraTitles.join(", ")}`]
        : []),
      ...(req.detail ? [`Detail: ${truncate(req.detail, 400)}`] : []),
      ...(req.latestAssistantMessage
        ? [`Latest assistant output:\n${truncate(req.latestAssistantMessage, 1400)}`]
        : []),
    ].join("\n");

    const condensed = yield* runLlm({
      systemPrompt: BRIEFING_SYSTEM_PROMPT,
      userPrompt,
      expectJson: false,
      directTimeoutMs: BRIEFING_LLM_TIMEOUT_MS,
      fallbackTimeoutMs: BRIEFING_LLM_TIMEOUT_MS,
    }).pipe(Effect.option);

    if (Option.isNone(condensed)) {
      return fallback;
    }
    const spokenText = sanitizeSpeechText(condensed.value, 320);
    if (!spokenText) {
      return fallback;
    }
    return {
      spokenText,
      shortLabel: fallback.shortLabel,
      expectFollowUp: req.kind === "failed" || spokenText.endsWith("?"),
    } satisfies VoiceBriefingResponse;
  });

  const runtimeWorkspace = Effect.fn("VoiceAssistantService.runtimeWorkspace")(function* (
    activeThreadId: string | null,
  ) {
    const localEnvironmentId = yield* serverEnvironment.getEnvironmentId;
    if (activeThreadId !== null) {
      return yield* voiceChatContext({
        environmentId: localEnvironmentId,
        threadId: activeThreadId,
        projectService,
        threadManagement,
      });
    }
    return yield* hydrateVoiceWorkspaceContext({
      reqContext: {
        activeEnvironmentId: localEnvironmentId,
        activeThreadId,
        activeRoute: null,
        mainWindowFocused: false,
        composerFocused: false,
        projects: [],
        threads: [],
        pendingApprovals: [],
        pendingQuestions: [],
      },
      localEnvironmentId,
      projectService,
      threadManagement,
    });
  });

  const providerLabel = (driver: string | undefined) =>
    driver === "codex" ? "Codex" : isClaudeCodeDriver(driver) ? "Claude" : (driver ?? "agent");

  const botStore = Option.getOrUndefined(
    yield* Effect.serviceOption(MatterBotStore.MatterBotStore),
  );
  const botPersona = Effect.fn("VoiceAssistantService.botPersona")(function* (botId: string) {
    if (!botStore) return null;
    const bot = yield* botStore.get(botId).pipe(Effect.orElseSucceed(() => null));
    if (!bot || bot.archivedAt !== null) return null;
    return {
      id: bot.id,
      name: bot.name,
      rolePrompt: bot.rolePrompt,
      voice: bot.voice ?? null,
    } satisfies VoiceBotPersona;
  });

  const directTools = yield* makeVoiceDirectTools;

  const runtime = {
    environmentId: serverEnvironment.getEnvironmentId,
    botPersona,
    checkEmail: directTools.checkEmail,
    checkCalendar: directTools.checkCalendar,
    webSearch: directTools.webSearch,
    dispatchBot: (input) =>
      directTools.dispatchBot({
        ...input,
        threadManagement,
      }),
    work: Effect.fn("VoiceAssistantService.voiceWork")(
      function* (event: MatterVoiceWork, cancel: boolean) {
        if (event.environmentId !== (yield* serverEnvironment.getEnvironmentId)) return null;
        const threadId = ThreadId.make(event.threadId);
        const [run] = yield* sql<{
          project_id: string;
          run_id: string;
          status: string;
          request_id: string | null;
          answer: string | null;
          quick: string | null;
        }>`SELECT t.project_id, r.run_id, r.status,
          (SELECT q.runtime_request_id FROM orchestration_v2_projection_runtime_requests q
            WHERE q.thread_id=r.thread_id AND q.status='pending'
              AND q.node_id=json_extract(r.payload_json,'$.rootNodeId')
            ORDER BY q.created_at, q.runtime_request_id LIMIT 1) request_id,
          CASE WHEN r.status='completed' THEN
            (SELECT json_extract(m.payload_json,'$.text') FROM orchestration_v2_projection_messages m
              WHERE m.run_id=r.run_id AND m.thread_id=r.thread_id AND m.role='assistant' AND m.streaming=0
                AND instr(m.message_id, ${SIDE_ANSWER_ID})=0
              ORDER BY m.created_at DESC,m.message_id DESC LIMIT 1) END answer,
          (SELECT json_group_array(json_object('id', m.message_id, 'text', json_extract(m.payload_json,'$.text')))
            FROM orchestration_v2_projection_messages m
            WHERE m.run_id=r.run_id AND m.thread_id=r.thread_id AND m.role='assistant' AND m.streaming=0
              AND instr(m.message_id, ${SIDE_ANSWER_ID})>0) quick
          FROM orchestration_v2_projection_runs r JOIN orchestration_v2_projection_threads t USING(thread_id)
          WHERE r.thread_id=${threadId} AND t.deleted_at IS NULL AND r.run_id=COALESCE(
            (SELECT m.run_id FROM orchestration_v2_projection_runs q
              JOIN orchestration_v2_projection_messages m
                ON m.message_id=json_extract(q.payload_json,'$.userMessageId') AND m.thread_id=q.thread_id
              WHERE q.run_id=${event.runId} AND q.status='cancelled'), ${event.runId})`.pipe(
          readOnly,
        );
        if (!run) return null;
        const status = run.status;
        const quick = voiceQuickAnswers(run.quick);
        // Queued words sent into a running turn cancel their own run; the turn they joined answers.
        const moved = run.run_id === event.runId ? {} : { runId: run.run_id };
        if (status === "completed") {
          return { status, summary: run.answer ?? "", isAnswer: true, quick, ...moved } as const;
        }
        if (status === "failed" || status === "rolled_back") return { status: "failed" } as const;
        if (status === "cancelled" || status === "interrupted")
          return { status: "cancelled" } as const;
        if (cancel) {
          const result = yield* threadManagement.interruptThread({
            projectId: ProjectId.make(run.project_id),
            threadId,
            runId: RunId.make(run.run_id),
            commandId: CommandId.make("voice-stop:" + run.run_id),
          });
          if (result.type === "already_terminal") {
            return {
              status:
                result.run.status === "completed"
                  ? "completed"
                  : result.run.status === "failed"
                    ? "failed"
                    : "cancelled",
            } as const;
          }
          return { status: "cancelling" } as const;
        }
        if (run.request_id)
          return { status: "needsInput", requestId: run.request_id, ...moved } as const;
        return { status: status === "queued" ? "queued" : "running", quick, ...moved } as const;
      },
      Effect.orElseSucceed(() => null),
    ),

    openRouterKey: settingsService.getSettings.pipe(
      Effect.flatMap((settings) => {
        const source = settings.cloudSpeechCredentials.openrouter;
        return source
          ? requireSettingsSecret(secretResolver, source).pipe(
              Effect.map((key) => key.trim() || null),
            )
          : Effect.succeed(null);
      }),
      Effect.orElseSucceed(() => null),
    ),
    workspace: runtimeWorkspace,
    delegationTarget: Effect.fn("VoiceAssistantService.runtimeDelegationTarget")(function* (
      requestedDriver: string | null,
      activeThreadId: string | null,
    ) {
      const [settings, providers] = yield* Effect.all([
        settingsService.getSettings.pipe(Effect.orElseSucceed(() => null)),
        providerRegistry.getProviders,
      ]);
      const target = yield* chooseVoiceInstance(
        settings,
        providers,
        requestedDriver,
        activeThreadId,
      );
      if (!target.ok)
        return {
          ok: false,
          label: providerLabel(requestedDriver ?? undefined),
          reason:
            target.reason === "excluded"
              ? `${providerLabel(requestedDriver ?? undefined)} is excluded from delegation, so I won't start it there.`
              : "No agent account can take that right now.",
        };
      const provider = providers.find((candidate) => candidate.instanceId === target.instanceId);
      return { ok: true, label: providerLabel(provider?.driver) };
    }),
    launchThread: Effect.fn("VoiceAssistantService.runtimeLaunchThread")(function* (input: {
      readonly task: string;
      readonly project: string | null;
      readonly requestedDriver: string | null;
      readonly activeThreadId: string | null;
      readonly global?: { projectId: ProjectId; actionId: string; deadlineMs: number };
    }) {
      if (yield* benchBlocksLaunch) return { ok: false, spoken: BENCH_REFUSAL };
      const context = yield* runtimeWorkspace(input.activeThreadId);
      if (input.activeThreadId !== null && context.projects.length === 0)
        return { ok: false, spoken: "I can’t reach this chat’s project right now." };
      const wanted = input.project?.trim().toLowerCase() ?? "";
      const named = wanted
        ? (context.projects.find((project) => project.title.toLowerCase() === wanted) ??
          context.projects.find((project) => project.title.toLowerCase().includes(wanted)))
        : undefined;
      if (wanted && !named)
        return { ok: false, spoken: `I couldn't find the ${input.project} project.` };
      const activeProjectId = context.threads.find(
        (thread) => thread.threadId === input.activeThreadId,
      )?.projectId;
      let projectId =
        input.global?.projectId ??
        (named
          ? ProjectId.make(named.id)
          : activeProjectId
            ? ProjectId.make(activeProjectId)
            : undefined);
      if (projectId === undefined) {
        const scratch = yield* managedProjectFolders.ensureScratchProject.pipe(
          Effect.orElseSucceed(() => null),
        );
        projectId = scratch?.projectId;
      }
      if (projectId === undefined)
        return { ok: false, spoken: "I couldn't pick a project for that." };

      const { modelSelection, runtimeMode, project, projectSettings, delegationProblem } =
        yield* resolveLaunchModelAndMode(projectId, input.requestedDriver, input.activeThreadId);
      if (modelSelection === null)
        return {
          ok: false,
          spoken:
            delegationProblem === "excluded"
              ? "That account is excluded from delegation."
              : "No agent account can take that right now.",
        };
      const workspaceStrategy =
        project !== undefined
          ? yield* resolveWorktreeStrategy({
              projectId,
              workspaceRoot: project.workspaceRoot,
              wantWorktree: projectSettings?.defaultThreadEnvMode === "worktree",
              startFromOrigin: projectSettings?.newWorktreesStartFromOrigin ?? true,
            })
          : ({ type: "root" } as const);
      const id = (prefix: string) =>
        random.uuidV4().pipe(Effect.map((uuid) => `${prefix}:${uuid}`));
      const action = input.global?.actionId;
      const threadId = ThreadId.make(
        action ? "thread:global-voice:" + action : yield* id("thread"),
      );
      const messageId = MessageId.make(
        action ? "message:global-voice:" + action : yield* id("message"),
      );
      if (input.global && (yield* Clock.currentTimeMillis) >= input.global.deadlineMs)
        return { ok: false, spoken: "Request expired." };
      const launched = yield* threadLaunch
        .launch({
          commandId: CommandId.make(
            action ? "voice-thread-launch:" + action : yield* id("voice-thread-launch"),
          ),
          threadId,
          projectId,
          title: "New thread",
          generateTitle: true,
          modelSelection,
          runtimeMode,
          interactionMode: "default",
          workspaceStrategy,
          initialMessage: {
            messageId,
            text: input.task,
            attachments: [],
          },
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(
          Effect.map(({ projection }) => {
            const run = projection.runs.find((r) => r.userMessageId === messageId);
            return {
              ok: true as const,
              spoken: "Started.",
              threadId,
              messageId,
              ...(run ? { runId: run.id } : {}),
            };
          }),
          Effect.catch((error) =>
            Effect.succeed({ ok: false as const, spoken: `I couldn't start it: ${error.message}` }),
          ),
        );
      return launched;
    }),
  } satisfies VoiceRuntimeWorkspaceHooks;

  // One writer at a time, and the file read once: every later read is served from memory.
  const transcriptLock = yield* Semaphore.make(1);
  let transcriptCache: VoiceTranscriptFile | null = null;
  const config = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const transcriptFile = Option.isSome(config)
    ? yield* StateFile.make({
        filePath: path.join(config.value.stateDir, VOICE_TRANSCRIPTS_FILENAME),
        empty: EMPTY_VOICE_TRANSCRIPTS,
        decode: (json) => {
          if (typeof json.threads !== "object" || json.threads === null)
            throw new Error("No voice transcripts.");
          return decodeVoiceTranscriptFile(json);
        },
      })
    : null;
  const loadTranscripts = Effect.gen(function* () {
    const file =
      transcriptCache ?? (transcriptFile ? yield* transcriptFile.read : EMPTY_VOICE_TRANSCRIPTS);
    transcriptCache = file;
    return file;
  });
  const readTranscript = Effect.fn("VoiceAssistantService.readTranscript")(function* (
    threadId: string,
  ) {
    const file = yield* loadTranscripts.pipe(
      transcriptLock.withPermits(1),
      Effect.catch((error) =>
        Effect.logWarning(error.message).pipe(Effect.as(EMPTY_VOICE_TRANSCRIPTS)),
      ),
    );
    return file.threads[threadId]?.messages ?? [];
  });
  const upsertTranscript = Effect.fn("VoiceAssistantService.upsertTranscript")(
    function* (threadId: string, message: VoiceTranscriptMessage) {
      const next = upsertVoiceTranscriptMessage(
        yield* loadTranscripts,
        threadId,
        message,
        DateTime.formatIso(yield* DateTime.now),
      );
      if (transcriptFile) yield* transcriptFile.write(encodeVoiceTranscriptFile(next));
      transcriptCache = next;
    },
    Effect.catch((error) =>
      Effect.logWarning("Voice transcript not saved", { error: String(error) }),
    ),
    transcriptLock.withPermits(1),
  );
  const transcripts = { read: readTranscript, upsert: upsertTranscript };

  const threadAction = makeThreadAction(
    threadManagement,
    projectService,
    serverEnvironment.getEnvironmentId,
    runtime.launchThread,
  );
  const sendToNamed = Effect.fn("VoiceAssistantService.sendToNamed")(
    function* (
      input: Parameters<NonNullable<VoiceRuntimeWorkspaceHooks["sendToNamed"]>>[0],
      linked: Parameters<typeof threadAction>[1],
    ) {
      const { name, kind, text, activeThreadId, ...ids } = input;
      const active = activeThreadId
        ? yield* threadManagement.getThreadShell(ThreadId.make(activeThreadId))
        : null;
      // Its own title, said out loud, still means the agent being talked to.
      if (kind === "thread" && active && voiceNameMatches(name, active.title)) return null;
      const bot = yield* directTools.findBot(name);
      if (bot) {
        const sent = yield* directTools.dispatchBot({
          task: text,
          preferredBot: bot.id,
          linkedRequests: linked,
          threadManagement,
        });
        if (!sent.ok) return { sent: false, spoken: sent.spoken };
        return {
          sent: true,
          spoken: sent.spoken,
          threadId: sent.threadId,
          queued: sent.queued,
          ...(sent.runId ? { runId: sent.runId } : {}),
        };
      }
      if (kind === "bot") return null;
      const request = {
        ...ids,
        type: "global-action",
        target: { kind: "general" },
        deadlineMs: (yield* Clock.currentTimeMillis) + 5000,
      } as const;
      const listed = yield* threadAction(
        { ...request, operation: "list_threads", phase: "resolve" },
        linked,
      );
      const destination = pickVoiceName(
        name,
        (listed.candidates ?? []).filter((candidate) => candidate.threadId !== activeThreadId),
        (candidate) => candidate.displayName,
      );
      if (!destination) return null;
      const result = yield* threadAction(
        { ...request, operation: "send_to_thread", phase: "execute", destination, text },
        linked,
      );
      if (result.outcome === "failed") return { sent: false, spoken: result.summary };
      if (result.outcome !== "ok" || !result.receipt?.runId)
        return { sent: null, spoken: "I couldn't verify delivery. Check that chat." };
      return {
        sent: true,
        spoken: `I sent that to ${destination.displayName}.`,
        threadId: result.receipt.threadId,
        runId: result.receipt.runId,
        queued: result.receipt.delivery === "queued",
      };
    },
    // Nothing was sent: the words go to the chat they were said in.
    Effect.orElseSucceed(() => null),
  );

  return VoiceAssistantService.of({
    handleTurn,
    streamTurn,
    generateBriefing,
    runtime: {
      ...runtime,
      scopedAction: (scope) =>
        makeThreadAction(
          threadManagement,
          projectService,
          serverEnvironment.getEnvironmentId,
          runtime.launchThread,
          scope,
        ),
      sendToNamed,
    },
    threadAction,
    transcripts,
  });
});

export const layer = Layer.effect(VoiceAssistantService, make);
