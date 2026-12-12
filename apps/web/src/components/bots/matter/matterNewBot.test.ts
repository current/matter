import {
  botRoles,
  botStarters,
  newBotProjects,
  newBotScope,
} from "@t3tools/client-runtime/matter/bot-presets";
import { EnvironmentId, matterBotMainThreadId, ProjectId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { readComposerDraftPrompt, useComposerDraftStore } from "../../../composerDraftStore";
import { useSidebarPendingFileDropStore } from "../../../sidebarPendingFileDropStore";
import {
  botFirstDraftRef,
  continueBotFirstDraft,
  prepareBotFirstDraft,
  setBotFirstFiles,
} from "./matterNewBot";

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

  const options = { delegate: false, scratchWorkspaceRoot: "/scratch" };
  const optedIn = { ...options, delegate: true };
  const requiresProject = { ...options, scratchWorkspaceRoot: undefined };
  for (const { value } of botRoles) {
    expect(newBotScope(value, null, projects, requiresProject)).toBeNull();
    expect(newBotScope(value, id, projects, requiresProject)?.grants).toEqual(off);
    if (value === "lead") continue;
    expect(newBotScope(value, null, projects, options)).toEqual({ projectId: null, grants: off });
    expect(newBotScope(value, id, projects, optedIn)?.grants).toEqual(off);
    expect(newBotScope(value, id, projects, { ...optedIn, browser: true })).toEqual({
      projectId: id,
      grants: { ...off, browser: true },
    });
  }
  expect(newBotScope("lead", null, projects, optedIn)).toBeNull();
  expect(newBotScope("lead", id, ineligible, optedIn)).toBeNull();
  expect(newBotScope("lead", id, projects, options)?.grants).toEqual(off);
  expect(newBotScope("lead", id, projects, optedIn)).toEqual({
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
  const starter = botStarters.writer[0].prompt;
  prepareBotFirstDraft(local, bot, starter);
  prepareBotFirstDraft(remote, bot, starter);
  prepareBotFirstDraft(remote, waiting, "Still a draft");
  expect(readComposerDraftPrompt({ environmentId: remote, threadId })).toBe(starter);
  expect(readComposerDraftPrompt({ environmentId: local, threadId })).toBe("My own text");
  expect(readComposerDraftPrompt(botFirstDraftRef(local, waiting))).toBe("");
  expect(readComposerDraftPrompt(botFirstDraftRef(remote, { ...waiting, id: "other" }))).toBe("");
  expect(readComposerDraftPrompt(botFirstDraftRef(remote, waiting))).toBe("Still a draft");
});

it("hands a new bot's selections only to its own composer, retaining them across a refused handoff", () => {
  const environmentId = EnvironmentId.make("host");
  const otherHost = EnvironmentId.make("another-host");
  const bot = { id: "new", mainThreadId: matterBotMainThreadId("new") };
  const target = { environmentId, threadId: bot.mainThreadId };
  const otherChat = { environmentId, threadId: matterBotMainThreadId("other") };
  const photo = { id: "photo", file: new File(["image"], "scan.jpg", { type: "image/jpeg" }) };
  const notes = { id: "notes", file: new File(["text"], "notes.txt", { type: "text/plain" }) };
  const drops = useSidebarPendingFileDropStore.getState();

  prepareBotFirstDraft(otherHost, bot, "", [photo, notes]);
  expect(drops.consumePendingFileDrop(target)).toBeNull();
  const remote = { ...target, environmentId: otherHost };
  expect(drops.consumePendingFileDrop(remote)).toBeNull();
  expect(continueBotFirstDraft(otherHost, bot.id, remote)).toBe(true);
  expect(drops.consumePendingFileDrop(remote)).toEqual([photo.file, notes.file]);

  const waiting = { ...bot, mainThreadId: null };
  prepareBotFirstDraft(environmentId, waiting, "Review this", [photo, notes]);
  setBotFirstFiles(environmentId, bot.id, [notes]);
  expect(continueBotFirstDraft(environmentId, bot.id, otherChat)).toBe(false);
  expect(
    continueBotFirstDraft(environmentId, bot.id, { ...target, environmentId: otherHost }),
  ).toBe(false);
  expect(drops.consumePendingFileDrop(otherChat)).toBeNull();
  expect(drops.consumePendingFileDrop(target)).toBeNull();
  expect(readComposerDraftPrompt(botFirstDraftRef(environmentId, waiting))).toBe("Review this");

  expect(continueBotFirstDraft(environmentId, bot.id, target)).toBe(true);
  expect(continueBotFirstDraft(environmentId, bot.id, target)).toBe(false);
  expect(drops.consumePendingFileDrop(target)).toEqual([notes.file]);
  expect(readComposerDraftPrompt(target)).toBe("Review this");
  expect(readComposerDraftPrompt(botFirstDraftRef(environmentId, waiting))).toBe("");
});
