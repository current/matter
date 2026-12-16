import type {
  VoiceWorkspaceContext,
  VoiceWorkspaceThreadSummary,
} from "../../../../../matter/voice-assistant/types.ts";

const STATUS_WORDS: Record<VoiceWorkspaceThreadSummary["status"], string> = {
  running: "working",
  approval: "waiting for your approval",
  input: "waiting for your answer",
  done: "finished",
  failed: "failed",
  limited: "hit a usage limit",
  idle: "idle",
};

const mainThreads = (context: VoiceWorkspaceContext) =>
  context.threads.filter((thread) => !thread.parentThreadId);

function activeChat(context: VoiceWorkspaceContext) {
  return context.threads.find(
    (thread) =>
      thread.threadId === context.activeThreadId &&
      thread.environmentId === context.activeEnvironmentId,
  );
}

/** A compact workspace paragraph for the voice model's system prompt (about 1–2k characters). */
export function voiceWorkspacePrompt(context: VoiceWorkspaceContext): string {
  if (context.activeThreadId !== null) {
    const chat = activeChat(context);
    if (!chat)
      return "The selected chat is unavailable. Do not guess its contents or substitute other threads.";
    const project =
      chat.projectTitle ??
      context.projects.find((candidate) => !candidate.archived && candidate.id === chat.projectId)
        ?.title ??
      null;
    const pendingApprovals = context.pendingApprovals
      .filter(
        (approval) =>
          approval.threadId === chat.threadId && approval.environmentId === chat.environmentId,
      )
      .slice(0, 3)
      .map((approval) => ({
        kind: approval.requestKind,
        title: approval.title.slice(0, 120),
        ...(approval.reason ? { reason: approval.reason.slice(0, 160) } : {}),
      }));
    const pendingQuestions = context.pendingQuestions
      .filter(
        (question) =>
          question.threadId === chat.threadId && question.environmentId === chat.environmentId,
      )
      .slice(0, 2)
      .flatMap((question) =>
        question.questions.slice(0, 2).map((entry) => ({
          question: entry.question.slice(0, 160),
          ...(entry.options.length > 0 ? { options: entry.options.slice(0, 4) } : {}),
        })),
      );
    return JSON.stringify({
      ...(chat.botName ? { bot: chat.botName } : {}),
      conversation: chat.title.slice(0, 160),
      ...(project ? { project: project.slice(0, 120) } : {}),
      ...(chat.branch ? { branch: chat.branch.slice(0, 80) } : {}),
      status: STATUS_WORDS[chat.status],
      ...(chat.status === "running" ? { generating: true } : {}),
      ...(chat.activeChildCount && chat.activeChildCount > 0
        ? {
            activeSubagents: chat.activeChildCount,
            ...(chat.childTitles && chat.childTitles.length > 0
              ? { subagentTitles: chat.childTitles.slice(0, 5) }
              : {}),
          }
        : {}),
      ...(pendingApprovals.length > 0 ? { pendingApprovals } : {}),
      ...(pendingQuestions.length > 0 ? { pendingQuestions } : {}),
      latestRequest: chat.latestUserMessage,
      latestReply: chat.latestAssistantMessage,
    });
  }
  const projects = context.projects
    .filter((project) => !project.archived)
    .slice(0, 20)
    .map((project) => project.title);
  const threads = mainThreads(context)
    .slice(0, 12)
    .map(
      (thread) =>
        `- ${thread.title}${thread.projectTitle ? ` (${thread.projectTitle})` : ""}: ${STATUS_WORDS[thread.status]}${thread.activeChildCount ? `, ${thread.activeChildCount} subagents` : ""}`,
    );
  return [
    projects.length > 0 ? `Projects: ${projects.join(", ")}.` : "",
    threads.length > 0 ? `Recent threads:\n${threads.join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The spoken thread status, built from the hydrated context without a second model call.
 * `query` narrows it to threads or projects whose names contain the words.
 */
export function voiceThreadStatus(context: VoiceWorkspaceContext, query: string | null): string {
  if (context.activeThreadId !== null) {
    const chat = activeChat(context);
    if (!chat) return "I can’t read this conversation right now.";
    const name =
      chat.botName && chat.botName !== chat.title ? chat.botName + ", " + chat.title : chat.title;
    return name + " is " + STATUS_WORDS[chat.status] + ".";
  }
  const words = (query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(
      (word) => word.length > 2 && !["thread", "threads", "agents", "agent", "the"].includes(word),
    );
  const matches = (thread: VoiceWorkspaceThreadSummary) =>
    words.length === 0 ||
    words.some(
      (word) =>
        thread.title.toLowerCase().includes(word) ||
        (thread.projectTitle ?? "").toLowerCase().includes(word),
    );
  const all = mainThreads(context);
  const filtered = all.filter(matches);
  // A filter that names nothing falls back to the whole picture rather than a dead end.
  const threads = filtered.length > 0 ? filtered : all;
  const needsYou = threads.filter(
    (thread) => thread.status === "approval" || thread.status === "input",
  );
  const running = threads.filter((thread) => thread.status === "running");
  const failed = threads.filter(
    (thread) => thread.status === "failed" || thread.status === "limited",
  );
  const names = (list: ReadonlyArray<VoiceWorkspaceThreadSummary>) =>
    list
      .slice(0, 3)
      .map((thread) => thread.title)
      .join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "");

  const parts: string[] = [];
  if (needsYou.length > 0)
    parts.push(
      `${needsYou.length === 1 ? "One thread needs" : `${needsYou.length} threads need`} you: ${names(needsYou)}.`,
    );
  if (running.length > 0)
    parts.push(
      `${running.length === 1 ? "One is" : `${running.length} are`} working: ${names(running)}.`,
    );
  if (failed.length > 0)
    parts.push(`${names(failed)} ${failed.length === 1 ? "has" : "have"} stopped.`);
  const prefix =
    words.length > 0 && filtered.length === 0 ? "I don't see a thread about that. " : "";
  if (parts.length === 0) return `${prefix}Nothing is running, and nothing needs you.`;
  return `${prefix}${parts.join(" ")}`;
}

/** Project names for speech recognition keyterms. */
export function voiceWorkspaceKeyterms(context: VoiceWorkspaceContext): ReadonlyArray<string> {
  return context.projects.filter((project) => !project.archived).map((project) => project.title);
}
