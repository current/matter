import {
  DEFAULT_ISLAND_SETTINGS,
  type IslandPendingApproval,
  type IslandRequest,
  type IslandSnapshot,
  type IslandThread,
} from "../../../../matter/island/types.ts";

export function makeIslandThread(overrides: Partial<IslandThread> = {}): IslandThread {
  const key = overrides.key ?? "env:thread";
  const [environmentId = "env", threadId = "thread"] = key.split(":");
  return {
    key,
    environmentId,
    threadId,
    title: `Thread ${threadId}`,
    projectTitle: null,
    projectIcon: null,
    providerKind: "claudeAgent",
    providerName: "Claude",
    status: "running",
    phase: "thinking",
    phaseLabel: "Thinking",
    detail: null,
    startedAt: 0,
    finishedAt: null,
    plan: null,
    requests: [],
    ...overrides,
  };
}

export function makeIslandApprovalRequest(
  overrides: Partial<IslandPendingApproval> = {},
): IslandRequest {
  return { kind: "approval", ...makeIslandApproval(overrides) };
}

export function makeIslandApproval(
  overrides: Partial<IslandPendingApproval> = {},
): IslandPendingApproval {
  return {
    environmentId: "env",
    threadId: "thread",
    threadTitle: "Thread thread",
    requestId: "request-1",
    requestKind: "command",
    title: "Bash",
    detail: "pnpm test",
    reason: null,
    canRespond: true,
    options: [
      { decision: "accept", label: "Allow once" },
      { decision: "decline", label: "Deny" },
    ],
    ...overrides,
  };
}

export function makeIslandSnapshot(overrides: Partial<IslandSnapshot> = {}): IslandSnapshot {
  return {
    theme: "dark",
    mainWindowFocused: false,
    settings: { ...DEFAULT_ISLAND_SETTINGS, enabled: true },
    threads: [],
    selectedThread: null,
    canStartThread: true,
    canCreateTask: true,
    localEnvironmentId: "env",
    voice: {
      phase: "idle",
      level: 0,
      previewCommitted: "",
      previewTentative: "",
      draftText: "",
      draftRevision: 0,
      error: null,
      available: true,
    },
    assistant: {
      mode: "smart",
      phase: "idle",
      handsFreeActive: false,
      muted: false,
      speaking: false,
      outputLevel: 0,
      liveTranscript: "",
      statusLabel: null,
      lastReply: null,
      lastToolResults: [],
      recentTurns: [],
      activeBriefingLabel: null,
      pendingBriefingCount: 0,
      error: null,
    },
    voiceSession: null,
    ...overrides,
  };
}
