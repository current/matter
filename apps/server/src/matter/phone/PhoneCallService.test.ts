// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- Drives the service as a provider would: over HTTP, against a fake SignalWire.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import { WebSocket } from "@effect/platform-node/NodeWS";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it, vi } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { MATTER_PHONE_ADDON_ID, type PhoneCall } from "@t3tools/contracts/matterPhone";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as AddonConfigService from "../../bots/AddonConfigService.ts";
import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as VoiceTtsService from "../../voiceAssistant/VoiceTtsService.ts";
import { lamlSignature } from "./laml.ts";
import * as Phone from "./PhoneCallService.ts";
import type { PhoneEngineOptions, PhoneVoiceEngine } from "./phoneVoiceAgent.ts";

const USER_PHONE = "+16085550100";
/** A moment ago, when the file loads: recent enough for a restart to ask about. */
const LOADED = DateTime.nowUnsafe();
const RECENT = DateTime.formatIso(LOADED);
const SID = "CA-parent";

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = NodeNet.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as NodeNet.AddressInfo;
      server.close(() => resolve(port));
    });
  });

/**
 * A fake SignalWire: the LaML REST calls the service makes land here (no network, no real call),
 * and the test plays the provider's webhooks against the service's own listener.
 */
const fakeSignalWire = (port: number) => {
  const real = globalThis.fetch;
  const state = {
    webhookToken: "",
    twiml: [] as string[],
    hangups: 0,
    /** What the provider's call list says of the leg Take over dialed. */
    leg: null as string | null,
    /** Fails the next hang-up request, as a provider outage would. */
    failHangup: false,
    /** Never answers a hang-up request, as a stalled provider wouldn't. */
    stallHangup: false,
    /** Hang-up requests asked, answered or not. */
    hangupsAsked: 0,
    /** Runs while Take over's redirect is still unanswered. */
    duringRedirect: null as (() => Promise<unknown>) | null,
    /** Holds the provider's reply to placing the call until it settles. */
    createGate: null as Promise<unknown> | null,
    /** Never answers Take over's redirect, as a stalled provider wouldn't. */
    stallRedirect: false,
    /** What the provider says of the call itself when asked (a GET of the call). */
    own: null as { status: string; end_time?: string } | null,
    /** How many of those asks fail first, as an outage would. */
    ownFailures: 0,
    /** How many of its answers leave the end time out first. */
    ownTimeless: 0,
    /** The calls those asks named, in order. */
    asked: [] as string[],
    /** How often the provider was asked for the dialed leg. */
    legAsks: 0,
    /** Each GET of the leg list, in order; the last one repeats. */
    legs: [] as Array<string | null>,
    /** The SID the call's leg callbacks name as their parent. */
    parentSid: SID,
    /** The provider can't be asked about legs, as in an outage. */
    legDown: false,
    /** How many hang-up requests fail first. */
    hangupFailures: 0,
    /** Refuses Take over's redirect outright. */
    refuseRedirect: false,
    /** When the provider's call list says the dialed leg ended. */
    legEnd: null as string | null,
  };
  const stall = (signal: AbortSignal | null | undefined) =>
    new Promise<never>((_resolve, reject) =>
      signal?.addEventListener("abort", () => reject(signal.reason)),
    );
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("http://127.0.0.1")) return real(input, init);
    const form = new URLSearchParams(String(init?.body ?? ""));
    if (url.endsWith("/Calls.json")) {
      state.webhookToken = (form.get("Url") ?? "").split("/").at(-1) ?? "";
      await state.createGate;
      return Response.json({ sid: SID, status: "queued" }, { status: 201 });
    }
    if (url.includes("ParentCallSid=")) {
      if (state.legDown) return Response.json({ message: "Unavailable" }, { status: 503 });
      state.legAsks += 1;
      const leg = state.legs.length > 1 ? state.legs.shift()! : (state.legs[0] ?? state.leg);
      const parent = new URL(url).searchParams.get("ParentCallSid");
      return Response.json({
        calls:
          leg && parent === state.parentSid
            ? [
                {
                  sid: "CA-leg",
                  parent_call_sid: parent,
                  status: leg,
                  ...(state.legEnd && leg === "completed" ? { end_time: state.legEnd } : {}),
                },
              ]
            : [],
      });
    }
    if ((init?.method ?? "GET") === "GET") {
      state.asked.push(url.split("/Calls/")[1]?.split(".")[0] ?? "");
      if (state.ownFailures > 0) {
        state.ownFailures -= 1;
        return Response.json({ message: "Unavailable" }, { status: 503 });
      }
      if (state.own && state.ownTimeless > 0) {
        state.ownTimeless -= 1;
        return Response.json({ sid: SID, status: state.own.status });
      }
      return state.own
        ? Response.json({ sid: SID, ...state.own })
        : Response.json({ message: "Unavailable" }, { status: 503 });
    }
    if (form.has("Twiml")) {
      state.twiml.push(form.get("Twiml")!);
      if (state.stallRedirect) return stall(init?.signal);
      await state.duringRedirect?.();
      if (state.refuseRedirect) return Response.json({ message: "Refused" }, { status: 400 });
    }
    if (form.get("Status") === "completed") {
      state.hangupsAsked += 1;
      if (state.stallHangup) return stall(init?.signal);
      if (state.failHangup || state.hangupFailures > 0) {
        state.hangupFailures -= 1;
        return Response.json({ message: "Unavailable" }, { status: 503 });
      }
      state.hangups += 1;
    }
    return Response.json({ sid: SID, status: "in-progress" });
  });
  const post = async (route: string, params: Record<string, string>) => {
    const response = await real(`http://127.0.0.1:${port}/${route}/${state.webhookToken}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    });
    return { status: response.status, body: await response.text() };
  };
  const webhook = (route: string, params: Record<string, string>) =>
    Effect.promise(() => post(route, params));
  return { state, post, webhook };
};

/** Waits on the service's own events for the call to reach a state; the current one counts. */
const watch = Effect.fn("watch")(function* (phone: Phone.PhoneCallService["Service"], id: string) {
  const queue = yield* Queue.unbounded<PhoneCall>();
  yield* phone.events.pipe(
    Stream.runForEach((event) => Queue.offer(queue, event.call)),
    Effect.forkScoped,
  );
  yield* Effect.yieldNow;
  return Effect.fn("until")(function* (done: (call: PhoneCall) => boolean) {
    let call = yield* phone.get(id);
    while (!done(call)) {
      const next = yield* Queue.take(queue);
      if (next.id === id) call = next;
    }
    return call;
  }, Effect.timeout("5 seconds"));
});

/** A temp state directory, and the service on it with everything but the add-on's config mocked. */
const home = () =>
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-phone-calls-" }).pipe(
    Layer.provideMerge(NodeServices.layer),
  );
/** What the voice engine was handed, so a test can speak for the assistant. */
const engines: Array<PhoneEngineOptions> = [];
const scriptedEngine = (_engine: unknown, options: PhoneEngineOptions): PhoneVoiceEngine => {
  engines.push(options);
  return {
    start: () => undefined,
    pushAudio: () => undefined,
    instruct: () => true,
    close: () => undefined,
  };
};

/** What the service posted to calling threads, and how many posts fail first. */
const thread = {
  posts: [] as Array<{ readonly id: string; readonly text: string }>,
  failures: 0,
  /** Every send asked for, repeats and failures included. */
  sends: 0,
  /** The thread is archived or deleted, and how often the service looked for it. */
  gone: false,
  lookups: 0,
};
const THREAD = ThreadId.make("thread-1");
const threadsMock = Layer.mock(ThreadManagementService.ThreadManagementService)({
  getThreadShell: (id) =>
    Effect.sync(() => {
      thread.lookups += 1;
      return (thread.gone ? null : { id, projectId: "project-1", deletedAt: null }) as never;
    }),
  sendToThread: (input) =>
    Effect.suspend(() => {
      thread.sends += 1;
      if (thread.failures > 0) {
        thread.failures -= 1;
        return Effect.die("The thread can't be reached.");
      }
      // A command already taken is the same message, as the orchestrator's receipts make it.
      if (!thread.posts.some((post) => post.id === input.commandId))
        thread.posts.push({ id: input.commandId, text: input.text });
      return Effect.succeed({} as never);
    }),
});

const service = (port: number, timings: Partial<Phone.PhoneTimings> = {}) =>
  // Short waits (a leg's late callback, a stalled provider, the next ask after a restart), so
  // nothing unsettled holds a test up.
  Phone.layerOnPort(port, {
    legGraceMs: 200,
    requestMs: 300,
    reconcileDelayMs: () => 50,
    segmentCheckMs: () => 100,
    makeEngine: scriptedEngine,
    ...timings,
  }).pipe(
    Layer.provideMerge(AddonConfigService.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(VoiceTtsService.VoiceTtsService)({}),
        threadsMock,
        Layer.mock(TextGeneration.TextGeneration)({}),
        Layer.mock(ServerSettings.ServerSettingsService)({}),
        Layer.mock(ProviderRegistry.ProviderRegistry)({}),
      ),
    ),
  );

/** The add-on on and configured against the fake provider on `port`. */
const configure = Effect.fn("configure")(function* (port: number) {
  const addons = yield* AddonConfigService.AddonConfigService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  yield* addons.setEnabled({ id: MATTER_PHONE_ADDON_ID, enabled: true });
  yield* addons.updateConfig(MATTER_PHONE_ADDON_ID, {
    space: "fake.signalwire.test",
    accountId: "project",
    fromNumber: "+16085550111",
    publicBaseUrl: `http://127.0.0.1:${port}`,
    callerIds: [{ number: USER_PHONE }],
    takeoverNumber: USER_PHONE,
    consentAcceptedAt: "2026-12-07T00:00:00.000Z",
  });
  yield* Effect.promise(() =>
    NodeFSP.writeFile(
      NodePath.join(stateDir, "matter-phone-secrets.json"),
      JSON.stringify({ token: "not-a-real-token", geminiApiKey: "not-a-real-key" }),
    ),
  );
});

