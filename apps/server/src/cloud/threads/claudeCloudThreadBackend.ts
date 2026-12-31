import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ClaudeCloudOpenRequest,
  ClaudeCloudRemoteSession,
} from "@t3tools/contracts/matterClaudeCloud";
import { claudeCloudAccountInstanceId } from "@t3tools/contracts/matterClaudeCloudInstances";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ClaudeCloudUploadedFile } from "../ClaudeCloudSessionsApi.ts";
import type { ClaudeCloudCommitStyle } from "./claudeCloudCommits.ts";
import { ClaudeCloudError, type ClaudeCloudThreadLaunch } from "../ClaudeCloudService.ts";

/** Which remote session a Claude Cloud thread runs in, and how much of it the thread has read. */
export const ClaudeCloudThreadBinding = Schema.Struct({
  version: Schema.Literal(1),
  nativeThreadId: Schema.String,
  /** Null until the CLI reports the session: a launch that failed is tried again. */
  sessionId: Schema.NullOr(Schema.String),
  /** The signed-in Claude account that owns the session. */
  instanceId: ProviderInstanceId,
  threadId: Schema.String,
  /** The newest event old enough that nothing can still land before it. */
  cursor: Schema.NullOr(Schema.String),
  /** Events already delivered after the cursor. */
  seen: Schema.Array(Schema.String),
  permissionMode: Schema.String,
  model: Schema.NullOr(Schema.String),
  effort: Schema.NullOr(Schema.String),
  /** The uuid the CLI gave the launch prompt, and the one the thread knows it by. */
  launchPrompt: Schema.NullOr(
    Schema.Struct({ offered: Schema.String, remote: Schema.NullOr(Schema.String) }),
  ),
  /** A Stop whose turn had not ended when the thread let go; its leftovers are skipped. */
  skipToResult: Schema.Boolean,
  /** Started outside Matter: its prompts are the user's until they pick Full access. */
  asksUser: Schema.optionalKey(Schema.Boolean),
  /** Whom the session was last told to commit as; missing when Matter didn't start it. */
  author: Schema.optionalKey(Schema.String),
  /** The turn the session was in when last read, so a reopened thread can take it up again. */
  turn: Schema.optionalKey(
    Schema.Struct({
      active: Schema.Boolean,
      tasks: Schema.Array(Schema.String),
      answering: Schema.Array(Schema.String),
      unread: Schema.Array(
        Schema.Struct({
          uuid: Schema.String,
          offered: Schema.String,
          logged: Schema.Boolean,
          text: Schema.optionalKey(Schema.String),
          remote: Schema.optionalKey(Schema.String),
          stopped: Schema.optionalKey(Schema.Boolean),
        }),
      ),
      /** Tool calls whose results are still to come, which a reopened thread has to be told again. */
      calls: Schema.optionalKey(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
      /** The event of the turn's newest reply so far. */
      reply: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
});
export type ClaudeCloudThreadBinding = typeof ClaudeCloudThreadBinding.Type;

export type ClaudeCloudEvent = Readonly<Record<string, unknown>>;

export interface ClaudeCloudWorkspaceShare {
  /** Tells the session to pull, or null. */
  readonly forSession: string | null;
  /** Tells the user what the session can't see, or null. */
  readonly forUser: string | null;
}

export interface ClaudeCloudThreadBackend {
  /** Gives the thread a worktree of its own that follows the session's branch. */
  readonly prepareWorkspace: (threadId: ThreadId, runId: RunId) => Effect.Effect<void>;
  /** Brings that worktree to what the session has pushed. */
  readonly syncWorkspace: (input: {
    readonly threadId: ThreadId;
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
  }) => Effect.Effect<void>;
  /** Before a follow-up: what the user changed in the worktree since the session last pushed. */
  readonly shareWorkspace: (input: {
    readonly threadId: ThreadId;
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
  }) => Effect.Effect<ClaudeCloudWorkspaceShare>;
  readonly launch: (input: {
    readonly threadId: ThreadId;
    readonly instanceId: ProviderInstanceId;
    readonly cwd: string;
    readonly title?: string | undefined;
    readonly prompt: string;
    readonly permissionMode: string;
    readonly model?: string | undefined;
    readonly effort?: string | undefined;
  }) => Effect.Effect<ClaudeCloudThreadLaunch, ClaudeCloudError>;
  /** The session has its checkout, so the branch Matter made for the launch can go. */
  readonly noteCheckout: (threadId: ThreadId) => Effect.Effect<void>;
  readonly listEventsAfter: (input: {
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
    readonly afterId: string | null;
  }) => Effect.Effect<ReadonlyArray<ClaudeCloudEvent>, ClaudeCloudError>;
  /** Sends the user's message through the CLI, which the session takes as the user's own. */
  readonly sendPrompt: (input: {
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
    readonly prompt: string;
  }) => Effect.Effect<void, ClaudeCloudError>;
  readonly postEvents: (input: {
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
    readonly events: ReadonlyArray<Record<string, unknown>>;
  }) => Effect.Effect<void, ClaudeCloudError>;
  /** Uploads a file attached in Matter for a session to download, or answers null. */
  readonly uploadAttachment: (input: {
    readonly instanceId: ProviderInstanceId;
    readonly path: string;
    readonly name: string;
  }) => Effect.Effect<ClaudeCloudUploadedFile | null, ClaudeCloudError>;
  /** A text file attached in Matter, or null when it isn't one or lies outside its attachments. */
  readonly readAttachment: (path: string) => Effect.Effect<string | null>;
  /** How the user commits in the checkout the thread runs from. */
  readonly commitStyle: (input: {
    readonly cwd: string;
    readonly instanceId: ProviderInstanceId;
  }) => Effect.Effect<ClaudeCloudCommitStyle>;
  /** Stops the session once Claude can be reached, also after a restart. */
  readonly stopLater: (input: {
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
  }) => Effect.Effect<void>;
  /** Sends a stop still owed to the session, which must reach it before a new message does. */
  readonly settleStop: (sessionId: string) => Effect.Effect<void, ClaudeCloudError>;
  /** An archived session refuses messages and has no turn left to stop. */
  readonly isArchived: (input: {
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
  }) => Effect.Effect<boolean, ClaudeCloudError>;
  readonly unarchive: (sessionId: string) => Effect.Effect<void, ClaudeCloudError>;
  /** Whether the thread kept the reply a session event gave it. */
  readonly keptReply: (threadId: ThreadId, uuid: string) => Effect.Effect<boolean>;
  /** Adds a message the user typed on claude.ai or their phone to the thread, once. */
  readonly takePrompt: (input: {
    readonly threadId: ThreadId;
    readonly nativeThreadId: string;
    readonly uuid: string;
    readonly text: string;
  }) => Effect.Effect<void>;
  /** The thread of any session, made from it the first time it is opened. */
  readonly openSession: (
    input: ClaudeCloudOpenRequest & { readonly sessionId: string },
  ) => Effect.Effect<ThreadId, ClaudeCloudError>;
  /**
   * A list read showed this session, which may have moved on without its thread. Answers whether
   * it has one: a session whose import was cut off is still to be opened.
   */
  readonly noticeSession: (session: ClaudeCloudRemoteSession) => Effect.Effect<boolean>;
  readonly rename: (input: {
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
    readonly title: string;
  }) => Effect.Effect<void, ClaudeCloudError>;
  /** The branch the session works on, the only one it may push without asking. */
  readonly ownBranch: (input: {
    readonly sessionId: string;
    readonly instanceId: ProviderInstanceId;
  }) => Effect.Effect<string | null, ClaudeCloudError>;
  /** Why the user's rules keep agents from sending work to this account, or null. */
  readonly delegationRefusal: (instanceId: ProviderInstanceId) => Effect.Effect<string | null>;
  /** Whether Matter answers prompts that stay inside the session's sandbox. */
  readonly answersPrompts: Effect.Effect<boolean>;
  readonly readBinding: (nativeThreadId: string) => Effect.Effect<ClaudeCloudThreadBinding | null>;
  readonly writeBinding: (binding: ClaudeCloudThreadBinding) => Effect.Effect<void>;
}

/** The thread each bound session belongs to, by session id. */
const threadsBySession = new Map<string, { threadId: string; nativeThreadId: string }>();

export const noteClaudeCloudBinding = (
  binding: Pick<ClaudeCloudThreadBinding, "sessionId" | "threadId" | "nativeThreadId">,
): void => {
  if (binding.sessionId === null) return;
  const { threadId, nativeThreadId } = binding;
  threadsBySession.set(binding.sessionId, { threadId, nativeThreadId });
};

export const claudeCloudThreadOf = (sessionId: string): string | undefined =>
  threadsBySession.get(sessionId)?.threadId;

export const claudeCloudNativeThreadOf = (sessionId: string): string | undefined =>
  threadsBySession.get(sessionId)?.nativeThreadId;

/** Every session a thread has run in; switching accounts starts another. */
export const claudeCloudSessionsOf = (threadId: string): ReadonlyArray<string> =>
  [...threadsBySession].flatMap(([sessionId, bound]) =>
    bound.threadId === threadId ? [sessionId] : [],
  );

/** Wakes the open reader of a thread's session, by native thread id. */
const readers = new Map<string, Effect.Effect<void>>();

export const claudeCloudReaders = {
  add: (nativeThreadId: string, wake: Effect.Effect<void>): void => {
    readers.set(nativeThreadId, wake);
  },
  remove: (nativeThreadId: string, wake: Effect.Effect<void>): void => {
    if (readers.get(nativeThreadId) === wake) readers.delete(nativeThreadId);
  },
  get: (nativeThreadId: string): Effect.Effect<void> | undefined => readers.get(nativeThreadId),
};

const TYPED_PROMPT = "claude-cloud-prompt:";
/** A message typed on claude.ai is in the thread under an id made from the session's own event. */
export const typedPromptMessageId = (uuid: string): string => `${TYPED_PROMPT}${uuid}`;

const typedPrompts = new Map<string, string>();
const MAX_TYPED_PROMPTS = 100;

/** Ties the uuid a prompt is offered under to the session event the message came from, if any. */
export const noteTypedPrompt = (offered: string, messageId: string): void => {
  if (!messageId.startsWith(TYPED_PROMPT)) return;
  typedPrompts.set(offered, messageId.slice(TYPED_PROMPT.length));
  if (typedPrompts.size > MAX_TYPED_PROMPTS) {
    typedPrompts.delete(typedPrompts.keys().next().value!);
  }
};

export const typedPromptOf = (offered: string): string | undefined => typedPrompts.get(offered);

let registered: ClaudeCloudThreadBackend | null = null;

/** The add-on's layer registers itself while it runs, so provider drivers need no dependency. */
export function registerClaudeCloudThreadBackend(backend: ClaudeCloudThreadBackend | null): void {
  registered = backend;
}

/** `delegate_task` follows the user's Claude Cloud rules, as `claude_cloud_launch` does. */
export const claudeCloudDelegationRefusal = (
  target: ProviderInstanceId | undefined,
): Effect.Effect<string | null> => {
  const account = target === undefined ? undefined : claudeCloudAccountInstanceId(target);
  return account === undefined || registered === null
    ? Effect.succeed(null)
    : registered.delegationRefusal(account);
};

/** Runs before a turn reads its thread, so the turn starts in the session's own worktree. */
export const prepareClaudeCloudWorkspace = (
  threadId: ThreadId,
  runId: RunId,
): Effect.Effect<void> =>
  Effect.suspend(() => registered?.prepareWorkspace(threadId, runId) ?? Effect.void);

export const noticeClaudeCloudSession = (
  session: ClaudeCloudRemoteSession,
): Effect.Effect<boolean> =>
  Effect.suspend(() => registered?.noticeSession(session) ?? Effect.succeed(true));

/** Providers can open before the add-on's layer has started, so this waits a moment for it. */
export const claudeCloudThreadBackend = Effect.gen(function* () {
  for (let attempt = 0; registered === null && attempt < 50; attempt += 1) {
    yield* Effect.sleep("200 millis");
  }
  return (
    registered ??
    (yield* new ClaudeCloudError({
      code: "addon_disabled",
      message: "Claude Cloud isn't running on this machine.",
    }))
  );
});
