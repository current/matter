// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/any-unknown-in-error-context -- Temp state dirs; the handler record is called untyped.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { MATTER_DESIGN_WS_METHODS } from "@t3tools/contracts/matterDesign/matterDesignRpc";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import type { CanvasCommentAsk } from "./canvasCommentAsk.ts";
import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";
import { makeMatterDesignRpcHandlers } from "./wsCanvasRpc.ts";

const directories: string[] = [];
beforeEach(() => {
  setDesignCanvasEnabled(true);
});
afterEach(async () => {
  setDesignCanvasEnabled(false);
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => NodeFSP.rm(directory, { recursive: true, force: true })),
  );
});

const chat = ThreadId.make("design-chat");

const setup = (askChat: (ask: CanvasCommentAsk) => Effect.Effect<void, { message: string }>) =>
  Effect.promise(async () => {
    const stateDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-design-ask-"));
    directories.push(stateDir);
    const store = makeCanvasLibraryStore(stateDir);
    await store.create({ id: "work", title: "Checkout" });
    await store.putFrame({
      workId: "work",
      pageId: "page-main",
      frame: {
        id: "home",
        title: "Sign in",
        html: '<main><h1 data-name="Headline">Hello</h1></main>',
        css: "",
        width: 400,
        height: 600,
        expectedRevision: 0,
      },
    });
    const work = await store.get("work");
    const headline = work.pages[0]!.frames[0]!.layers.nodes.find(
      (node) => node.type === "element" && node.tag === "h1",
    )!.id;
    const handlers = makeMatterDesignRpcHandlers({
      stateDir,
      projectExists: () => Effect.succeed(true),
      projectRoot: () => Effect.succeed(null),
      askChat,
    });
    return { handlers, headline };
  });

const change = (
  handlers: Effect.Success<ReturnType<typeof setup>>["handlers"],
  operation: unknown,
) =>
  handlers[MATTER_DESIGN_WS_METHODS.changeComments]({
    workId: "work",
    pageId: "page-main",
    operation,
  } as never) as Effect.Effect<CanvasWork, unknown>;

describe("comments that ask the agent", () => {
  it.effect("send the thread to the chosen chat, mark it and link the work", () =>
    Effect.gen(function* () {
      const sent: CanvasCommentAsk[] = [];
      const { handlers, headline } = yield* setup((ask) =>
        Effect.sync(() => {
          sent.push(ask);
        }),
      );
      const work = yield* change(handlers, {
        type: "create",
        threadId: "c1",
        messageId: "m1",
        frameId: "home",
        layerId: headline,
        x: 4,
        y: 4,
        text: "Make the headline warmer",
        askChat: chat,
      });
      const thread = work.pages[0]!.comments[0]!;
      expect(thread.askedThreadId).toBe(chat);
      expect(work.chats.map((item) => item.threadId)).toEqual([chat]);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.chat).toBe(chat);
      expect(sent[0]!.text).toContain('Design comment on "Headline" in "Sign in"');
      expect(sent[0]!.text).toContain("> Make the headline warmer");
      expect(sent[0]!.text).toContain(
        `workId=work, pageId=page-main, frameId=home, layerId=${headline}, commentThreadId=c1`,
      );
      expect(sent[0]!.text).toContain("design_reply_comment");

      // A plain reply sends nothing; a reply that asks again sends the whole thread.
      yield* change(handlers, { type: "reply", threadId: "c1", messageId: "m2", text: "Quiet" });
      expect(sent).toHaveLength(1);
      yield* change(handlers, {
        type: "reply",
        threadId: "c1",
        messageId: "m3",
        text: "Still too cold",
        askChat: chat,
      });
      expect(sent).toHaveLength(2);
      expect(sent[1]!.text).toMatch(/Make the headline warmer[\s\S]*Quiet[\s\S]*Still too cold/);
      expect(sent[1]!.key).not.toBe(sent[0]!.key);

      // Asking about the thread as it stands writes no message.
      const asked = yield* change(handlers, { type: "ask_agent", threadId: "c1", askChat: chat });
      expect(asked.pages[0]!.comments[0]!.messages).toHaveLength(3);
      expect(sent).toHaveLength(3);
    }),
  );

  it.effect("keep the comment and say so when the chat cannot be reached", () =>
    Effect.gen(function* () {
      const { handlers } = yield* setup(() => Effect.fail({ message: "The chat is gone." }));
      const exit = yield* Effect.exit(
        change(handlers, {
          type: "create",
          threadId: "c1",
          messageId: "m1",
          frameId: "home",
          layerId: null,
          x: 1,
          y: 1,
          text: "Tighter spacing",
          askChat: chat,
        }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      if (Exit.isFailure(exit))
        expect(Cause.squash(exit.cause)).toMatchObject({
          message: "The comment is saved, but it could not reach the chat: The chat is gone.",
        });
      const work = (yield* handlers[MATTER_DESIGN_WS_METHODS.get]({
        workId: "work",
      })) as CanvasWork;
      expect(work.pages[0]!.comments.map((thread) => thread.id)).toEqual(["c1"]);
    }),
  );
});
