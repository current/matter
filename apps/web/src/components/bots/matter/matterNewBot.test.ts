import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { readComposerDraftPrompt, useComposerDraftStore } from "../../../composerDraftStore";
import { botFirstDraftRef, newBotScope, prepareBotFirstDraft } from "./matterNewBot";

it("grants delegation only to an opted-in lead with a project on the selected host", () => {
  const id = ProjectId.make("project");
  const projects = [{ id }];
  const off = { delegate: false, createBots: false, browser: false, messageBots: false };

  expect(newBotScope("assistant", null, projects, false)).toEqual({ projectId: null, grants: off });
  expect(newBotScope("assistant", id, projects, true)?.grants).toEqual(off);
  expect(newBotScope("lead", null, projects, true)).toBeNull();
  expect(newBotScope("lead", id, [], true)).toBeNull();
  expect(newBotScope("lead", id, projects, false)?.grants).toEqual(off);
  expect(newBotScope("lead", id, projects, true)).toEqual({
    projectId: id,
    grants: { ...off, delegate: true },
  });
});

it("keeps first drafts scoped to the bot and host and never overwrites a user's message", () => {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const threadId = ThreadId.make("new-chat");
  const bot = { id: "scout", mainThreadId: threadId };
  const waiting = { ...bot, mainThreadId: null };
  useComposerDraftStore.getState().setPrompt({ environmentId: local, threadId }, "My own text");
  prepareBotFirstDraft(local, bot, "Don't replace it");
  prepareBotFirstDraft(remote, bot, "Review my project");
  prepareBotFirstDraft(remote, waiting, "Still a draft");
  expect(readComposerDraftPrompt({ environmentId: remote, threadId })).toBe("Review my project");
  expect(readComposerDraftPrompt({ environmentId: local, threadId })).toBe("My own text");
  expect(readComposerDraftPrompt(botFirstDraftRef(local, waiting))).toBe("");
  expect(readComposerDraftPrompt(botFirstDraftRef(remote, { ...waiting, id: "other" }))).toBe("");
  expect(readComposerDraftPrompt(botFirstDraftRef(remote, waiting))).toBe("Still a draft");
});
