import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ProviderAdapterEvent } from "@t3tools/provider-core/server/ProviderAdapter";
import { describe, expect, it } from "@effect/vitest";
import { botReply } from "./botReply.ts";
import {
  streamingBotReply,
  emptyBotReply,
  couldBecomeNoResponse,
  isNoResponseReply,
  isPlaceholderReply,
  NO_RESPONSE,
  stripNoResponseReply,
  isExactNoResponse,
  runAllowsSilentEmpty,
  runPromotesMidTurnNarration,
} from "./silentReply.ts";
it("permits silence only on background triggers", () => {
  for (const trigger of ["routine", "webhook"]) {
    expect(runAllowsSilentEmpty(trigger)).toBe(true);
    expect(runPromotesMidTurnNarration(trigger)).toBe(false);
  }
  expect(runAllowsSilentEmpty("user")).toBe(false);
  expect(runAllowsSilentEmpty("reaction")).toBe(true);
});
describe("stripNoResponseReply", () => {
  it("leaves an already-empty reply empty", () => {
    expect(stripNoResponseReply("", [])).toEqual({ assembled: "", blocks: [] });
  });

  it("treats an exact sentinel final as empty", () => {
    const stripped = stripNoResponseReply(NO_RESPONSE, [{ kind: "text", text: NO_RESPONSE }]);
    expect(stripped).toEqual({ assembled: "", blocks: [] });
  });

  it("treats a trimmed sentinel as empty", () => {
    const padded = `  ${NO_RESPONSE}  `;
    const stripped = stripNoResponseReply(padded, [{ kind: "text", text: padded }]);
    expect(stripped).toEqual({ assembled: "", blocks: [] });
  });

  it("treats the sentinel repeated across joined text segments as empty", () => {
    // Segments are joined without a separator, so a model that re-emits the
    // sentinel after each tool batch produces NO_RESPONSENO_RESPONSE.
    const blocks = [
      { kind: "text" as const, text: NO_RESPONSE },
      { kind: "text" as const, text: NO_RESPONSE },
      { kind: "text" as const, text: NO_RESPONSE },
    ];
    const stripped = stripNoResponseReply(NO_RESPONSE.repeat(3), blocks);
    expect(stripped).toEqual({ assembled: "", blocks: [] });
  });

  it("treats the sentinel repeated with whitespace between as empty", () => {
    const spaced = `${NO_RESPONSE}\n${NO_RESPONSE} ${NO_RESPONSE}`;
    expect(stripNoResponseReply(spaced, [{ kind: "text", text: spaced }])).toEqual({
      assembled: "",
      blocks: [],
    });
  });

  it("keeps prose that merely repeats the sentinel between words", () => {
    const text = `first ${NO_RESPONSE} and ${NO_RESPONSE} last`;
    const blocks = [{ kind: "text" as const, text }];
    expect(stripNoResponseReply(text, blocks)).toEqual({ assembled: text, blocks });
  });

  it("keeps a reply with prose but drops a stray sentinel at its start", () => {
    const text = `${NO_RESPONSE} all clear`;
    const blocks = [{ kind: "text" as const, text }];
    const stripped = stripNoResponseReply(text, blocks);
    expect(stripped).toEqual({
      assembled: "all clear",
      blocks: [{ kind: "text", text: "all clear" }],
    });
  });

  it("drops a stray sentinel glued to the end of a report, keeping the report", () => {
    // Observed on a routine: the model wrote its report and then also emitted the silence
    // signal; segments are joined without a separator.
    const report =
      "**À surveiller** : UPS 2U, mémoire 96 %. Proposition : examiner sans modification.";
    const text = `${report}${NO_RESPONSE}`;
    const stripped = stripNoResponseReply(text, [
      { kind: "text", text: report },
      { kind: "text", text: NO_RESPONSE },
    ]);
    expect(stripped).toEqual({ assembled: report, blocks: [{ kind: "text", text: report }] });
  });

  it.each([
    ["report.NO_RESPONSENO_RESPONSE", "report."],
    ["NO_RESPONSENO_RESPONSE report", "report"],
    ["report.NO_RESPONSE NO_RESPONSE", "report."],
    ["NO_RESPONSE report", "report"],
    ["NO_RESPONSE.report", ".report"],
    ["NO_RESPONSE first NO_RESPONSE last NO_RESPONSE", "first NO_RESPONSE last"],
  ])("strips whole edge runs from %s while keeping prose unread", (text, prose) => {
    const stripped = stripNoResponseReply(text, [{ kind: "text", text }]);
    expect(stripped).toEqual({ assembled: prose, blocks: [{ kind: "text", text: prose }] });
  });

  it.each([
    ["first ", NO_RESPONSE, " last"],
    ["first NO_RESPONSE last"],
    ["NO_RESPONSE_POLICY"],
    ["reportNO_RESPONSENO_RESPONSE"],
    ["NO_RESPONSENO_RESPONSE_POLICY"],
    ["NO_RES", "PONSE_POLICY"],
  ])("preserves interior sentinels and identifiers in joined blocks %j", (...parts) => {
    const text = parts.join("");
    const blocks = parts.map((part) => ({ kind: "text" as const, text: part }));
    expect(stripNoResponseReply(text, blocks)).toEqual({ assembled: text, blocks });
  });

  it("applies only joined edge removals across text blocks and preserves sibling activity", () => {
    const steps = { kind: "steps" as const, steps: [{ label: "List items", count: 1 }] };
    const parts = [
      "NO_RES",
      "PONSENO_RESPONSE first ",
      NO_RESPONSE,
      " last.NO_RES",
      "PONSE NO_RESPONSE",
    ];
    const blocks = parts.map((text) => ({ kind: "text" as const, text }));
    const stripped = stripNoResponseReply(parts.join(""), [blocks[0]!, steps, ...blocks.slice(1)]);
    expect(stripped).toEqual({
      assembled: "first NO_RESPONSE last.",
      blocks: [
        steps,
        { kind: "text", text: "first " },
        { kind: "text", text: NO_RESPONSE },
        { kind: "text", text: " last." },
      ],
    });
  });

  it("uses joined text blocks when assembled text is empty", () => {
    const blocks = [
      { kind: "text" as const, text: "first " },
      { kind: "text" as const, text: NO_RESPONSE },
      { kind: "text" as const, text: " last.NO_RESPONSENO_RESPONSE" },
    ];
    const stripped = stripNoResponseReply("", blocks);
    expect(stripped).toEqual({
      assembled: "",
      blocks: [blocks[0], blocks[1], { kind: "text", text: " last." }],
    });
  });

  it("leaves long trailing whitespace alone when there is no edge sentinel", () => {
    const text = `report.${" ".repeat(100_000)}`;
    const blocks = [{ kind: "text" as const, text }];
    expect(stripNoResponseReply(text, blocks)).toEqual({ assembled: text, blocks });
  });

  it("drops a standalone leading sentinel but keeps the identifier that follows it", () => {
    const text = `${NO_RESPONSE} NO_RESPONSE_POLICY is enabled.`;
    const blocks = [{ kind: "text" as const, text }];
    expect(stripNoResponseReply(text, blocks)).toEqual({
      assembled: "NO_RESPONSE_POLICY is enabled.",
      blocks: [{ kind: "text", text: "NO_RESPONSE_POLICY is enabled." }],
    });
  });

  it("drops a standalone trailing sentinel but keeps the identifier before it", () => {
    const text = `see POLICY_NO_RESPONSE ${NO_RESPONSE}`;
    const blocks = [{ kind: "text" as const, text }];
    expect(stripNoResponseReply(text, blocks)).toEqual({
      assembled: "see POLICY_NO_RESPONSE",
      blocks: [{ kind: "text", text: "see POLICY_NO_RESPONSE" }],
    });
  });

  it("keeps a glued run that ends inside an identifier", () => {
    const text = `${NO_RESPONSE}NO_RESPONSE_POLICY is enabled.`;
    const blocks = [{ kind: "text" as const, text }];
    expect(stripNoResponseReply(text, blocks)).toEqual({ assembled: text, blocks });
  });

  it("leaves a word that merely contains the sentinel alone", () => {
    const text = `see NO_RESPONSE_POLICY`;
    const blocks = [{ kind: "text" as const, text }];
    expect(stripNoResponseReply(text, blocks)).toEqual({ assembled: text, blocks });
  });

  it("fails closed on case, punctuation, and wrapped variants", () => {
    expect(isExactNoResponse("no_response")).toBe(false);
    expect(isExactNoResponse("NO_RESPONSE.")).toBe(false);
    expect(isExactNoResponse(`\`${NO_RESPONSE}\``)).toBe(false);
    expect(stripNoResponseReply("no_response", [{ kind: "text", text: "no_response" }])).toEqual({
      assembled: "no_response",
      blocks: [{ kind: "text", text: "no_response" }],
    });
  });

  it("does not strip when assembled is the sentinel but a text block has extra prose", () => {
    const blocks = [{ kind: "text" as const, text: `${NO_RESPONSE} all clear` }];
    expect(stripNoResponseReply(NO_RESPONSE, blocks)).toEqual({
      assembled: NO_RESPONSE,
      blocks,
    });
  });

  it("strips a sentinel text block beside tool activity so the hollow final can drop", () => {
    const steps = { kind: "steps" as const, steps: [{ label: "List items", count: 1 }] };
    const stripped = stripNoResponseReply(NO_RESPONSE, [
      steps,
      { kind: "text", text: NO_RESPONSE },
    ]);
    expect(stripped).toEqual({ assembled: "", blocks: [steps] });
  });
});
describe("isNoResponseReply", () => {
  it("is true only for the sentinel alone, not for an empty or prose reply", () => {
    expect(isNoResponseReply(NO_RESPONSE, [])).toBe(true);
    expect(isNoResponseReply("", [{ kind: "text", text: NO_RESPONSE }])).toBe(true);
    expect(isNoResponseReply("", [])).toBe(false);
    expect(isNoResponseReply("Sure, here you go.", [])).toBe(false);
    expect(isNoResponseReply(NO_RESPONSE, [{ kind: "text", text: "Sure, here you go." }])).toBe(
      false,
    );
  });
});

