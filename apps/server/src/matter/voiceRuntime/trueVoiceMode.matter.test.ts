import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import type { VoiceRuntimeServerMessage } from "../../../../../matter/voice-assistant/runtimeProtocol.ts";
import { MatterBotMacAppsService } from "../bots/macApps/MatterBotMacAppsService.ts";
import { MatterBotService } from "../bots/MatterBotService.ts";
import { MatterBotStore } from "../bots/MatterBotStore.ts";
import {
  isUnsafeVoiceBackgroundRequest,
  VoiceRuntimeSession,
  type VoiceRuntimeDeps,
} from "./VoiceRuntimeSession.ts";
import {
  cleanSpokenSnippet,
  computeCalendarRange,
  formatCalendarToolResult,
  formatEmailToolResult,
  formatWebSearchToolResult,
  friendlySender,
  makeVoiceDirectTools,
  NO_CALENDAR_CONNECTED_SPOKEN,
  NO_EMAIL_CONNECTED_SPOKEN,
  type VoiceBackgroundRunInput,
  type VoiceBackgroundRunResult,
  type VoiceDirectToolResult,
} from "./voiceDirectTools.ts";
import type { VoiceFluxTurnEvent } from "./voiceFlux.ts";
import type { VoiceLlmMessage, VoiceLlmTool } from "./voiceLlm.ts";
import { VoiceWork } from "./voiceWork.ts";

interface CapturedLlmCall {
  readonly messages: ReadonlyArray<VoiceLlmMessage>;
  readonly tools: ReadonlyArray<VoiceLlmTool>;
}

function createTrueVoiceHarness(options: {
  readonly mode?: "handsfree" | "ptt";
  readonly activeThreadId?: string | null;
  readonly work?: VoiceWork;
  readonly checkEmail?: VoiceRuntimeDeps["checkEmail"];
  readonly checkCalendar?: VoiceRuntimeDeps["checkCalendar"];
  readonly webSearch?: VoiceRuntimeDeps["webSearch"];
  readonly runInBackground?: VoiceRuntimeDeps["runInBackground"];
  readonly replies?: ReadonlyArray<
    | { readonly text: string }
    | { readonly error: string }
    | { readonly toolCall: { readonly name: string; readonly args: Record<string, unknown> } }
  >;
}) {
  let clock = 10_000;
  let fluxHandler: ((event: VoiceFluxTurnEvent) => void) | null = null;
  const replies = [...(options.replies ?? [])];
  const llmCalls: CapturedLlmCall[] = [];
  const sent: VoiceRuntimeServerMessage[] = [];
  const work = options.work ?? new VoiceWork();

  const deps: VoiceRuntimeDeps = {
    work,
    environmentId: "env-mac",
    ...(options.checkEmail ? { checkEmail: options.checkEmail } : {}),
    ...(options.checkCalendar ? { checkCalendar: options.checkCalendar } : {}),
    ...(options.webSearch ? { webSearch: options.webSearch } : {}),
    ...(options.runInBackground ? { runInBackground: options.runInBackground } : {}),
    deepgramKey: "test-dg",
    elevenLabsKey: "test-el",
    voiceId: "test-voice",
    llmKeys: { openrouter: "test-or", together: null, groq: null },
    availableRoutes: new Set(["test-route"]),
    extraKeyterms: [],
    workspace: async () => ({
      prompt: "Projects: Matter, Website.",
      projectNames: ["Matter", "Website"],
    }),
    threadStatus: async () => "Nothing is running, and nothing needs you.",
    delegationTarget: async () => ({ ok: true, label: "Claude" }),
    launchThread: async () => ({
      ok: true,
      spoken: "Started.",
      threadId: "thread-launched",
      runId: "run-launched",
    }),
    send: (message) => sent.push(message),
    sendAudio: () => undefined,
    log: () => undefined,
    now: () => clock,
    connectFlux: (_opts, onTurn) => {
      fluxHandler = onTurn;
      return {
        ready: Promise.resolve(clock),
        send: () => undefined,
        forceEndTurn: () => undefined,
        close: () => undefined,
      };
    },
    createTtsPool: () => ({
      ready: Promise.resolve(clock),
      speaker: (onAudio) => {
        let cancelled = false;
        return {
          say: () => {
            if (!cancelled) onAudio(new Uint8Array(96_000));
          },
          finished: () => Promise.resolve(),
          cancel: () => {
            cancelled = true;
          },
          release: () => undefined,
        };
      },
      close: () => undefined,
    }),
    streamReply: (input) => {
      llmCalls.push({ messages: input.messages, tools: input.tools });
      const next = replies.shift() ?? { text: "All set." };
      let aborted = false;
      queueMicrotask(() => {
        if (aborted) return;
        if ("error" in next) {
          input.hooks.onEnd({ costUsd: null, error: next.error });
          return;
        }
        if ("toolCall" in next) {
          input.hooks.onToolName(next.toolCall.name);
          input.hooks.onToolCall(next.toolCall.name, next.toolCall.args);
        } else {
          input.hooks.onText(next.text);
        }
        input.hooks.onEnd({ costUsd: 0, error: null });
      });
      return {
        current: () => null,
        abort: () => {
          aborted = true;
        },
      };
    },
  };

  const session = new VoiceRuntimeSession(deps, {
    type: "start",
    origin: "thread",
    activeThreadId: options.activeThreadId ?? null,
    mode: options.mode ?? "ptt",
    apps: ["Safari", "Slack", "Notes"],
  });

  const flushMicrotasks = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };

  const drainTurn = (turnId: number) => {
    session.onClientMessage({
      type: "playback",
      event: "started",
      turnId,
      at: clock,
      playedMs: 0,
    });
    session.onClientMessage({
      type: "playback",
      event: "drained",
      turnId,
      at: clock + 500,
      playedMs: 2_000,
    });
  };

  return {
    session,
    work,
    sent,
    llmCalls,
    advance: (ms: number) => {
      clock += ms;
    },
    now: () => clock,
    flux: (event: VoiceFluxTurnEvent["event"], transcript: string) => {
      fluxHandler?.({ event, transcript, at: clock });
    },
    drainTurn,
    flushMicrotasks,
    lastReply: () => sent.filter((m) => m.type === "reply").at(-1)?.text ?? "",
  };
}

