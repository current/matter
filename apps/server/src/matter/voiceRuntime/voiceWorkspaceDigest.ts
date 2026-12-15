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
    return JSON.stringify({
      bot: chat.botName,
      conversation: chat.title.slice(0, 160),
      project: chat.projectTitle?.slice(0, 120),
      status: STATUS_WORDS[chat.status],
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