describe("couldBecomeNoResponse", () => {
  it("holds text that is, or may still grow into, the sentinel", () => {
    for (const text of ["", "N", "NO_", "NO_RESPON", NO_RESPONSE, "NO_RESPONSE NO_RES"]) {
      expect(couldBecomeNoResponse(text)).toBe(true);
    }
  });

  it("lets real text through", () => {
    for (const text of ["Sure", "No, I can't", "NO_RESPONSE_POLICY", "NO_RESPONSE Sure"]) {
      expect(couldBecomeNoResponse(text)).toBe(false);
    }
  });
});

describe("isPlaceholderReply", () => {
  it("is true for whitespace, invisible characters and a lone dot or ellipsis", () => {
    for (const text of [".", "...", "…", "\u200c", "\u200b\u200c", " \n", "\ufeff", "\u200c."]) {
      expect(isPlaceholderReply(text, [])).toBe(true);
    }
    expect(isPlaceholderReply("", [{ kind: "text", text: "\u200c" }])).toBe(true);
  });

  it("is false for empty text and for any real mark, letter, digit or emoji", () => {
    expect(isPlaceholderReply("", [])).toBe(false);
    for (const text of ["Paris", "ok", "7", "👍", "été", "好", "✓", "—", "-", "?", ". ok"]) {
      expect(isPlaceholderReply(text, [])).toBe(false);
    }
  });
});