const CALL = {
  threadId: null,
  botId: "bot-1",
  to: "+16085550142",
  recipientName: "Lakeside Dental",
  objective: "Move the cleaning to next week",
};

/** An answered call on a configured add-on, with the fake provider behind it. */
const withAnsweredCall = <A, E>(
  run: (context: {
    readonly phone: Phone.PhoneCallService["Service"];
    readonly call: PhoneCall;
    readonly provider: ReturnType<typeof fakeSignalWire>;
    readonly until: Effect.Success<ReturnType<typeof watch>>;
    readonly stateDir: string;
  }) => Effect.Effect<A, E, never>,
  input: Phone.PlaceCallInput = CALL,
) =>
  Effect.gen(function* () {
    thread.posts.length = 0;
    thread.failures = 0;
    thread.sends = 0;
    thread.gone = false;
    const port = yield* Effect.promise(freePort);
    const provider = fakeSignalWire(port);
    const layer = service(port).pipe(Layer.provideMerge(home()));
    return yield* Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      yield* configure(port);
      const phone = yield* Phone.PhoneCallService;
      const placed = yield* phone.place(input);
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "in-progress" });
      const call = yield* phone.get(placed.id);
      expect(call.status).toBe("in-progress");
      const until = yield* watch(phone, placed.id);
      const result = yield* run({ phone, call, provider, until, stateDir });
      // The service saves a finished call off the request path: it has to land before the state
      // directory goes away, and what it saved is what the next launch shows.
      const live = yield* phone.get(placed.id);
      if (live.endedAt !== null) {
        const saved = async () =>
          (
            JSON.parse(
              await NodeFSP.readFile(NodePath.join(stateDir, "matter-phone-calls.json"), "utf8"),
            ) as { calls: ReadonlyArray<PhoneCall> }
          ).calls.at(-1);
        yield* Effect.promise(() =>
          expect.poll(saved).toMatchObject({ outcome: live.outcome, summary: live.summary }),
        );
      }
      return result;
    }).pipe(Effect.scoped, Effect.provide(layer));
  }).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())));

it.live("the call listener closes with the service", () =>
  Effect.gen(function* () {
    const port = yield* Effect.promise(freePort);
    fakeSignalWire(port);
    yield* Effect.gen(function* () {
      yield* configure(port);
      const phone = yield* Phone.PhoneCallService;
      yield* phone.place(CALL);
    }).pipe(Effect.scoped, Effect.provide(service(port).pipe(Layer.provideMerge(home()))));
    yield* Effect.promise(
      () =>
        new Promise<void>((resolve, reject) => {
          const next = NodeNet.createServer().once("error", reject);
          next.listen(port, "127.0.0.1", () => next.close(() => resolve()));
        }),
    );
  }).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))),
);

it.live("only the call's own signed stream reaches the assistant", () =>
  Effect.gen(function* () {
    const port = yield* Effect.promise(freePort);
    const provider = fakeSignalWire(port);
    const started: string[] = [];
    const makeEngine: Phone.PhoneTimings["makeEngine"] = (engine, options) => ({
      ...scriptedEngine(engine, options),
      start: () => void started.push("engine"),
    });
    yield* Effect.gen(function* () {
      yield* configure(port);
      const addons = yield* AddonConfigService.AddonConfigService;
      yield* addons.updateConfig(MATTER_PHONE_ADDON_ID, { provider: "twilio" });
      yield* (yield* Phone.PhoneCallService).place(CALL);
      const path = `/media/${provider.state.webhookToken}`;
      /** The status the handshake is refused with, or the open socket. */
      const connect = (signed: string | null) =>
        new Promise<number | WebSocket>((resolve, reject) => {
          const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, {
            headers: signed
              ? { "x-twilio-signature": lamlSignature("not-a-real-token", signed, {}) }
              : {},
          });
          socket.once("open", () => resolve(socket));
          socket.once("unexpected-response", (request, response) => {
            request.destroy();
            resolve(response.statusCode ?? 0);
          });
          socket.once("error", reject);
        });
      const stream = (socket: WebSocket, callSid: string) =>
        socket.send(JSON.stringify({ event: "start", start: { streamSid: "MZ1", callSid } }));
      const url = `ws://127.0.0.1:${port}${path}`;
      yield* Effect.promise(async () => {
        expect(await connect(null)).toBe(404);
        expect(await connect("ws://elsewhere.test/media")).toBe(404);
        const other = (await connect(url)) as WebSocket;
        const closed = new Promise((resolve) => other.once("close", resolve));
        stream(other, "CA-other");
        await closed;
        expect(started).toEqual([]);
        await expect
          .poll(async () => {
            const own = await connect(url);
            if (typeof own === "number") return own;
            stream(own, SID);
            return "open";
          })
          .toBe("open");
        await expect.poll(() => started).toEqual(["engine"]);
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(service(port, { makeEngine }).pipe(Layer.provideMerge(home()))),
    );
  }).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))),
);

it.live(
  "Take over reports the user's phone ringing, then answered, and files the call as taken over",
  () =>
    withAnsweredCall(({ phone, call, provider, until }) =>
      Effect.gen(function* () {
        const taken = yield* phone.takeOver(call.id);
        expect(taken.status).toBe("taken-over");
        expect(taken.transfer).toEqual({ to: USER_PHONE, state: "ringing" });
        // The dial names the transfer webhook for both its action and the leg's status.
        const callback = `http://127.0.0.1:`;
        expect(provider.state.twiml[0]).toContain(`action="${callback}`);
        expect(provider.state.twiml[0]).toContain(`<Number statusCallback="${callback}`);
        expect(provider.state.twiml[0]).toContain(`/transfer/${provider.state.webhookToken}"`);

        // The leg's own callbacks carry the call as their parent.
        const ringing = yield* provider.webhook("transfer", {
          CallSid: "CA-leg",
          ParentCallSid: SID,
          CallStatus: "ringing",
        });
        expect(ringing.status).toBe(204);
        expect((yield* phone.get(call.id)).transfer?.state).toBe("ringing");
        yield* provider.webhook("transfer", {
          CallSid: "CA-leg",
          ParentCallSid: SID,
          CallStatus: "in-progress",
        });
        const answered = yield* phone.get(call.id);
        expect(answered.transfer?.state).toBe("answered");
        expect(answered.transcript.at(-1)?.text).toBe("Your phone picked up.");

        // The user hangs up their phone: the dial's action ends the call.
        const action = yield* provider.webhook("transfer", {
          CallSid: SID,
          DialCallStatus: "completed",
        });
        expect(action.body).toContain("<Hangup/>");
        yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
        const ended = yield* until((current) => current.endedAt !== null);
        expect(ended).toMatchObject({
          status: "completed",
          outcome: "taken-over",
          summary: "The call was connected to your phone.",
          transfer: { to: USER_PHONE, state: "answered" },
        });
      }),
    ),
);

it.live("a transfer the user's phone never answers says so and ends the call", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      const action = yield* provider.webhook("transfer", {
        CallSid: SID,
        DialCallStatus: "no-answer",
      });
      expect(action.body).toContain("<Hangup/>");
      const missed = yield* phone.get(call.id);
      expect(missed.status).toBe("taken-over");
      expect(missed.transfer?.state).toBe("no-answer");
      expect(missed.transcript.at(-1)?.text).toBe("Your phone wasn't answered.");
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended).toMatchObject({
        outcome: "taken-over",
        summary: "The call was transferred to your phone, but it wasn't answered.",
        transfer: { state: "no-answer" },
      });
    }),
  ),
);

it.live("a call that ends while the user's phone rings asks the provider how the leg went", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      // The other side hangs up first; no transfer callback ever arrives.
      provider.state.leg = "canceled";
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const ended = yield* until((current) => current.transfer?.state !== "ringing");
      expect(ended).toMatchObject({
        outcome: "taken-over",
        summary: "The call was transferred to your phone, but it wasn't answered.",
        transfer: { state: "no-answer" },
      });
    }),
  ),
);

it.live("the leg's callback still counts when it arrives after the call's own end", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      // The other side hangs up; the provider reports the call's end before the leg's, and
      // can't be asked about the leg just then.
      provider.state.legDown = true;
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended.transfer?.state).toBe("ringing");
      const late = yield* provider.webhook("transfer", {
        CallSid: "CA-leg",
        ParentCallSid: SID,
        CallStatus: "canceled",
      });
      expect(late.status).toBe(204);
      const settled = yield* until((current) => current.transfer?.state !== "ringing");
      expect(settled).toMatchObject({
        outcome: "taken-over",
        summary: "The call was transferred to your phone, but it wasn't answered.",
        transfer: { state: "no-answer" },
      });
    }),
  ),
);

it.live("a leg the provider can't be asked about leaves the transfer unsettled, not missed", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      provider.state.legDown = true;
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended).toMatchObject({
        outcome: "taken-over",
        summary: "The call was transferred to your phone.",
        transfer: { state: "ringing" },
      });
    }),
  ),
);

it.live(
  "the first segment's end doesn't file a call that goes on under the redirect's new segment",
  () =>
    withAnsweredCall(({ phone, call, provider, until }) =>
      Effect.gen(function* () {
        yield* phone.takeOver(call.id);
        // SignalWire's order isn't promised: the first segment says `completed` while the
        // user is talking on the segment the redirect started.
        provider.state.leg = "in-progress";
        yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
        const held = yield* until((current) => current.transfer?.state === "answered");
        expect(held).toMatchObject({ status: "taken-over", endedAt: null, outcome: null });
        // Still on the line after the provider was asked again.
        const asks = provider.state.legAsks;
        yield* Effect.promise(() =>
          expect.poll(() => provider.state.legAsks).toBeGreaterThan(asks),
        );
        expect(yield* phone.get(call.id)).toMatchObject({ status: "taken-over", endedAt: null });
        // The new segment's own end files it.
        yield* provider.webhook("status", { CallSid: "CA-segment-2", CallStatus: "completed" });
        const ended = yield* until((current) => current.endedAt !== null);
        expect(ended).toMatchObject({
          status: "completed",
          outcome: "taken-over",
          transfer: { state: "answered" },
        });
      }),
    ),
);

