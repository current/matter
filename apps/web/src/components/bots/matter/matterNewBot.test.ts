import { botRoles, newBotProjects, newBotScope } from "@t3tools/client-runtime/matter/bot-presets";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { readComposerDraftPrompt, useComposerDraftStore } from "../../../composerDraftStore";
import { botFirstDraftRef, prepareBotFirstDraft } from "./matterNewBot";

it("grants delegation only to an opted-in lead with a project on the selected host", () => {
  const id = ProjectId.make("project");
  const environmentId = EnvironmentId.make("local");
  const project = {
    id,
    environmentId,
    title: "Project",
    workspaceRoot: "/project",
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
  const projects = newBotProjects([project], environmentId, "/scratch");
  const ineligible = newBotProjects(
    [
      { ...project, environmentId: EnvironmentId.make("remote") },
      { ...project, archivedAt: project.updatedAt },
      { ...project, isScratch: true },
      { ...project, workspaceRoot: "/scratch" },
    ],
    environmentId,
    "/scratch",
  );
  const off = { delegate: false, createBots: false, browser: false, messageBots: false };

  for (const { value } of botRoles) {
    if (value === "lead") continue;
    expect(newBotScope(value, null, projects, false)).toEqual({ projectId: null, grants: off });
    expect(newBotScope(value, id, projects, true)?.grants).toEqual(off);
  }
  expect(newBotScope("lead", null, projects, true)).toBeNull();
  expect(newBotScope("lead", id, ineligible, true)).toBeNull();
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