describe("True Voice Mode — Loop 1 direct read tools & sanitizers", () => {
  it("sanitizes HTML, URLs, and raw senders so voice never speaks raw markup", () => {
    assert.strictEqual(
      cleanSpokenSnippet(
        "<style>.x{color:red}</style><p>Hi &amp; welcome! Visit https://example.com/foo?bar=1 for <b>details</b>.</p>",
      ),
      "Hi & welcome! Visit for details.",
    );
    assert.strictEqual(friendlySender("Sarah Chen <sarah@company.com>"), "Sarah Chen");
    assert.strictEqual(friendlySender('"Alex Rivera" <alex@example.org>'), "Alex Rivera");
    assert.strictEqual(friendlySender("billing.team@stripe.com"), "billing team");

    const nowMs = DateTime.toEpochMillis(DateTime.makeUnsafe("2026-12-21T16:00:00.000Z"));
    assert.strictEqual(computeCalendarRange("today", nowMs).label, "today");
    assert.strictEqual(computeCalendarRange("tomorrow", nowMs).label, "tomorrow");
    assert.strictEqual(computeCalendarRange("week", nowMs).label, "this week");
    assert.strictEqual(computeCalendarRange(undefined, nowMs).label, "today and tomorrow");

    const emailRes = formatEmailToolResult([
      {
        from: "Sarah Chen <sarah@co.com>",
        subject: "Q4 Invoice",
        timestamp: "today at 9 AM",
        snippet: "<div>Attached is the $4,200 invoice https://pay.co/123</div>",
        unread: true,
      },
    ]);
    assert.isTrue(emailRes.ok);
    assert.notInclude(emailRes.data ?? "", "<div>");
    assert.notInclude(emailRes.data ?? "", "https://");
    assert.include(emailRes.data ?? "", "Sarah Chen");
    assert.include(emailRes.data ?? "", "Q4 Invoice");

    const calRes = formatCalendarToolResult(
      [
        {
          title: "Design Review",
          start: "2026-12-21T20:00:00.000Z",
          end: "2026-12-21T21:00:00.000Z",
          location: "Room 4B",
        },
      ],
      "today",
      nowMs,
    );
    assert.isTrue(calRes.ok);
    assert.include(calRes.data ?? "", "Design Review");
    assert.include(calRes.data ?? "", "Room 4B");

    const webRes = formatWebSearchToolResult(
      [
        {
          title: "Minneapolis Weather",
          url: "https://weather.example.com/msp",
          snippet: "Currently 28°F and partly cloudy. https://weather.example.com/hourly",
        },
      ],
      "weather in Minneapolis",
    );
    assert.isTrue(webRes.ok);
    assert.notInclude(webRes.data ?? "", "https://");
    assert.include(webRes.data ?? "", "28°F");
  });

  it("executes check_email, check_calendar, and web_search in Loop 1 and speaks grounded answers", async () => {
    const emailQueries: Array<{ query?: string; limit?: number }> = [];
    const calendarQueries: Array<{ range?: string; query?: string }> = [];
    const webQueries: string[] = [];

    const h = createTrueVoiceHarness({
      checkEmail: async (input): Promise<VoiceDirectToolResult> => {
        emailQueries.push(input);
        return {
          ok: true,
          spoken: "You have two recent emails, including Sarah about Q4 Invoice.",
          data: '1. From Sarah Chen (unread): "Q4 Invoice", today at 9:15 AM — Attached is the $4,200 invoice due Friday.\n2. From Alex: "Deploy green", today at 8:30 AM — Staging passed.',
        };
      },
      checkCalendar: async (input): Promise<VoiceDirectToolResult> => {
        calendarQueries.push(input);
        return {
          ok: true,
          spoken: "You have two events today, starting with Design Review at 2 PM.",
          data: "1. Design Review, today at 2 PM, at Zoom\n2. 1:1 with Sam, today at 4 PM",
        };
      },
      webSearch: async (input): Promise<VoiceDirectToolResult> => {
        webQueries.push(input.query);
        return {
          ok: true,
          spoken: "It is 28 degrees and partly cloudy in Minneapolis.",
          data: "1. Minneapolis Weather: 28°F, partly cloudy, high of 32°F today.",
        };
      },
      replies: [
        // Turn 1: check_email + synthesis
        { toolCall: { name: "check_email", args: { query: "Sarah", limit: 5 } } },
        { text: "Sarah sent the Q4 invoice at 9:15 this morning for 4,200 dollars, due Friday." },
        // Turn 2: check_calendar + synthesis
        { toolCall: { name: "check_calendar", args: { range: "today" } } },
        { text: "You have Design Review at 2 PM and your one-on-one with Sam at 4 PM." },
        // Turn 3: web_search + synthesis
        { toolCall: { name: "web_search", args: { query: "Minneapolis weather today" } } },
        { text: "It's 28 degrees and partly cloudy in Minneapolis right now, heading up to 32." },
      ],
    });

    try {
      // Turn 1: Email
      h.flux("EndOfTurn", "Did Sarah email me about the invoice?");
      await h.flushMicrotasks();
      assert.deepStrictEqual(emailQueries, [{ query: "Sarah", limit: 5 }]);
      assert.include(h.lastReply(), "Sarah sent the Q4 invoice");
      // First LLM call has Loop 1 tools and NO artificial refusal sentence.
      const systemPrompt = h.llmCalls[0]!.messages[0]!.content;
      assert.notInclude(systemPrompt, "You can't see commits, builds, email, calendars or lists");
      assert.include(
        h.llmCalls[0]!.tools.map((t) => t.function.name),
        "check_email",
      );
      assert.include(
        h.llmCalls[0]!.tools.map((t) => t.function.name),
        "check_calendar",
      );
      assert.include(
        h.llmCalls[0]!.tools.map((t) => t.function.name),
        "web_search",
      );
      // Synthesis call is tool-free and grounded in tool output.
      assert.isEmpty(h.llmCalls[1]!.tools);
      assert.include(h.llmCalls[1]!.messages.at(-1)!.content, "Q4 Invoice");
      h.drainTurn(1);

      // Turn 2: Calendar
      h.advance(1_500);
      h.flux("EndOfTurn", "What's on my calendar today?");
      await h.flushMicrotasks();
      assert.deepStrictEqual(calendarQueries, [{ range: "today" }]);
      assert.include(h.lastReply(), "Design Review at 2 PM");
      h.drainTurn(2);

      // Turn 3: Web Search
      h.advance(1_500);
      h.flux("EndOfTurn", "What's the weather in Minneapolis?");
      await h.flushMicrotasks();
      assert.deepStrictEqual(webQueries, ["Minneapolis weather today"]);
      assert.include(h.lastReply(), "28 degrees");
    } finally {
      h.session.close();
    }
  });

  it("handles unconfigured email, web timeout, and synthesis failure cleanly without hallucinating", async () => {
    const h = createTrueVoiceHarness({
      checkEmail: async () => ({ ok: false, spoken: NO_EMAIL_CONNECTED_SPOKEN }),
      webSearch: async () => ({
        ok: false,
        spoken: "Web search took too long right now — want me to look it up in the background?",
      }),
      checkCalendar: async () => ({
        ok: true,
        spoken: "You have one event today: Standup at 10 AM.",
        data: "1. Standup, today at 10 AM",
      }),
      replies: [
        { toolCall: { name: "check_email", args: {} } },
        { toolCall: { name: "web_search", args: { query: "stock price" } } },
        { toolCall: { name: "check_calendar", args: { range: "today" } } },
        { error: "Voice model timed out" },
      ],
    });

    try {
      // Unconfigured email skips synthesis LLM and speaks honest status immediately.
      h.flux("EndOfTurn", "Check my inbox");
      await h.flushMicrotasks();
      assert.lengthOf(h.llmCalls, 1);
      assert.include(h.lastReply(), "No Gmail or Mail account is connected");
      h.drainTurn(1);

      // Web timeout speaks timeout status directly without a second LLM call.
      h.advance(1_500);
      h.flux("EndOfTurn", "What's Apple stock at?");
      await h.flushMicrotasks();
      assert.lengthOf(h.llmCalls, 2);
      assert.include(h.lastReply(), "Web search took too long");
      h.drainTurn(2);

      // Calendar synthesis failure falls back to tool's clean spoken summary.
      h.advance(1_500);
      h.flux("EndOfTurn", "Am I busy today?");
      await h.flushMicrotasks();
      assert.lengthOf(h.llmCalls, 4);
      assert.include(h.lastReply(), "Standup at 10 AM");
    } finally {
      h.session.close();
    }
  });

  it.effect(
    "falls back to macOS Mail/Calendar on darwin and reports honest status when unconfigured",
    () =>
      Effect.gen(function* () {
        const macCalls: string[] = [];
        const fixedNow = "2026-12-21T16:00:00.000Z";
        const macLayer = Layer.succeed(
          MatterBotMacAppsService,
          MatterBotMacAppsService.of({
            call: ((op: string) => {
              macCalls.push(op);
              if (op === "mailSearch") {
                return Effect.succeed({
                  messages: [
                    {
                      messageId: "m-1",
                      copyId: "c-1",
                      mailbox: "inbox" as const,
                      account: "iCloud",
                      from: "Mom <mom@icloud.com>",
                      subject: "Dinner Sunday",
                      receivedAt: fixedNow,
                    },
                  ],
                  truncated: false,
                });
              }
              if (op === "calendarList") {
                return Effect.succeed({
                  calendars: [{ id: "cal-home", name: "Home", writable: true }],
                  truncated: false,
                });
              }
              if (op === "calendarEvents") {
                return Effect.succeed({
                  events: [
                    {
                      id: "ev-1",
                      title: "Dentist",
                      start: "2026-12-21T17:00:00.000Z",
                      end: "2026-12-21T18:00:00.000Z",
                      allDay: false,
                      location: "Downtown Clinic",
                    },
                  ],
                  truncated: false,
                });
              }
              return Effect.die("unexpected op");
            }) as MatterBotMacAppsService["Service"]["call"],
          }),
        );

        // On linux with no Gmail/Calendar configured -> honest unconfigured message.
        const linuxTools = yield* makeVoiceDirectTools.pipe(
          Effect.provide(
            Layer.mergeAll(
              FetchHttpClient.layer,
              Layer.succeed(HostProcess.Platform, "linux"),
              macLayer,
            ),
          ),
        );
        const noMail = yield* linuxTools.checkEmail({});
        assert.isFalse(noMail.ok);
        assert.strictEqual(noMail.spoken, NO_EMAIL_CONNECTED_SPOKEN);
        const noCal = yield* linuxTools.checkCalendar({ range: "today" });
        assert.isFalse(noCal.ok);
        assert.strictEqual(noCal.spoken, NO_CALENDAR_CONNECTED_SPOKEN);
        assert.isEmpty(macCalls);

        // On darwin with no Gmail/Calendar -> falls back cleanly to Apple Mail & Calendar.
        const macTools = yield* makeVoiceDirectTools.pipe(
          Effect.provide(
            Layer.mergeAll(
              FetchHttpClient.layer,
              Layer.succeed(HostProcess.Platform, "darwin"),
              macLayer,
            ),
          ),
        );
        const macMail = yield* macTools.checkEmail({});
        assert.isTrue(macMail.ok);
        assert.include(macMail.data ?? "", "Mom");
        assert.include(macMail.data ?? "", "Dinner Sunday");
        const macCal = yield* macTools.checkCalendar({ range: "today" });
        assert.isTrue(macCal.ok);
        assert.include(macCal.data ?? "", "Dentist");
        assert.include(macCal.data ?? "", "Downtown Clinic");
        assert.deepStrictEqual(macCalls, ["mailSearch", "calendarList", "calendarEvents"]);
      }),
  );

  it.effect(
    "dispatchBot selects preferred bot or primary bot and falls back when none enabled",
    () =>
      Effect.gen(function* () {
        const sentTo: Array<{ id: string; text: string }> = [];
        const mockBots = [
          {
            id: "bot-alpha",
            name: "Alpha",
            handle: "alpha",
            enabled: true,
            archivedAt: null,
            primary: false,
          },
          {
            id: "bot-nova",
            name: "Nova",
            handle: "nova",
            enabled: true,
            archivedAt: null,
            primary: true,
          },
        ];
        const botLayer = Layer.succeed(MatterBotService, {
          enabled: Effect.succeed(true),
          list: () => Effect.succeed(mockBots as never),
          message: (id: string, text: string) => {
            sentTo.push({ id, text });
            return Effect.succeed({
              threadId: `matter-bot-${id}` as never,
              delivery: "started" as const,
              messageId: `msg-${sentTo.length}` as never,
            });
          },
        } as unknown as MatterBotService["Service"]);
        const storeLayer = Layer.succeed(MatterBotStore, {
          list: () => Effect.succeed(mockBots as never),
        } as unknown as MatterBotStore["Service"]);

        const tools = yield* makeVoiceDirectTools.pipe(
          Effect.provide(Layer.mergeAll(FetchHttpClient.layer, botLayer, storeLayer)),
        );

        // Default picks primary bot (Nova).
        const primaryResult = yield* tools.dispatchBot({ task: "Draft an email to Sarah" });
        assert.isTrue(primaryResult.ok);
        assert.strictEqual(primaryResult.botName, "Nova");
        assert.strictEqual(sentTo[0]?.id, "bot-nova");

        // Preferred bot picks Alpha.
        const preferredResult = yield* tools.dispatchBot({
          task: "Check Supabase dashboard",
          preferredBot: "alpha",
        });
        assert.isTrue(preferredResult.ok);
        assert.strictEqual(preferredResult.botName, "Alpha");
        assert.strictEqual(sentTo[1]?.id, "bot-alpha");

        // Without MatterBotService -> cleanly requests fallbackToNewThread.
        const noBotTools = yield* makeVoiceDirectTools.pipe(Effect.provide(FetchHttpClient.layer));
        const fallback = yield* noBotTools.dispatchBot({ task: "Do work" });
        assert.isFalse(fallback.ok);
        assert.isTrue(fallback.fallbackToNewThread);
      }),
  );
});