it.live(
  "a call held past its first segment's end is filed once the provider lists the leg over",
  () =>
    withAnsweredCall(({ phone, call, provider, until }) =>
      Effect.gen(function* () {
        yield* phone.takeOver(call.id);
        // Up on the first ask, over by a later one; no callback ever says so.
        provider.state.legs = ["in-progress", "in-progress", "completed"];
        yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
        const ended = yield* until((current) => current.endedAt !== null);
        expect(ended).toMatchObject({ outcome: "taken-over", transfer: { state: "answered" } });
      }),
    ),
);

it.live("a held call is filed at once by the dial's action", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      provider.state.leg = "in-progress";
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      yield* until((current) => current.transfer?.state === "answered");
      // The user hangs up their phone: the dial's action comes under the new segment's SID.
      const action = yield* provider.webhook("transfer", {
        CallSid: "CA-segment-2",
        DialCallSid: "CA-leg",
        DialCallStatus: "completed",
      });
      expect(action.body).toContain("<Hangup/>");
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended).toMatchObject({ status: "completed", outcome: "taken-over" });
    }),
  ),
);

it.live("a leg that fails before Take over's redirect returns is not lost", () =>
  withAnsweredCall(({ phone, call, provider }) =>
    Effect.gen(function* () {
      provider.state.duringRedirect = () =>
        provider.post("transfer", { CallSid: "CA-leg", ParentCallSid: SID, CallStatus: "busy" });
      const taken = yield* phone.takeOver(call.id);
      expect(taken.transfer).toEqual({ to: USER_PHONE, state: "no-answer" });
      expect(taken.transcript.slice(-2).map((line) => line.text)).toEqual([
        "Transferred to you at (608) 555-0100.",
        "Your phone wasn't answered.",
      ]);
    }),
  ),
);

it.live("a call that ends before Take over's redirect returns is still filed by the transfer", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      // The business hangs up while the redirect is out, and the user's phone had picked up.
      provider.state.own = { status: "completed" };
      provider.state.duringRedirect = async () => {
        await provider.post("status", { CallSid: SID, CallStatus: "completed" });
        await provider.post("transfer", {
          CallSid: "CA-leg",
          ParentCallSid: SID,
          CallStatus: "in-progress",
        });
      };
      yield* phone.takeOver(call.id);
      const ended = yield* until((current) => current.outcome !== null);
      expect(ended).toMatchObject({
        status: "completed",
        outcome: "taken-over",
        summary: "The call was connected to your phone.",
        transfer: { to: USER_PHONE, state: "answered" },
      });
    }),
  ),
);

it.live("a call is transferred once: a second Take over is refused", () =>
  withAnsweredCall(({ phone, call, provider }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      const again = yield* Effect.flip(phone.takeOver(call.id));
      expect(again.reason).toBe("busy");
      expect(provider.state.twiml).toHaveLength(1);
    }),
  ),
);

it.live("a transfer callback for another call or another leg is refused", () =>
  withAnsweredCall(({ phone, call, provider }) =>
    Effect.gen(function* () {
      // Before any redirect the call has one SID, and nothing else names it.
      const foreign = yield* provider.webhook("transfer", {
        CallSid: "CA-other",
        DialCallStatus: "completed",
      });
      expect(foreign.status).toBe(404);
      yield* phone.takeOver(call.id);
      const orphan = yield* provider.webhook("transfer", { CallStatus: "completed" });
      expect(orphan.status).toBe(404);
      yield* provider.webhook("transfer", {
        CallSid: "CA-leg",
        ParentCallSid: SID,
        CallStatus: "ringing",
      });
      const otherLeg = yield* provider.webhook("transfer", {
        CallSid: "CA-leg-2",
        ParentCallSid: SID,
        CallStatus: "in-progress",
      });
      expect(otherLeg.status).toBe(404);
      // The leg can't pass itself off as the call.
      const legAsCall = yield* provider.webhook("status", {
        CallSid: "CA-leg",
        CallStatus: "completed",
      });
      expect(legAsCall.status).toBe(404);
      expect((yield* phone.get(call.id)).transfer?.state).toBe("ringing");
    }),
  ),
);

it.live("after Take over's redirect, the call's new segment SID is still the call's", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      // SignalWire starts a new segment, under a new CallSid, when cXML re-routes a leg.
      provider.state.parentSid = "CA-segment";
      const leg = yield* provider.webhook("transfer", {
        CallSid: "CA-leg",
        ParentCallSid: "CA-segment",
        CallStatus: "in-progress",
      });
      expect(leg.status).toBe(204);
      expect((yield* phone.get(call.id)).transfer?.state).toBe("answered");
      // Only one: a third SID on the same token is refused.
      const third = yield* provider.webhook("status", {
        CallSid: "CA-third",
        CallStatus: "completed",
      });
      expect(third.status).toBe(404);
      const action = yield* provider.webhook("transfer", {
        CallSid: "CA-segment",
        DialCallSid: "CA-leg",
        DialCallStatus: "completed",
      });
      expect(action.body).toContain("<Hangup/>");
      // The call's own end, under its new SID, files it.
      yield* provider.webhook("status", { CallSid: "CA-segment", CallStatus: "completed" });
      const filed = yield* until((current) => current.endedAt !== null);
      expect(filed).toMatchObject({ outcome: "taken-over", transfer: { state: "answered" } });
    }),
  ),
);

it.live("a call the user hangs up is filed as theirs, not as partly done", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      const hungUp = yield* phone.hangup(call.id);
      expect(provider.state.hangups).toBe(1);
      expect(hungUp.status).toBe("completed");
      const ended = yield* until((current) => current.summary !== null);
      // "partial" is what clients from before `endedBy` know; the field says who ended it.
      expect(ended).toMatchObject({ outcome: "partial", endedBy: "user" });
      expect(ended.transcript.at(-1)?.text).toBe("You hung up.");
    }),
  ),
);

it.live("an agent hanging up through its tool isn't filed as the user's", () =>
  withAnsweredCall(({ phone, call, until }) =>
    Effect.gen(function* () {
      yield* phone.hangup(call.id, "agent");
      const ended = yield* until((current) => current.summary !== null);
      expect(ended.outcome).toBe("partial");
      expect(ended.endedBy).toBeUndefined();
      expect(ended.transcript.at(-1)?.text).toBe("The agent hung up.");
    }),
  ),
);

/** A call whose placing the provider holds until `release`, for hang-ups before the SID. */
const withDialingCall = <A, E>(
  run: (context: {
    readonly phone: Phone.PhoneCallService["Service"];
    readonly id: string;
    readonly provider: ReturnType<typeof fakeSignalWire>;
    readonly release: () => void;
    readonly placing: Fiber.Fiber<PhoneCall, Phone.PhoneError>;
  }) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const port = yield* Effect.promise(freePort);
    const provider = fakeSignalWire(port);
    const created = Promise.withResolvers<void>();
    provider.state.createGate = created.promise;
    return yield* Effect.gen(function* () {
      yield* configure(port);
      const phone = yield* Phone.PhoneCallService;
      const first = yield* phone.events.pipe(Stream.runHead, Effect.forkScoped);
      yield* Effect.yieldNow;
      const placing = yield* Effect.forkScoped(phone.place(CALL));
      const dialing = yield* Fiber.join(first);
      if (dialing._tag === "None") return expect.unreachable();
      return yield* run({
        phone,
        id: dialing.value.call.id,
        provider,
        release: () => created.resolve(),
        placing,
      });
    }).pipe(Effect.scoped, Effect.provide(service(port).pipe(Layer.provideMerge(home()))));
  }).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())));

it.live("a call hung up before the provider returned it is ended once it does", () =>
  withDialingCall(({ phone, id, provider, release, placing }) =>
    Effect.gen(function* () {
      // The hang-up waits for the call's SID rather than calling it over before the provider has.
      const hanging = yield* Effect.forkScoped(phone.hangup(id));
      yield* Effect.yieldNow;
      expect((yield* phone.get(id)).status).toBe("dialing");
      release();
      const hungUp = yield* Fiber.join(hanging);
      expect(hungUp.status).toBe("canceled");
      yield* Fiber.join(placing);
      // The provider was asked to end the call it had just started.
      expect(provider.state.hangups).toBe(1);
      expect(yield* phone.get(id)).toMatchObject({ status: "canceled", outcome: "canceled" });
    }),
  ),
);

it.live("a hang-up before the SID that the provider then refuses is the user's to see", () =>
  withDialingCall(({ phone, id, provider, release, placing }) =>
    Effect.gen(function* () {
      provider.state.failHangup = true;
      const hanging = yield* Effect.forkScoped(Effect.flip(phone.hangup(id)));
      yield* Effect.yieldNow;
      release();
      const refused = yield* Fiber.join(hanging);
      expect(refused.reason).toBe("provider");
      yield* Fiber.join(placing);
      // The business may still be ringing: the call isn't shown as over.
      const call = yield* phone.get(id);
      expect(call.status).toBe("dialing");
      expect(call.outcome).toBeNull();
    }),
  ),
);

it.live("a Hang up the provider refuses doesn't credit the user when the call ends later", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      provider.state.failHangup = true;
      const refused = yield* Effect.flip(phone.hangup(call.id));
      expect(refused.reason).toBe("provider");
      expect((yield* phone.get(call.id)).status).toBe("in-progress");
      // The other side then hangs up.
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const ended = yield* until((current) => current.summary !== null);
      expect(ended.outcome).toBe("partial");
      expect(ended.endedBy).toBeUndefined();
      expect(ended.transcript.map((line) => line.text)).not.toContain("You hung up.");
    }),
  ),
);