it("strips ordinary replies on both provider paths and preserves visible work", () => {
  const id = RunId.make("run");
  const event = (text: string, attachments: readonly string[] = []) =>
    ({
      type: "message.updated",
      driver: ProviderDriverKind.make("codex"),
      message: { role: "assistant", text, runId: id, streaming: false, attachments },
    }) as unknown as ProviderAdapterEvent;
  const reply = streamingBotReply({ id });
  expect(reply.accept(event("NO_RESPONSE answer NO_RESPONSE"))).toMatchObject({
    message: { text: "answer" },
  });
  expect(
    reply.accept({
      type: "turn_item.updated",
      turnItem: { type: "assistant_message", runId: id, text: "ok NO_RESPONSE", streaming: false },
    } as ProviderAdapterEvent),
  ).toMatchObject({ turnItem: { text: "ok" } });
  const streamed = streamingBotReply({ id });
  const snapshot = event(NO_RESPONSE);
  if (snapshot.type !== "message.updated") throw new Error("Expected message");
  expect(
    streamed.accept({ ...snapshot, message: { ...snapshot.message, streaming: true } }),
  ).toBeUndefined();
  expect(streamed.finish()).toEqual([event("Nothing new to add.")]);
  const file = streamingBotReply({ id });
  expect(file.accept(event(NO_RESPONSE, ["attachment"]))).toMatchObject({
    message: { text: "", attachments: ["attachment"] },
  });
  expect(file.finish()).toEqual([]);
  for (const tool of [false, true]) {
    const turn = streamingBotReply({ id });
    expect(turn.accept(event(NO_RESPONSE))).toBeUndefined();
    if (tool)
      turn.accept({
        type: "turn_item.updated",
        turnItem: { type: "dynamic_tool", status: "completed", runId: id },
      } as ProviderAdapterEvent);
    expect(turn.finish()).toEqual(tool ? [] : [event("Nothing new to add.")]);
  }
});
it("keeps a connector approval visible when the bot ends with NO_RESPONSE", () => {
  const id = RunId.make("run");
  const card = {
    type: "turn_item.updated",
    turnItem: {
      id: "approval",
      type: "dynamic_tool",
      status: "completed",
      runId: id,
      toolName: "mcp__t3-code__matter_bot_connector_search-Notes__abc123",
      output: { matterCard: { kind: "confirm", cardId: "mbc_123456789abc", revision: 1 } },
    },
  } as ProviderAdapterEvent;
  const silent = {
    type: "turn_item.updated",
    turnItem: { type: "assistant_message", runId: id, text: NO_RESPONSE, streaming: false },
  } as ProviderAdapterEvent;
  for (const trigger of ["reaction", "routine", "webhook"] as const) {
    const quiet = botReply({ id, trigger })!;
    expect(quiet.hold(silent)).toBe(true);
    expect(quiet.finish()).toEqual([]);
    expect(quiet.report()).toEqual({ marksUnread: false });
  }
  const routine = botReply({ id, trigger: "routine" })!;
  expect(routine.hold(card)).toBe(false);
  expect(routine.hold(silent)).toBe(true);
  expect(routine.finish()).toEqual([]);
  expect(routine.report()).toEqual({ marksUnread: true, reportedCardIds: ["approval"] });
  const chat = streamingBotReply({ id });
  expect(chat.accept(card)).toBe(card);
  expect(chat.accept(silent)).toBeUndefined();
  expect(chat.finish()).toEqual([]);
});
it("requires an answer to directed asks and allows only confirmed peer updates to pass in messages mode", () => {
  const id = RunId.make("run");
  const peer = {
    sender: ThreadId.make("sender"),
    intent: "status",
    confirmedRequestReply: true,
    messagesMode: true,
  } as const;
  expect(emptyBotReply({ id, groupReplyOptional: true }, true, false)).toBe("");
  expect(emptyBotReply({ id, groupReplyOptional: false }, true, false)).not.toBe("");
  expect(emptyBotReply({ id, botPeer: peer }, true, false)).toBe("");
  for (const botPeer of [
    { ...peer, intent: "request" as const },
    { ...peer, intent: "question" as const },
    { ...peer, messagesMode: false },
    { ...peer, confirmedRequestReply: false },
  ])
    expect(emptyBotReply({ id, botPeer }, true, false)).toBe("Nothing new to add.");
});