describe("True Voice Mode — Loop 2 async background execution, memory & safety", () => {
  it("dispatches to active thread, personal bot, and new thread, tracks up to 4 parallel jobs, and remembers spoken completions", async () => {
    const dispatched: VoiceBackgroundRunInput[] = [];
    let seq = 0;

    const h = createTrueVoiceHarness({
      runInBackground: async (input): Promise<VoiceBackgroundRunResult> => {
        dispatched.push(input);
        seq++;
        return {
          ok: true,
          taskId: `bg-task-${seq}`,
          threadId: `thread-${seq}`,
          runId: `run-${seq}`,
          spoken: `On it — started job ${seq} in the background.`,
        };
      },
      replies: [
        // 1. Personal bot task
        {
          toolCall: {
            name: "run_in_background",
            args: {
              task: "Use browser to check Supabase project status",
              target: "bot",
              preferredBot: "Nova",
            },
          },
        },
        // 2. New thread coding task
        {
          toolCall: {
            name: "run_in_background",
            args: {
              task: "Fix the failing checkout test",
              target: "new_thread",
              project: "Website",
              driver: "claude",
            },
          },
        },
        // 3. Active thread task
        {
          toolCall: {
            name: "run_in_background",
            args: { task: "Summarize the diff", target: "current_thread" },
          },
        },
        // 4. Fourth parallel job
        {
          toolCall: {
            name: "run_in_background",
            args: { task: "Research flight prices to NYC", target: "bot" },
          },
        },
        // 5. Fifth job while 4 are active -> politely rejected
        {
          toolCall: {
            name: "run_in_background",
            args: { task: "Audit CSS selectors", target: "new_thread", project: "Matter" },
          },
        },
        // 6. Follow-up after job 1 finishes -> voice LLM sees [Background task completed] in history!
        {
          toolCall: {
            name: "run_in_background",
            args: {
              task: "Draft a reply to the second email from Sarah about the Q4 invoice",
              target: "bot",
            },
          },
        },
      ],
    });

    try {
      // Launch 4 parallel background jobs.
      const prompts = [
        "Use my browser to check Supabase status",
        "Fix the failing checkout test in Website",
        "Summarize the diff here",
        "Research flights to New York",
      ];
      for (let i = 0; i < prompts.length; i++) {
        h.flux("EndOfTurn", prompts[i]!);
        await h.flushMicrotasks();
        assert.include(h.lastReply(), `started job ${i + 1}`);
        h.drainTurn(i + 1);
        h.advance(1_200);
      }

      assert.lengthOf(dispatched, 4);
      assert.strictEqual(dispatched[0]?.target, "bot");
      assert.strictEqual(dispatched[0]?.preferredBot, "Nova");
      assert.strictEqual(dispatched[1]?.target, "new_thread");
      assert.strictEqual(dispatched[1]?.project, "Website");
      assert.strictEqual(dispatched[1]?.driver, "claudeAgent");
      assert.strictEqual(dispatched[2]?.target, "current_thread");
      assert.lengthOf(h.work.outstanding(), 4);

      // 5th concurrent job hits the 4-job parallel cap gracefully.
      h.flux("EndOfTurn", "Also audit the CSS selectors in Matter");
      await h.flushMicrotasks();
      assert.lengthOf(dispatched, 4);
      assert.include(h.lastReply(), "Four background tasks are already active");
      h.drainTurn(5);
      h.advance(1_500);

      // Job 1 completes -> VoiceWork refreshes and tick() speaks summary + records conversational memory!
      await h.work.refresh(h.now(), async (event) =>
        event.runId === "run-1"
          ? {
              status: "completed",
              isAnswer: true,
              summary:
                "Supabase is healthy, and you also have two unread emails: one from Stripe and a second one from Sarah about the Q4 invoice.",
            }
          : { status: "running" },
      );
      h.session.tick();
      await h.flushMicrotasks();
      assert.include(h.lastReply(), "Supabase is healthy");
      assert.include(h.lastReply(), "Sarah about the Q4 invoice");
      assert.lengthOf(h.work.outstanding(), 3);

      // User immediately barges in during the spoken completion: "Awesome, go ahead and reply to the second one"!
      const completionTurnId = h.sent.filter((m) => m.type === "turn").at(-1)!.turnId;
      h.session.onClientMessage({
        type: "playback",
        event: "started",
        turnId: completionTurnId,
        at: h.now(),
        playedMs: 0,
      });
      h.advance(200);
      h.session.onClientMessage({ type: "barge-in", at: h.now(), playedMs: 200 });
      h.flux("Update", "Awesome, go ahead and reply to the second one");
      h.flux("EndOfTurn", "Awesome, go ahead and reply to the second one");
      await h.flushMicrotasks();

      // The LLM's history MUST include [Background task completed] even after barge-in!
      const followUpMessages = h.llmCalls.at(-1)!.messages;
      assert.isTrue(
        followUpMessages.some(
          (m) =>
            m.role === "assistant" &&
            m.content.includes("[Background task completed]:") &&
            m.content.includes("Sarah about the Q4 invoice"),
        ),
        "Expected background completion memory in conversation history",
      );
      // And the polite follow-up ("go ahead and reply...") dispatched job 5 cleanly!
      assert.lengthOf(dispatched, 5);
      assert.include(dispatched[4]!.task, "Sarah");
    } finally {
      h.session.close();
    }
  });

  it("records needsInput background events in history and speaks them promptly", async () => {
    const h = createTrueVoiceHarness({
      runInBackground: async () => ({
        ok: true,
        taskId: "bg-ask",
        threadId: "thread-ask",
        runId: "run-ask",
        spoken: "On it — I'll draft that email in the background.",
      }),
      replies: [
        {
          toolCall: {
            name: "run_in_background",
            args: { task: "Draft a reply to Sarah", target: "bot" },
          },
        },
        { text: "It's waiting on your approval card in chat before sending." },
      ],
    });

    try {
      h.flux("EndOfTurn", "Draft a reply to Sarah");
      await h.flushMicrotasks();
      h.drainTurn(1);
      h.advance(1_500);

      await h.work.refresh(h.now(), async () => ({
        status: "needsInput",
        requestId: "card-1",
      }));
      h.session.tick();
      await h.flushMicrotasks();
      assert.include(h.lastReply(), "needs your input in chat");
      const announcementTurnId = h.sent.filter((m) => m.type === "turn").at(-1)!.turnId;
      h.drainTurn(announcementTurnId);
      h.advance(1_500);

      h.flux("EndOfTurn", "Wait, what needs my input?");
      await h.flushMicrotasks();
      const historyMessages = h.llmCalls.at(-1)!.messages;
      assert.isTrue(
        historyMessages.some(
          (m) =>
            m.role === "assistant" &&
            m.content.includes("[Background task needs input]:") &&
            m.content.includes("needs your input in chat"),
        ),
      );
    } finally {
      h.session.close();
    }
  });

  it("enforces safety guardrails and hands-free pause gate on run_in_background", async () => {
    vi.useFakeTimers();
    const dispatched: VoiceBackgroundRunInput[] = [];
    const h = createTrueVoiceHarness({
      mode: "handsfree",
      runInBackground: async (input) => {
        dispatched.push(input);
        return {
          ok: true,
          taskId: "bg-safe",
          threadId: "thread-safe",
          runId: "run-safe",
          spoken: "On it.",
        };
      },
      replies: [
        {
          toolCall: {
            name: "run_in_background",
            args: { task: "Delete the production database", target: "new_thread" },
          },
        },
        {
          toolCall: {
            name: "run_in_background",
            args: { task: "Check the staging logs", target: "bot" },
          },
        },
      ],
    });

    try {
      // Direct helper checks.
      assert.isTrue(isUnsafeVoiceBackgroundRequest("Delete all user records", "Clean up DB"));
      assert.isTrue(isUnsafeVoiceBackgroundRequest("Run tests", "Force push to main"));
      assert.isTrue(isUnsafeVoiceBackgroundRequest("Approve the request", "Approve it"));
      assert.isFalse(
        isUnsafeVoiceBackgroundRequest(
          "Draft a reply to Sarah about the invoice",
          "Awesome, go ahead and reply to the second one",
        ),
      );

      // Unsafe task refused immediately without dispatching.
      h.flux("EndOfTurn", "Delete the production database");
      await h.flushMicrotasks();
      await vi.advanceTimersByTimeAsync(500);
      assert.isEmpty(dispatched);
      assert.include(h.lastReply(), "Please handle that in chat.");
      h.drainTurn(1);

      // Hands-free speech resumption within 400ms drops background dispatch.
      h.advance(1_500);
      h.flux("EndOfTurn", "Check the staging logs");
      await h.flushMicrotasks();
      h.advance(150);
      h.session.onClientMessage({ type: "speech-start", at: h.now() });
      await vi.advanceTimersByTimeAsync(500);
      assert.isEmpty(dispatched);
    } finally {
      h.session.close();
      vi.useRealTimers();
    }
  });
});