it.live(
  "a Hang up the provider never answers isn't credited when the other side ends the call",
  () =>
    withAnsweredCall(({ phone, call, provider, until }) =>
      Effect.scoped(
        Effect.gen(function* () {
          provider.state.stallHangup = true;
          const hanging = yield* Effect.forkScoped(phone.hangup(call.id));
          yield* Effect.promise(() => expect.poll(() => provider.state.hangupsAsked).toBe(1));
          // The business hangs up while the request is still out: who ended it isn't known.
          yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
          yield* Fiber.join(hanging);
          const ended = yield* until((current) => current.summary !== null);
          expect(ended.endedBy).toBeUndefined();
          expect(ended.transcript.map((line) => line.text)).not.toContain("You hung up.");
        }),
      ),
    ),
);

it.live(
  "a hang-up saved as partly done, before it had its own outcome, is read as the user's",
  () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const old = {
        id: "old-call",
        threadId: null,
        botId: "bot-1",
        to: "+16085550142",
        recipientName: "Lakeside Dental",
        objective: "Move the cleaning to next week",
        callerId: "+16085550111",
        engine: "gemini",
        status: "completed",
        createdAt: "2026-11-30T15:00:00.000Z",
        answeredAt: "2026-11-30T15:00:10.000Z",
        endedAt: "2026-11-30T15:02:00.000Z",
        transcript: [{ at: "2026-11-30T15:02:00.000Z", speaker: "system", text: "You hung up." }],
        pendingQuestion: null,
        summary: "The call ended before the assistant finished.",
        outcome: "partial",
        hasRecording: false,
        error: null,
      } satisfies PhoneCall;
      const partly = { ...old, id: "partly-done", transcript: [] };
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(stateDir, { recursive: true });
        await NodeFSP.writeFile(
          NodePath.join(stateDir, "matter-phone-calls.json"),
          JSON.stringify({ calls: [old, partly] }),
        );
      });
      const port = yield* Effect.promise(freePort);
      const calls = yield* Effect.gen(function* () {
        const phone = yield* Phone.PhoneCallService;
        return yield* phone.list();
      }).pipe(Effect.provide(service(port)));
      expect(calls.find((call) => call.id === "old-call")).toMatchObject({
        outcome: "partial",
        endedBy: "user",
      });
      expect(calls.find((call) => call.id === "partly-done")?.endedBy).toBeUndefined();
    }).pipe(Effect.provide(home())),
);

it.live("a transfer that was ringing when Matter stopped is settled from the provider", () =>
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const port = yield* Effect.promise(freePort);
    const provider = fakeSignalWire(port);
    provider.state.leg = "completed";
    const interrupted = {
      id: "interrupted",
      threadId: null,
      botId: "bot-1",
      to: "+16085550142",
      recipientName: "Lakeside Dental",
      objective: "Move the cleaning to next week",
      callerId: "+16085550111",
      engine: "gemini",
      status: "taken-over",
      // Recent: a restart asks the provider only about the last day's transfers.
      createdAt: RECENT,
      answeredAt: RECENT,
      endedAt: null,
      transcript: [],
      pendingQuestion: null,
      summary: null,
      outcome: null,
      hasRecording: false,
      error: null,
      transfer: { to: USER_PHONE, state: "ringing" },
    } satisfies PhoneCall;
    yield* Effect.gen(function* () {
      const addons = yield* AddonConfigService.AddonConfigService;
      yield* addons.updateConfig(MATTER_PHONE_ADDON_ID, {
        space: "fake.signalwire.test",
        accountId: "project",
      });
    }).pipe(Effect.provide(AddonConfigService.layer));
    yield* Effect.promise(async () => {
      await NodeFSP.writeFile(
        NodePath.join(stateDir, "matter-phone-secrets.json"),
        JSON.stringify({ token: "not-a-real-token" }),
      );
      await NodeFSP.writeFile(
        NodePath.join(stateDir, "matter-phone-calls.json"),
        JSON.stringify({
          calls: [
            { ...interrupted, callSid: SID },
            // Ended while the phone rang, and Matter stopped before the leg was heard from.
            {
              ...interrupted,
              id: "ended-ringing",
              status: "completed",
              endedAt: "2026-12-07T15:02:00.000Z",
              outcome: "taken-over",
              summary: "The call was transferred to your phone.",
              callSid: SID,
            },
          ],
        }),
      );
    });
    yield* Effect.gen(function* () {
      const phone = yield* Phone.PhoneCallService;
      const until = yield* watch(phone, interrupted.id);
      const settled = yield* until((current) => current.transfer?.state !== "ringing");
      // Handed to the user's phone and picked up there: over for Matter, and not a failure.
      expect(settled).toMatchObject({
        status: "completed",
        outcome: "taken-over",
        error: null,
        summary: "The call was connected to your phone.",
        transfer: { to: USER_PHONE, state: "answered" },
      });
      expect(yield* phone.get("ended-ringing")).toMatchObject({
        summary: "The call was connected to your phone.",
        transfer: { state: "answered" },
      });
    }).pipe(Effect.scoped, Effect.provide(service(port)));
  }).pipe(Effect.provide(home()), Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))),
);

it.live("a new event stream opens with the calls a client could have missed", () =>
  withAnsweredCall(({ phone, call, until }) =>
    Effect.gen(function* () {
      yield* phone.hangup(call.id);
      const ended = yield* until((current) => current.summary !== null);
      // Opened after the call ended: the stream still says so first, without a refresh.
      const first = yield* phone.events.pipe(Stream.runHead);
      if (first._tag === "None") return expect.unreachable();
      expect(first.value.call).toMatchObject({ id: call.id, status: "completed" });
      expect(first.value.call.updatedAt! >= ended.updatedAt!).toBe(true);
    }),
  ),
);

it.live("every change to a call is stamped later than the one before it", () =>
  withAnsweredCall(({ phone, call, provider }) =>
    Effect.gen(function* () {
      const before = yield* phone.get(call.id);
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const after = yield* phone.get(call.id);
      expect(before.updatedAt).toBeDefined();
      expect(after.updatedAt! > before.updatedAt!).toBe(true);
    }),
  ),
);

/** Starts the call's voice engine as the provider's answer does, and returns its hooks. */
const engineOf = (provider: ReturnType<typeof fakeSignalWire>) =>
  Effect.promise(async () => {
    const before = engines.length;
    await provider.post("twiml", { CallSid: SID });
    await expect.poll(() => engines.length).toBe(before + 1);
    return engines.at(-1)!.hooks;
  });

it.live("a transfer the provider confirms wins over the assistant's own result", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      const hooks = yield* engineOf(provider);
      // The assistant wraps up while Take over's redirect is with the provider.
      provider.state.duringRedirect = async () => {
        hooks.onEndCall("Moved the cleaning to Tuesday at 3.", "success");
      };
      const taken = yield* phone.takeOver(call.id);
      expect(taken.status).toBe("taken-over");
      // The call is the user's phone's now: the assistant's goodbye doesn't hang it up.
      expect(provider.state.hangups).toBe(0);
      yield* provider.webhook("transfer", {
        CallSid: "CA-leg",
        ParentCallSid: SID,
        CallStatus: "in-progress",
      });
      provider.state.own = { status: "completed" };
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended).toMatchObject({
        outcome: "taken-over",
        summary: "Moved the cleaning to Tuesday at 3. The call was connected to your phone.",
        transfer: { state: "answered" },
      });
    }),
  ),
);

it.live("the assistant's result stands when the provider refuses Take over", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      const hooks = yield* engineOf(provider);
      provider.state.duringRedirect = async () => {
        hooks.onEndCall("Moved the cleaning to Tuesday at 3.", "success");
        throw new Error("refused");
      };
      yield* Effect.flip(phone.takeOver(call.id));
      // Its goodbye goes through once the redirect is known to have failed.
      yield* Effect.promise(() => expect.poll(() => provider.state.hangups).toBe(1));
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended).toMatchObject({
        outcome: "success",
        summary: "Moved the cleaning to Tuesday at 3.",
      });
      expect(ended.transfer).toBeUndefined();
    }),
  ),
);

it.live("a handover the user answered isn't filed on the provider's silence about the leg", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      yield* provider.webhook("transfer", {
        CallSid: "CA-leg",
        ParentCallSid: SID,
        CallStatus: "in-progress",
      });
      // The first segment ends, and the provider can't be asked whether the user is still on.
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      yield* Effect.promise(() =>
        expect.poll(() => provider.state.asked.length).toBeGreaterThan(4),
      );
      expect(yield* phone.get(call.id)).toMatchObject({ status: "taken-over", endedAt: null });
      // The leg's own last word files it.
      yield* provider.webhook("transfer", {
        CallSid: "CA-leg",
        ParentCallSid: SID,
        CallStatus: "completed",
      });
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended).toMatchObject({ outcome: "taken-over", transfer: { state: "answered" } });
    }),
  ),
);

/** Take over's redirect has reached the provider. */
const redirectAsked = (provider: ReturnType<typeof fakeSignalWire>) =>
  Effect.promise(() => expect.poll(() => provider.state.twiml).toHaveLength(1));

it.live("a leg the provider reports confirms Take over when the redirect's reply never comes", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const hooks = yield* engineOf(provider);
        provider.state.stallRedirect = true;
        const taking = yield* Effect.forkScoped(phone.takeOver(call.id));
        yield* redirectAsked(provider);
        // The assistant wraps up, then the user's phone picks up, all before any reply.
        hooks.onEndCall("Moved the cleaning to Tuesday at 3.", "success");
        yield* provider.webhook("transfer", {
          CallSid: "CA-leg",
          ParentCallSid: SID,
          CallStatus: "in-progress",
        });
        expect((yield* Fiber.join(taking)).status).toBe("taken-over");
        // The call is on the user's phone: the assistant's goodbye never hangs it up.
        expect(provider.state.hangupsAsked).toBe(0);
        provider.state.own = { status: "completed" };
        yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
        const ended = yield* until((current) => current.endedAt !== null);
        expect(ended).toMatchObject({ outcome: "taken-over", transfer: { state: "answered" } });
      }),
    ),
  ),
);

