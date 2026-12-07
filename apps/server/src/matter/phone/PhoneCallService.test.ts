// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalFetchInEffect:off -- Drives the service as a provider would: over HTTP, against a fake SignalWire.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it, vi } from "@effect/vitest";
import { MATTER_PHONE_ADDON_ID, type PhoneCall } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as AddonConfigService from "../../bots/AddonConfigService.ts";
import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as VoiceTtsService from "../../voiceAssistant/VoiceTtsService.ts";
import * as Phone from "./PhoneCallService.ts";

const USER_PHONE = "+16085550100";
/** A moment ago, when the file loads: recent enough for a restart to ask about. */
const RECENT = DateTime.formatIso(DateTime.nowUnsafe());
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
    /** Runs while Take over's redirect is still unanswered. */
    duringRedirect: null as (() => Promise<unknown>) | null,
    /** Holds the provider's reply to placing the call until it settles. */
    createGate: null as Promise<unknown> | null,
  };
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("http://127.0.0.1")) return real(input, init);
    const form = new URLSearchParams(String(init?.body ?? ""));
    if (url.endsWith("/Calls.json")) {
      state.webhookToken = (form.get("Url") ?? "").split("/").at(-1) ?? "";
      await state.createGate;
      return Response.json({ sid: SID, status: "queued" }, { status: 201 });
    }
    if (url.includes("ParentCallSid="))
      return Response.json({
        calls: state.leg ? [{ sid: "CA-leg", parent_call_sid: SID, status: state.leg }] : [],
      });
    if (form.has("Twiml")) {
      state.twiml.push(form.get("Twiml")!);
      await state.duringRedirect?.();
    }
    if (form.get("Status") === "completed") {
      if (state.failHangup) return Response.json({ message: "Unavailable" }, { status: 503 });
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
const service = (port: number) =>
  // A short wait for a leg's late callback, so a transfer left unsettled doesn't hold a test up.
  Phone.layerOnPort(port, 200).pipe(
    Layer.provideMerge(AddonConfigService.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(VoiceTtsService.VoiceTtsService)({}),
        Layer.mock(ThreadManagementService.ThreadManagementService)({}),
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
  }) => Effect.Effect<A, E, never>,
) =>
  Effect.gen(function* () {
    const port = yield* Effect.promise(freePort);
    const provider = fakeSignalWire(port);
    const layer = service(port).pipe(Layer.provideMerge(home()));
    return yield* Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      yield* configure(port);
      const phone = yield* Phone.PhoneCallService;
      const placed = yield* phone.place(CALL);
      yield* provider.webhook("status", { CallSid: SID, CallStatus: "in-progress" });
      const call = yield* phone.get(placed.id);
      expect(call.status).toBe("in-progress");
      const until = yield* watch(phone, placed.id);
      const result = yield* run({ phone, call, provider, until });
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
      // The other side hangs up; the provider reports the call's end before the leg's, and its
      // call list still shows the leg ringing.
      provider.state.leg = "ringing";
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

it.live("a leg the provider still calls ringing leaves the transfer unsettled, not missed", () =>
  withAnsweredCall(({ phone, call, provider, until }) =>
    Effect.gen(function* () {
      yield* phone.takeOver(call.id);
      provider.state.leg = "ringing";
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
      yield* phone.takeOver(call.id);
      const foreign = yield* provider.webhook("transfer", {
        CallSid: "CA-other",
        DialCallStatus: "completed",
      });
      expect(foreign.status).toBe(404);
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
      expect((yield* phone.get(call.id)).transfer?.state).toBe("ringing");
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

it.live("a call hung up before the provider returned it is ended once it does", () =>
  Effect.gen(function* () {
    const port = yield* Effect.promise(freePort);
    const provider = fakeSignalWire(port);
    const created = Promise.withResolvers<void>();
    provider.state.createGate = created.promise;
    yield* Effect.gen(function* () {
      yield* configure(port);
      const phone = yield* Phone.PhoneCallService;
      const first = yield* phone.events.pipe(Stream.runHead, Effect.forkScoped);
      yield* Effect.yieldNow;
      const placing = yield* Effect.forkScoped(phone.place(CALL));
      const dialing = yield* Fiber.join(first);
      if (dialing._tag === "None") return expect.unreachable();
      const hungUp = yield* phone.hangup(dialing.value.call.id);
      expect(hungUp.status).toBe("canceled");
      created.resolve();
      yield* Fiber.join(placing);
      // The provider was asked to end the call it had just started.
      expect(provider.state.hangups).toBe(1);
      expect(yield* phone.get(dialing.value.call.id)).toMatchObject({
        status: "canceled",
        outcome: "canceled",
      });
    }).pipe(Effect.scoped, Effect.provide(service(port).pipe(Layer.provideMerge(home()))));
  }).pipe(Effect.ensuring(Effect.sync(() => vi.unstubAllGlobals()))),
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