it.live(
  "the assistant's goodbye after an unanswered redirect asks for the leg before hanging up",
  () =>
    withAnsweredCall(({ phone, call, provider, until }) =>
      Effect.gen(function* () {
        const hooks = yield* engineOf(provider);
        provider.state.stallRedirect = true;
        // The provider rang the user's phone, but its leg callback hasn't come yet.
        provider.state.leg = "ringing";
        expect((yield* Effect.flip(phone.takeOver(call.id))).reason).toBe("provider");
        hooks.onEndCall("Moved the cleaning to Tuesday at 3.", "success");
        const handed = yield* until((current) => current.transfer !== undefined);
        expect(handed).toMatchObject({ status: "taken-over", transfer: { state: "ringing" } });
        // Its goodbye never hangs up the call the user is picking up.
        expect(provider.state.hangupsAsked).toBe(0);
      }),
    ),
);

it.live("the segment and leg a transfer's callbacks name are saved as they're learned", () =>
  withAnsweredCall(({ phone, call, provider, stateDir }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      yield* provider.webhook("transfer", {
        CallSid: "CA-leg",
        ParentCallSid: "CA-segment-2",
        CallStatus: "ringing",
      });
      // A restart now still knows which segment and leg to ask the provider about.
      yield* Effect.promise(() =>
        expect
          .poll(async () => {
            const { calls } = JSON.parse(
              await NodeFSP.readFile(NodePath.join(stateDir, "matter-phone-calls.json"), "utf8"),
            ) as { calls: ReadonlyArray<Record<string, unknown>> };
            return calls.find((saved) => saved.id === call.id);
          })
          .toMatchObject({ redirectSid: "CA-segment-2", legSid: "CA-leg" }),
      );
    }),
  ),
);

it.live("a redirect the provider never answers holds filing only to its deadline", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.scoped(
      Effect.gen(function* () {
        provider.state.stallRedirect = true;
        const taking = yield* Effect.forkScoped(Effect.flip(phone.takeOver(call.id)));
        yield* redirectAsked(provider);
        yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
        const heard = yield* DateTime.now;
        // Filed once the request's deadline (300 ms here, inside `until`'s 5 s) has passed.
        const ended = yield* until((current) => current.outcome !== null);
        // By what is known: no leg rang.
        expect(ended.outcome).toBe("partial");
        expect(ended.transfer).toBeUndefined();
        // It ended when the provider said so: the wait for the redirect isn't time on the call.
        expect(ended.endedAt! <= DateTime.formatIso(heard)).toBe(true);
        expect((yield* Fiber.join(taking)).reason).toBe("provider");
      }),
    ),
  ),
);

it.live("a redirect the provider never answered still counts once it lists the leg", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.scoped(
      Effect.gen(function* () {
        provider.state.stallRedirect = true;
        // Picked up, and over with the call.
        provider.state.leg = "completed";
        const taking = yield* Effect.forkScoped(Effect.flip(phone.takeOver(call.id)));
        yield* redirectAsked(provider);
        yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
        const ended = yield* until((current) => current.outcome !== null);
        expect(ended).toMatchObject({
          outcome: "taken-over",
          transfer: { to: USER_PHONE, state: "answered" },
        });
        yield* Fiber.join(taking);
      }),
    ),
  ),
);

/** A call record as an earlier launch saved it, with the provider's SID. */
const savedCall = (patch: Partial<PhoneCall> & { readonly id: string }) => ({
  threadId: null,
  botId: "bot-1",
  to: "+16085550142",
  recipientName: "Lakeside Dental",
  objective: "Move the cleaning to next week",
  callerId: "+16085550111",
  engine: "gemini" as const,
  status: "in-progress" as const,
  createdAt: RECENT,
  answeredAt: RECENT,
  endedAt: null,
  transcript: [],
  pendingQuestion: null,
  summary: null,
  outcome: null,
  hasRecording: false,
  error: null,
  callSid: SID,
  ...patch,
});

/** The service started over `calls`, saved by an earlier launch, against the fake provider. */
const afterRestart = <A, E>(
  calls: ReadonlyArray<unknown>,
  setup: (provider: ReturnType<typeof fakeSignalWire>, stateDir: string) => void,
  run: (
    phone: Phone.PhoneCallService["Service"],
    stateDir: string,
  ) => Effect.Effect<A, E, Scope.Scope>,
  timings: Partial<Phone.PhoneTimings> = {},
) =>
  Effect.gen(function* () {
    thread.posts.length = 0;
    thread.failures = 0;
    thread.sends = 0;
    thread.gone = false;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const port = yield* Effect.promise(freePort);
    const provider = fakeSignalWire(port);
    setup(provider, stateDir);
    yield* Effect.gen(function* () {
      const addons = yield* AddonConfigService.AddonConfigService;
      yield* addons.updateConfig(MATTER_PHONE_ADDON_ID, {
        space: "fake.signalwire.test",
        accountId: "project",
      });
    }).pipe(Effect.provide(AddonConfigService.layer));
    yield* Effect.promise(async () => {
      await NodeFSP.writeFile(
        NodePath.join(stateDir, "matter-phone-secrets.json"),
        JSON.stringify({ token: "not-a-real-token" }),
      );
      await NodeFSP.writeFile(
        NodePath.join(stateDir, "matter-phone-calls.json"),
        JSON.stringify({ calls }),
      );
    });
    return yield* Effect.gen(function* () {
      return yield* run(yield* Phone.PhoneCallService, stateDir);
    }).pipe(Effect.scoped, Effect.provide(service(port, timings)));
  }).pipe(Effect.provide(home()), Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())));

/** A moment `minutes` before the file loaded. */
const minutesBefore = (minutes: number) => DateTime.subtract(LOADED, { minutes });

it.live(
  "a call a restart cut off ends at its last activity, then at the provider's end time",
  () => {
    const spoke = DateTime.formatIso(minutesBefore(2));
    // RFC 2822 dates keep whole seconds.
    const providerEnd = DateTime.startOf(minutesBefore(1), "second");
    return afterRestart(
      [
        savedCall({
          id: "cut-off",
          createdAt: DateTime.formatIso(minutesBefore(4)),
          answeredAt: DateTime.formatIso(minutesBefore(3)),
          transcript: [{ at: spoke, speaker: "other", text: "One moment please." }],
        }),
      ],
      (provider) => {
        // The provider can't be reached at first.
        provider.state.ownFailures = 1;
        provider.state.own = {
          status: "completed",
          end_time: DateTime.toDateUtc(providerEnd).toUTCString(),
        };
      },
      (phone) =>
        Effect.gen(function* () {
          // Not the time Matter came back: that would stretch the call by the time it was down.
          expect(yield* phone.get("cut-off")).toMatchObject({ status: "failed", endedAt: spoke });
          const until = yield* watch(phone, "cut-off");
          const settled = yield* until((current) => current.endedAt !== spoke);
          expect(settled.endedAt).toBe(DateTime.formatIso(providerEnd));
        }),
    );
  },
);

it.live("an end time a second restart still lacks is asked for, of the call's last segment", () => {
  const providerEnd = DateTime.startOf(minutesBefore(1), "second");
  const stoodIn = DateTime.formatIso(minutesBefore(2));
  let asked: ReadonlyArray<string> = [];
  return afterRestart(
    [
      {
        // Filed by an earlier restart while the provider was down: its end time stands in.
        ...savedCall({
          id: "redirected",
          status: "failed",
          createdAt: DateTime.formatIso(minutesBefore(4)),
          answeredAt: DateTime.formatIso(minutesBefore(3)),
          endedAt: stoodIn,
        }),
        redirectSid: "CA-segment-2",
        endTimePending: true,
      },
    ],
    (provider) => {
      asked = provider.state.asked;
      provider.state.own = {
        status: "completed",
        end_time: DateTime.toDateUtc(providerEnd).toUTCString(),
      };
    },
    (phone) =>
      Effect.gen(function* () {
        const until = yield* watch(phone, "redirected");
        const settled = yield* until((current) => current.endedAt !== stoodIn);
        expect(settled.endedAt).toBe(DateTime.formatIso(providerEnd));
        expect(settled).not.toHaveProperty("endTimePending");
        expect(asked[0]).toBe("CA-segment-2");
      }),
  );
});

it.live("a transfer still ringing when Matter came back is asked about again later", () =>
  afterRestart(
    [
      savedCall({
        id: "ringing",
        status: "taken-over",
        transfer: { to: USER_PHONE, state: "ringing" },
      }),
    ],
    (provider) => {
      provider.state.own = { status: "completed" };
      // Still ringing on the first two asks, then picked up.
      provider.state.legs = ["ringing", "ringing", "completed"];
    },
    (phone) =>
      Effect.gen(function* () {
        const until = yield* watch(phone, "ringing");
        const settled = yield* until((current) => current.transfer?.state === "answered");
        expect(settled).toMatchObject({
          status: "completed",
          outcome: "taken-over",
          summary: "The call was connected to your phone.",
        });
      }),
  ),
);

it("the thread's result names an agent's hang-up and keeps what happened on the line", () => {
  const call: PhoneCall = {
    ...savedCall({ id: "agent-ended", status: "completed" }),
    outcome: "partial",
    endedAt: RECENT,
    summary: "The assistant was on hold when the agent ended the call.",
    transcript: [
      { at: RECENT, speaker: "other", text: "Please hold." },
      { at: RECENT, speaker: "system", text: "The agent hung up." },
    ],
  };
  const message = Phone.callResultMessage(call, true);
  expect(message).toContain("ended: partial, hung up by the agent (phone_call_hangup)");
  // Who ended it is said even when the call went well.
  expect(Phone.callResultMessage({ ...call, outcome: "success" }, true)).toContain(
    "ended: success, hung up by the agent (phone_call_hangup)",
  );
  expect(message).toContain("(The agent hung up.)");
});

/** What the service saved of a call, private fields included. */
const savedRecord = (stateDir: string, id: string) => async () => {
  const { calls } = JSON.parse(
    await NodeFSP.readFile(NodePath.join(stateDir, "matter-phone-calls.json"), "utf8"),
  ) as { calls: ReadonlyArray<Record<string, unknown>> };
  return calls.find((saved) => saved.id === id);
};
const postIds = () => thread.posts.map((post) => post.id);
/** The call placed from a chat, which is owed its result. */
const THREAD_CALL = { ...CALL, threadId: THREAD };

it.live("a call's thread gets its result once, and the record says it was told", () =>
  withAnsweredCall(
    ({ call, provider, until, stateDir }) =>
      Effect.gen(function* () {
        // Owed from the moment it is placed, so a restart mid-call knows.
        yield* Effect.promise(() =>
          expect.poll(savedRecord(stateDir, call.id)).toMatchObject({ resultPosted: false }),
        );
        // The thread can't take it at first.
        thread.failures = 2;
        yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
        yield* until((current) => current.outcome !== null);
        yield* Effect.promise(() =>
          expect.poll(postIds).toEqual([`matter-phone:result:${call.id}`]),
        );
        expect(thread.posts[0]!.text).toContain("ended: partial");
        yield* Effect.promise(() =>
          expect
            .poll(savedRecord(stateDir, call.id))
            .toMatchObject({ resultPosted: "partial:none", resultIntent: "partial:none" }),
        );
      }),
    THREAD_CALL,
  ),
);

it.live("a restart posts the results earlier launches still owed their threads, each once", () =>
  Effect.gen(function* () {
    thread.posts.length = 0;
    thread.failures = 0;
    thread.sends = 0;
    thread.gone = false;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const port = yield* Effect.promise(freePort);
    fakeSignalWire(port);
    const filed = {
      threadId: THREAD,
      status: "completed" as const,
      endedAt: RECENT,
      outcome: "success" as const,
      summary: "Moved the cleaning to Tuesday at 3.",
    };
    yield* Effect.promise(() =>
      NodeFSP.writeFile(
        NodePath.join(stateDir, "matter-phone-calls.json"),
        JSON.stringify({
          calls: [
            // On the line when Matter stopped.
            { ...savedCall({ id: "cut-off", threadId: THREAD }), resultPosted: false },
            // The same, saved by a Matter from before results were tracked.
            savedCall({ id: "cut-off-older", threadId: THREAD }),
            // Over at the provider, and Matter stopped before filing it.
            {
              ...savedCall({ id: "unfiled", threadId: THREAD, status: "completed" }),
              resultPosted: false,
            },
            // Filed, and Matter stopped before its thread heard.
            { ...savedCall({ id: "filed", ...filed }), resultPosted: false, hungUpByAgent: true },
            // Told already, and one from before results were tracked: neither is posted again.
            { ...savedCall({ id: "told", ...filed }), resultPosted: "success:none" },
            savedCall({ id: "older", ...filed }),
            // No thread to tell.
            savedCall({ id: "bot-call" }),
          ],
        }),
      ),
    );
    const owed = ["cut-off", "cut-off-older", "filed", "unfiled"].map(
      (id) => `matter-phone:result:${id}`,
    );
    yield* Effect.gen(function* () {
      const phone = yield* Phone.PhoneCallService;
      yield* Effect.promise(() => expect.poll(() => postIds().toSorted()).toEqual(owed));
      const text = (id: string) =>
        thread.posts.find((post) => post.id === `matter-phone:result:${id}`)!.text;
      expect(text("cut-off")).toContain("Problem: Matter restarted during the call.");
      expect(text("filed")).toContain("ended: success, hung up by the agent (phone_call_hangup)");
      // Filed on the way back up, so the thread isn't told of half a record.
      expect(yield* phone.get("unfiled")).toMatchObject({
        outcome: "partial",
        endedAt: RECENT,
        summary: "The call ended before the assistant finished.",
      });
      expect(text("unfiled")).toContain("ended: partial");
      // A cut-off call has no outcome on its record, and its message names none.
      expect(text("cut-off")).toContain("ended: cut off");
      yield* Effect.promise(() =>
        expect
          .poll(savedRecord(stateDir, "unfiled"))
          .toMatchObject({ resultPosted: "partial:none" }),
      );
      yield* Effect.promise(() =>
        expect
          .poll(savedRecord(stateDir, "cut-off"))
          .toMatchObject({ resultPosted: "failed:none" }),
      );
    }).pipe(Effect.scoped, Effect.provide(service(port)));
    // The next launch owes nothing.
    yield* Effect.gen(function* () {
      yield* Phone.PhoneCallService;
      const sends = thread.sends;
      // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- proves no send follows; nothing marks a post that never happens.
      yield* Effect.sleep("300 millis");
      expect(thread.sends).toBe(sends);
      expect(postIds().toSorted()).toEqual(owed);
    }).pipe(Effect.scoped, Effect.provide(service(port)));
  }).pipe(Effect.provide(home()), Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))),
);

it.live(
  "a leg's callback after an unanswered redirect's call was filed makes the record a handover",
  () =>
    withAnsweredCall(
      ({ phone, call, provider, until, stateDir }) =>
        Effect.gen(function* () {
          const hooks = yield* engineOf(provider);
          provider.state.stallRedirect = true;
          expect((yield* Effect.flip(phone.takeOver(call.id))).reason).toBe("provider");
          // Unresolved, and saved as that: a restart would still ask.
          yield* Effect.promise(() =>
            expect
              .poll(savedRecord(stateDir, call.id))
              .toMatchObject({ lostRedirectTo: USER_PHONE }),
          );
          // The provider lists no leg, so the assistant's goodbye ends and files the call.
          hooks.onEndCall("Moved the cleaning to Tuesday at 3.", "success");
          yield* Effect.promise(() => expect.poll(() => provider.state.hangups).toBe(1));
          yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
          const filed = yield* until((current) => current.outcome !== null);
          expect(filed).toMatchObject({ outcome: "success" });
          expect(filed.transfer).toBeUndefined();
          // The redirect had rung the user's phone after all: its leg's callback trails the call.
          const late = yield* provider.webhook("transfer", {
            CallSid: "CA-leg",
            ParentCallSid: SID,
            CallStatus: "completed",
          });
          expect(late.status).toBe(204);
          const corrected = yield* until((current) => current.outcome === "taken-over");
          expect(corrected).toMatchObject({
            status: "completed",
            transfer: { to: USER_PHONE, state: "answered" },
            summary: "Moved the cleaning to Tuesday at 3. The call was connected to your phone.",
          });
          expect(corrected.transcript.slice(-2).map((line) => line.text)).toEqual([
            "Transferred to you at (608) 555-0100.",
            "Your phone picked up.",
          ]);
          // Its thread hears of the call once, as the handover it was.
          yield* Effect.promise(() =>
            expect.poll(postIds).toEqual([`matter-phone:result:${call.id}`]),
          );
          expect(thread.posts[0]!.text).toContain("ended: taken-over");
          yield* Effect.promise(() =>
            expect.poll(savedRecord(stateDir, call.id)).toMatchObject({ lostRedirectTo: null }),
          );
        }),
      THREAD_CALL,
    ),
);

it.live(
  "a handover the provider confirms only after the result was posted corrects the record and tells the thread",
  () =>
    withAnsweredCall(
      ({ phone, call, provider, until }) =>
        Effect.gen(function* () {
          provider.state.stallRedirect = true;
          // The provider can't be asked about the leg while the call ends and is filed.
          provider.state.legDown = true;
          yield* Effect.flip(phone.takeOver(call.id));
          yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
          yield* until((current) => current.outcome === "partial");
          const result = `matter-phone:result:${call.id}`;
          yield* Effect.promise(() => expect.poll(postIds).toEqual([result]));
          expect(thread.posts[0]!.text).toContain("ended: partial");
          // It is back, and lists the leg the redirect dialed.
          provider.state.leg = "completed";
          provider.state.legDown = false;
          const corrected = yield* until((current) => current.outcome === "taken-over");
          expect(corrected).toMatchObject({ transfer: { to: USER_PHONE, state: "answered" } });
          // One short follow-up, so the chat and the agent don't keep the older result.
          const update = `matter-phone:update:${call.id}:taken-over:answered`;
          yield* Effect.promise(() => expect.poll(postIds).toEqual([result, update]));
          expect(thread.posts[1]!.text).toContain("it is now filed as taken over by the user");
          expect(thread.posts[1]!.text).toContain("The call was connected to your phone.");
          const sends = thread.sends;
          // oxlint-disable-next-line t3code/no-real-time-wait-in-tests -- proves no send follows; nothing marks a post that never happens.
          yield* Effect.sleep("200 millis");
          expect(thread.sends).toBe(sends);
          expect(postIds()).toHaveLength(2);
        }),
      THREAD_CALL,
    ),
);

it.live("a transfer the provider settles after the result was posted is told to the thread", () =>
  withAnsweredCall(
    ({ phone, call, provider, until }) =>
      Effect.gen(function* () {
        yield* phone.takeOver(call.id);
        provider.state.legDown = true;
        yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
        yield* until((current) => current.endedAt !== null);
        const result = `matter-phone:result:${call.id}`;
        yield* Effect.promise(() => expect.poll(postIds).toEqual([result]));
        expect(thread.posts[0]!.text).toContain("The call was transferred to your phone.");
        provider.state.leg = "failed";
        provider.state.legDown = false;
        yield* until((current) => current.transfer?.state === "failed");
        yield* Effect.promise(() =>
          expect
            .poll(postIds)
            .toEqual([result, `matter-phone:update:${call.id}:taken-over:failed`]),
        );
        expect(thread.posts[1]!.text).toContain("The call couldn't be transferred to your phone.");
      }),
    THREAD_CALL,
  ),
);

it.live("an unanswered redirect saved unsettled is settled from the provider after a restart", () =>
  afterRestart(
    [
      {
        ...savedCall({
          id: "rang",
          threadId: THREAD,
          status: "completed",
          endedAt: RECENT,
          outcome: "success",
          summary: "Moved the cleaning to Tuesday at 3.",
        }),
        lostRedirectTo: USER_PHONE,
        resultPosted: "success:none",
      },
      {
        ...savedCall({
          id: "never-rang",
          status: "completed",
          endedAt: RECENT,
          outcome: "partial",
          summary: "The call ended before the assistant finished.",
        }),
        // The provider lists no leg under this call.
        callSid: "CA-other",
        lostRedirectTo: USER_PHONE,
      },
    ],
    (provider) => {
      provider.state.leg = "completed";
    },
    (phone, stateDir) =>
      Effect.gen(function* () {
        const until = yield* watch(phone, "rang");
        const corrected = yield* until((current) => current.outcome === "taken-over");
        expect(corrected).toMatchObject({
          transfer: { to: USER_PHONE, state: "answered" },
          summary: "Moved the cleaning to Tuesday at 3. The call was connected to your phone.",
        });
        yield* Effect.promise(() =>
          expect.poll(postIds).toEqual(["matter-phone:update:rang:taken-over:answered"]),
        );
        // Asked and answered: the redirect never rang the phone, and the call stays as filed.
        yield* Effect.promise(() =>
          expect
            .poll(savedRecord(stateDir, "never-rang"))
            .toMatchObject({ lostRedirectTo: null, outcome: "partial" }),
        );
        expect((yield* phone.get("never-rang")).transfer).toBeUndefined();
      }),
  ),
);

it.live(
  "a provider that calls a cut-off call over without an end time is asked again, then its last activity stands",
  () => {
    const spoke = DateTime.formatIso(minutesBefore(2));
    let asked: ReadonlyArray<string> = [];
    return afterRestart(
      [
        savedCall({
          id: "cut-off",
          createdAt: DateTime.formatIso(minutesBefore(4)),
          answeredAt: DateTime.formatIso(minutesBefore(3)),
          transcript: [{ at: spoke, speaker: "other", text: "One moment please." }],
        }),
      ],
      (provider) => {
        asked = provider.state.asked;
        provider.state.own = { status: "completed" };
      },
      (_phone, stateDir) =>
        Effect.gen(function* () {
          // Settled for good on the call's last activity, not left pending or provisional.
          yield* Effect.promise(() =>
            expect
              .poll(savedRecord(stateDir, "cut-off"))
              .toMatchObject({ endTimePending: false, endedAt: spoke }),
          );
          expect(asked).toHaveLength(3);
        }),
    );
  },
);

it.live("an end time the provider fills in a moment later is still taken", () => {
  const providerEnd = DateTime.startOf(minutesBefore(1), "second");
  return afterRestart(
    [
      savedCall({
        id: "cut-off",
        createdAt: DateTime.formatIso(minutesBefore(4)),
        answeredAt: DateTime.formatIso(minutesBefore(3)),
      }),
    ],
    (provider) => {
      // Over, by its first two answers, with no end time yet.
      provider.state.ownTimeless = 2;
      provider.state.own = {
        status: "completed",
        end_time: DateTime.toDateUtc(providerEnd).toUTCString(),
      };
    },
    (phone) =>
      Effect.gen(function* () {
        const until = yield* watch(phone, "cut-off");
        const settled = yield* until(
          (current) => current.endedAt === DateTime.formatIso(providerEnd),
        );
        expect(settled.status).toBe("failed");
      }),
  );
});

it.live("the assistant's goodbye hang-up is asked a second time when the provider refuses it", () =>
  withAnsweredCall(({ phone, call, provider }) =>
    Effect.gen(function* () {
      const hooks = yield* engineOf(provider);
      provider.state.hangupFailures = 1;
      hooks.onEndCall("Moved the cleaning to Tuesday at 3.", "success");
      yield* Effect.promise(() => expect.poll(() => provider.state.hangups).toBe(1));
      expect(provider.state.hangupsAsked).toBe(2);
      expect((yield* phone.get(call.id)).error).toBeNull();
    }),
  ),
);

it.live("a goodbye hang-up the provider refuses twice is said on the call, which stays live", () =>
  withAnsweredCall(({ call, provider, until }) =>
    Effect.gen(function* () {
      const hooks = yield* engineOf(provider);
      provider.state.failHangup = true;
      hooks.onEndCall("Moved the cleaning to Tuesday at 3.", "success");
      const stuck = yield* until((current) => current.error !== null);
      expect(provider.state.hangupsAsked).toBe(2);
      expect(provider.state.hangups).toBe(0);
      // The other side is still connected: the user is told, and can hang up from Matter.
      expect(stuck.status).toBe("in-progress");
      expect(stuck.error).toContain("its own hang-up didn't go through");
      expect(stuck.transcript.at(-1)).toMatchObject({ speaker: "system", text: stuck.error });
      expect(call.id).toBe(stuck.id);
    }),
  ),
);

it.live(
  "a result posted just before Matter stopped is followed up when the record changed since",
  () =>
    afterRestart(
      [
        {
          ...savedCall({
            id: "rang",
            threadId: THREAD,
            status: "completed",
            endedAt: RECENT,
            outcome: "taken-over",
            summary: "Moved the cleaning to Tuesday at 3. The call was connected to your phone.",
            transfer: { to: USER_PHONE, state: "answered" },
          }),
          // The post went out as a success; Matter stopped before marking it, and the leg turned up.
          resultPosted: false,
          resultIntent: "success:none",
        },
      ],
      () => {
        thread.posts.push({ id: "matter-phone:result:rang", text: "ended: success" });
      },
      (_phone, stateDir) =>
        Effect.gen(function* () {
          // The repeat is the message already there; what changed since is told after it.
          yield* Effect.promise(() =>
            expect
              .poll(postIds)
              .toEqual([
                "matter-phone:result:rang",
                "matter-phone:update:rang:taken-over:answered",
              ]),
          );
          expect(thread.posts[0]!.text).toBe("ended: success");
          yield* Effect.promise(() =>
            expect
              .poll(savedRecord(stateDir, "rang"))
              .toMatchObject({ resultPosted: "taken-over:answered" }),
          );
        }),
    ),
);

it.live("a days-old result an archived thread couldn't take is still owed at the next launch", () =>
  Effect.gen(function* () {
    thread.posts.length = 0;
    thread.failures = 0;
    thread.sends = 0;
    thread.gone = true;
    thread.lookups = 0;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const port = yield* Effect.promise(freePort);
    fakeSignalWire(port);
    const placed = DateTime.formatIso(DateTime.subtract(LOADED, { days: 3 }));
    yield* Effect.promise(() =>
      NodeFSP.writeFile(
        NodePath.join(stateDir, "matter-phone-calls.json"),
        JSON.stringify({
          calls: [
            {
              ...savedCall({
                id: "old",
                threadId: THREAD,
                status: "completed",
                createdAt: placed,
                answeredAt: placed,
                endedAt: placed,
                outcome: "success",
                summary: "Moved the cleaning to Tuesday at 3.",
              }),
              resultPosted: false,
            },
          ],
        }),
      ),
    );
    yield* Effect.gen(function* () {
      yield* Phone.PhoneCallService;
      yield* Effect.promise(() => expect.poll(() => thread.lookups).toBeGreaterThan(0));
      expect(thread.sends).toBe(0);
      expect(yield* Effect.promise(savedRecord(stateDir, "old"))).toMatchObject({
        resultPosted: false,
      });
    }).pipe(Effect.scoped, Effect.provide(service(port)));
    // Unarchived by the next launch.
    thread.gone = false;
    yield* Effect.gen(function* () {
      yield* Phone.PhoneCallService;
      yield* Effect.promise(() => expect.poll(postIds).toEqual(["matter-phone:result:old"]));
      yield* Effect.promise(() =>
        expect.poll(savedRecord(stateDir, "old")).toMatchObject({ resultPosted: "success:none" }),
      );
    }).pipe(Effect.scoped, Effect.provide(service(port)));
  }).pipe(Effect.provide(home()), Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))),
);

it.live("a leg the provider doesn't list yet doesn't file a call that goes on", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      // The first segment says `completed` before the provider's call list shows the leg.
      provider.state.legs = [null, null, "in-progress"];
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const held = yield* until((current) => current.transfer?.state === "answered");
      expect(held).toMatchObject({ status: "taken-over", endedAt: null, outcome: null });
      yield* provider.webhook("status", { CallSid: "CA-segment-2", CallStatus: "completed" });
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended).toMatchObject({ outcome: "taken-over", transfer: { state: "answered" } });
    }),
  ),
);

it.live("a first segment's end files the call once the provider keeps listing no leg", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "completed" });
      const heard = yield* DateTime.now;
      const ended = yield* until((current) => current.endedAt !== null);
      // Asked three times over before it was believed, and filed as of the status it held.
      expect(provider.state.legAsks).toBeGreaterThanOrEqual(3);
      expect(ended).toMatchObject({ status: "completed", outcome: "taken-over" });
      expect(ended.endedAt! <= DateTime.formatIso(heard)).toBe(true);
    }),
  ),
);

it.live(
  "Take over's number is saved before the provider is asked, and dropped when it refuses",
  () =>
    withAnsweredCall(({ phone, call, provider, stateDir }) =>
      Effect.gen(function* () {
        provider.state.refuseRedirect = true;
        // While the redirect is out: a restart now would still ask whether the phone rang.
        provider.state.duringRedirect = async () => {
          await expect
            .poll(savedRecord(stateDir, call.id))
            .toMatchObject({ lostRedirectTo: USER_PHONE });
        };
        expect((yield* Effect.flip(phone.takeOver(call.id))).reason).toBe("provider");
        yield* Effect.promise(() =>
          expect.poll(savedRecord(stateDir, call.id)).toMatchObject({ lostRedirectTo: null }),
        );
      }),
    ),
);

it.live("a restart while Take over's redirect was out finds the call on the user's phone", () => {
  const legEnd = DateTime.formatIso(DateTime.startOf(minutesBefore(1), "second"));
  return afterRestart(
    [
      {
        ...savedCall({
          id: "rang",
          createdAt: DateTime.formatIso(minutesBefore(5)),
          answeredAt: DateTime.formatIso(minutesBefore(4)),
        }),
        lostRedirectTo: USER_PHONE,
      },
    ],
    (provider) => {
      // The redirect ended the first segment; the user talks on, then hangs up.
      provider.state.own = {
        status: "completed",
        end_time: DateTime.formatIso(DateTime.startOf(minutesBefore(2), "second")),
      };
      provider.state.legs = ["in-progress", "completed"];
      provider.state.legEnd = legEnd;
    },
    (phone, stateDir) =>
      Effect.gen(function* () {
        const until = yield* watch(phone, "rang");
        const corrected = yield* until((current) => current.outcome === "taken-over");
        // On the user's phone, which is no failure.
        expect(corrected).toMatchObject({
          status: "completed",
          error: null,
          transfer: { to: USER_PHONE, state: "answered" },
        });
        // It lasted as long as that leg did, not as long as its first segment.
        yield* Effect.promise(() =>
          expect
            .poll(savedRecord(stateDir, "rang"))
            .toMatchObject({ endTimePending: false, endedAt: legEnd }),
        );
      }),
  );
});

it.live("a second Take over after an unanswered one doesn't ring the phone twice", () =>
  withAnsweredCall(({ phone, call, provider, stateDir }) =>
    Effect.gen(function* () {
      provider.state.stallRedirect = true;
      provider.state.legDown = true;
      expect((yield* Effect.flip(phone.takeOver(call.id))).reason).toBe("provider");
      // The provider can't say whether the first one rang: not asked to dial again.
      expect((yield* Effect.flip(phone.takeOver(call.id))).reason).toBe("busy");
      expect(yield* Effect.promise(savedRecord(stateDir, call.id))).toMatchObject({
        lostRedirectTo: USER_PHONE,
      });
      // It did ring: the leg it lists is the transfer, with no second redirect.
      provider.state.legDown = false;
      provider.state.leg = "ringing";
      const taken = yield* phone.takeOver(call.id);
      expect(taken).toMatchObject({
        status: "taken-over",
        transfer: { to: USER_PHONE, state: "ringing" },
      });
      expect(provider.state.twiml).toHaveLength(1);
    }),
  ),
);

it.live("the dial's action ends a call whose own last status never comes", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      yield* provider.webhook("transfer", {
        CallSid: SID,
        DialCallSid: "CA-leg",
        DialCallStatus: "completed",
      });
      const heard = yield* DateTime.now;
      const ended = yield* until((current) => current.endedAt !== null);
      expect(ended).toMatchObject({
        status: "completed",
        outcome: "taken-over",
        transfer: { state: "answered" },
      });
      // Over when the dial was, not when Matter stopped waiting for the status.
      expect(ended.endedAt! <= DateTime.formatIso(heard)).toBe(true);
    }),
  ),
);

it.live("a handed-over call a restart cut off ends when the leg on the user's phone does", () => {
  const segmentEnd = DateTime.startOf(minutesBefore(2), "second");
  const legEnd = DateTime.startOf(minutesBefore(1), "second");
  return afterRestart(
    [
      savedCall({
        id: "handed-over",
        status: "taken-over",
        createdAt: DateTime.formatIso(minutesBefore(5)),
        answeredAt: DateTime.formatIso(minutesBefore(4)),
        transfer: { to: USER_PHONE, state: "answered" },
      }),
    ],
    (provider) => {
      // The first segment is over; the leg is still up on the first ask.
      provider.state.own = { status: "completed", end_time: DateTime.formatIso(segmentEnd) };
      provider.state.legs = ["in-progress", "completed"];
      provider.state.legEnd = DateTime.formatIso(legEnd);
    },
    (_phone, stateDir) =>
      Effect.promise(() =>
        expect
          .poll(savedRecord(stateDir, "handed-over"))
          .toMatchObject({ endTimePending: false, endedAt: DateTime.formatIso(legEnd) }),
      ),
  );
});

/** A finished call an earlier launch never told its thread about. */
const owedCall = (id: string) => ({
  ...savedCall({
    id,
    threadId: THREAD,
    status: "completed",
    endedAt: RECENT,
    outcome: "success",
    summary: "Moved the cleaning to Tuesday at 3.",
  }),
  resultPosted: false,
});

it.live("a result isn't posted while the note that it is about to be can't be saved", () => {
  const rounds: number[] = [];
  return afterRestart(
    [owedCall("unsaved")],
    // The calls live in a folder nothing new can be written to until it is opened again.
    (_provider, stateDir) => {
      const target = NodePath.join(stateDir, "locked", "calls.json");
      NodeFS.mkdirSync(NodePath.dirname(target));
      NodeFS.writeFileSync(target, "");
      NodeFS.symlinkSync(target, NodePath.join(stateDir, "matter-phone-calls.json"));
      NodeFS.chmodSync(NodePath.dirname(target), 0o500);
    },
    (_phone, stateDir) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => expect.poll(() => rounds.length).toBeGreaterThan(1));
        expect(thread.sends).toBe(0);
        yield* Effect.promise(() => NodeFSP.chmod(NodePath.join(stateDir, "locked"), 0o700));
        yield* Effect.promise(() => expect.poll(postIds).toEqual(["matter-phone:result:unsaved"]));
        yield* Effect.promise(() =>
          expect
            .poll(savedRecord(stateDir, "unsaved"))
            .toMatchObject({ resultIntent: "success:none", resultPosted: "success:none" }),
        );
      }),
    {
      reconcileDelayMs: (asked) => {
        rounds.push(asked);
        return 50;
      },
    },
  );
});

it.live("a recording goes with its call once the call is off the record", () =>
  afterRestart(
    [
      savedCall({ id: "oldest", status: "completed", endedAt: RECENT, hasRecording: true }),
      ...Array.from({ length: 199 }, (_, index) =>
        savedCall({ id: `call-${index}`, status: "completed", endedAt: RECENT }),
      ),
      owedCall("newest"),
    ],
    (_provider, stateDir) => {
      const recordings = NodePath.join(stateDir, "matter-phone-recordings");
      NodeFS.mkdirSync(recordings);
      for (const id of ["oldest", "call-0", "gone"])
        NodeFS.writeFileSync(NodePath.join(recordings, `${id}.wav`), "RIFF");
    },
    (_phone, stateDir) =>
      Effect.promise(() =>
        expect
          .poll(() => NodeFSP.readdir(NodePath.join(stateDir, "matter-phone-recordings")))
          .toEqual(["call-0.wav"]),
      ),
  ),
);

it.live("a thread unarchived while Matter runs gets the result it was owed", () =>
  afterRestart(
    [owedCall("archived")],
    () => {
      thread.gone = true;
      thread.lookups = 0;
    },
    (_phone, stateDir) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => expect.poll(() => thread.lookups).toBeGreaterThan(1));
        expect(thread.sends).toBe(0);
        // Nothing was sent: no result is on record as possibly in the thread.
        yield* Effect.promise(() =>
          expect
            .poll(async () => (await savedRecord(stateDir, "archived")())?.resultIntent)
            .toBeUndefined(),
        );
        thread.gone = false;
        yield* Effect.promise(() => expect.poll(postIds).toEqual(["matter-phone:result:archived"]));
      }),
    { threadRetryMs: 50 },
  ),
);

it.live(
  "a handed-over call known only by its first segment doesn't end when that segment did",
  () => {
    const segmentEnd = DateTime.formatIso(DateTime.startOf(minutesBefore(3), "second"));
    const lastHeard = DateTime.formatIso(minutesBefore(1));
    return afterRestart(
      [
        savedCall({
          id: "first-only",
          status: "taken-over",
          createdAt: DateTime.formatIso(minutesBefore(5)),
          answeredAt: DateTime.formatIso(minutesBefore(4)),
          transfer: { to: USER_PHONE, state: "answered" },
          transcript: [{ at: lastHeard, speaker: "system", text: "Your phone picked up." }],
        }),
      ],
      (provider) => {
        // The provider lists no leg, and the first segment ended at the redirect.
        provider.state.own = { status: "completed", end_time: segmentEnd };
      },
      (_phone, stateDir) =>
        Effect.promise(() =>
          expect
            .poll(savedRecord(stateDir, "first-only"))
            .toMatchObject({ endTimePending: false, endedAt: lastHeard }),
        ),
    );
  },
);

it.live("calls that can't be read are kept, and no call is placed without a record", () =>
  Effect.gen(function* () {
    const port = yield* Effect.promise(freePort);
    fakeSignalWire(port);
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const file = NodePath.join(stateDir, "matter-phone-calls.json");
    yield* Effect.promise(async () => {
      await NodeFSP.mkdir(stateDir, { recursive: true });
      await NodeFSP.writeFile(file, '{"version":2,"calls":{}}');
    });
    yield* Effect.gen(function* () {
      yield* configure(port);
      const phone = yield* Phone.PhoneCallService;
      expect(yield* Effect.flip(phone.place(CALL))).toMatchObject({ reason: "storage" });
    }).pipe(Effect.provide(service(port)));
    expect(yield* Effect.promise(() => NodeFSP.readFile(file, "utf8"))).toBe(
      '{"version":2,"calls":{}}',
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(home()),
    Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals())),
  ),
);
