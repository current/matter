import {
  botRoles,
  botStarters,
  newBotProjects,
  newBotScope,
} from "@t3tools/client-runtime/matter/bot-presets";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";

import { readComposerDraftPrompt, useComposerDraftStore } from "../../../composerDraftStore";
import { useSidebarPendingFileDropStore } from "../../../sidebarPendingFileDropStore";
import { deriveProviderInstanceEntries } from "../../../providerInstances";
import {
  botModelSelectionAction,
  matchesDefaultCreation,
  newBotProvidersForCwd,
  matchesNewBotPreference,
  matchesNewBotReview,
  switchBotModelSelection,
} from "@t3tools/client-runtime/matter/new-bot-models";
import { getTraitsSectionVisibility } from "../../chat/TraitsPicker";
import { newBotFallbackModel, newBotModelAvailability, newBotModelPick } from "./matterNewBotModel";
import { readBotDefinition } from "./matterBotDefinitionImport.logic";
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

it("imports only the name and literal Markdown body from Claude Code and Gemini CLI", async () => {
  const instructions =
    "Check the diff.\n\n---\nKeep $(example) and [links](https://example.invalid) literal.";
  for (const header of [
    [
      'name: "Release Scout" # a Claude Code agent',
      "description: |",
      "  Review releases",
      "tools: Read, Write",
      "permissionMode: bypassPermissions",
      "mcpServers:",
      "  - name: ignored",
      "    command: example",
      "    env:",
      "      KEY: ignored",
    ],
    [
      "type: local",
      "name: 'Release Scout'",
      "model: example",
      "tools:",
      "- shell",
      "grants: {browser: true}",
      "projectId: ignored",
      "handle: ignored",
    ],
  ]) {
    const file = new File(
      [["\uFEFF---", ...header, "---", instructions, ""].join("\n").replaceAll("\n", "\r\n")],
      "ignored.md",
    );
    expect(await readBotDefinition(file)).toStrictEqual({
      name: "Release Scout",
      handle: "release-scout",
      instructions,
    });
  }
  const body = "x".repeat(8000);
  expect(await readBotDefinition(new File([body], "My Notes.MD"))).toStrictEqual({
    name: "My Notes",
    handle: "my-notes",
    instructions: body,
  });
});

it("refuses incomplete, ambiguous or oversized roles instead of importing partial content", async () => {
  for (const file of [
    new File(["Role"], "role.txt"),
    new File([new Uint8Array([0xff, 0xfe])], "role.md"),
    new File(["---\nname: Scout\nmodel: private"], "incomplete.md"),
    new File(["---\nname: Scout\n---\n"], "empty.md"),
    new File(["---\nname: Scout\nname: Other\n---\nGo"], "duplicate.md"),
    new File(["name: Scout\ntools: Write\n---\nGo"], "missing-header.md"),
    new File(["---\nname: *alias\n---\nGo"], "alias.md"),
    new File(["---\ntype: remote\nname: Scout\n---\nGo"], "remote.md"),
    new File(["---\nname: " + "a".repeat(129) + "\n---\nGo"], "name.md"),
    new File(["a".repeat(8001)], "instructions.md"),
    new File(["---\nname: Scout\ndescription: " + "a".repeat(65536) + "\n---\nGo"], "big.md"),
  ]) {
    expect(await readBotDefinition(file), file.name).toHaveProperty("error");
  }
});

it("only follows a reviewed default, preserving an explicit pick even when just its effort differs", () => {
  const fallback = { instanceId: ProviderInstanceId.make("spare"), model: "model" };
  const selection = {
    instanceId: ProviderInstanceId.make("work"),
    model: "model",
    options: [
      { id: "effort", value: "high" },
      { id: "fastMode", value: false },
    ],
  };
  const manual = { ...selection, options: [{ id: "effort", value: "low" }] };
  const scope = { environmentId: EnvironmentId.make("remote"), projectId: null };
  const review = { ...scope, revision: 4, selection, available: true };

  expect(newBotModelPick(null, null, fallback).selection).toBeNull();
  expect(newBotModelPick(null, { ...review, selection: null }, fallback)).toEqual({
    selection: fallback,
    revision: null,
  });
  expect(newBotModelPick(null, { ...review, available: false }, fallback)).toEqual({
    selection,
    revision: 4,
  });
  expect(newBotModelPick(manual, review, fallback)).toEqual({ selection: manual, revision: null });
  expect(newBotModelPick(null, review, fallback)).toEqual({ selection, revision: 4 });

  const request = { ...scope, selection, expectedRevision: 3 };
  expect(matchesNewBotReview({ ...scope, projectId: ProjectId.make("other") }, review)).toBe(false);
  expect(matchesNewBotPreference(request, review)).toBe(true);
  expect(matchesNewBotPreference(request, { ...review, revision: 3 })).toBe(false);
  expect(matchesNewBotPreference(request, { ...review, selection: manual })).toBe(false);
  expect(matchesNewBotPreference({ ...request, selection: null }, review)).toBe(false);
  expect(
    matchesNewBotPreference({ ...request, selection: null }, { ...review, selection: null }),
  ).toBe(true);
});

it("won’t hand the starter to a default creation receipt for a different host, draft or model", () => {
  const environmentId = EnvironmentId.make("remote");
  const id = "6bb4f508-a7af-456b-87fa-cdc345ab57d2";
  const bot: MatterBot = {
    id,
    name: "Scout",
    handle: "scout",
    rolePrompt: "Scout for updates",
    projectId: null,
    providerInstanceId: ProviderInstanceId.make("work"),
    model: "model",
    options: [{ id: "effort", value: "high" }],
    grants: { delegate: false, createBots: false, messageBots: false, browser: false },
    mainThreadId: matterBotMainThreadId(id),
    enabled: true,
    createdAt: "2026-01-01",
    createdBy: "user",
    archivedAt: null,
    usageCap: null,
    avatar: { kind: "mascot", shape: 1, color: "blue" },
  };
  const request = { environmentId, expectedRevision: 9, bot };
  const response = { environmentId, revision: 9, bot };
  expect(matchesDefaultCreation(request, response)).toBe(true);
  expect(matchesDefaultCreation(request, { ...response, revision: 10 })).toBe(false);
  expect(
    matchesDefaultCreation(request, { ...response, environmentId: EnvironmentId.make("local") }),
  ).toBe(false);
  for (const change of [
    { projectId: ProjectId.make("other") },
    { options: [] },
    { grants: { ...bot.grants, delegate: true } },
    { enabled: false },
    { name: "Other" },
    { mainThreadId: ThreadId.make("elsewhere") },
    { providerInstanceId: ProviderInstanceId.make("spare") },
  ]) {
    expect(matchesDefaultCreation(request, { ...response, bot: { ...bot, ...change } })).toBe(
      false,
    );
  }
});

it("filters a new bot’s exact account, project catalog, backend and available effort", () => {
  const instanceId = ProviderInstanceId.make("work");
  const pick = { instanceId, model: "first", options: [{ id: "effort", value: "high" }] };
  const provider: ServerProvider = {
    instanceId,
    driver: ProviderDriverKind.make("fx"),
    enabled: true,
    installed: true,
    status: "warning",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    version: null,
    skills: [],
    slashCommands: [],
    subProviders: [{ name: "available" }, { name: "unavailable", unavailableReason: "Signed out" }],
    models: [
      {
        slug: "first",
        name: "First",
        subProvider: "available",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              type: "select",
              id: "effort",
              label: "Effort",
              options: [{ id: "high", label: "High" }],
            },
          ],
        },
      },
      {
        slug: "second",
        name: "Second",
        subProvider: "unavailable",
        isCustom: false,
        capabilities: null,
      },
    ],
  };
  const entries = deriveProviderInstanceEntries([provider]);
  const models = new Map([[instanceId, [...provider.models, { slug: "missing" }]]]);
  const available = newBotModelAvailability(entries, models);
  expect(available(pick)).toBe(true);
  const workspace = {
    cwd: "/work",
    checkedAt: provider.checkedAt,
    slashCommands: [],
    skills: [],
    models: provider.models.map((model) => ({ ...model, capabilities: {} })),
    optionDescriptors: provider.models[0]!.capabilities!.optionDescriptors!,
  };
  const scoped = (modelsPending: boolean) =>
    newBotProvidersForCwd(
      [{ ...provider, workspaceSnapshots: [{ ...workspace, modelsPending }] }],
      "/work",
    );
  expect(newBotModelAvailability(deriveProviderInstanceEntries(scoped(true)), models)(pick)).toBe(
    false,
  );
  expect(newBotModelAvailability(deriveProviderInstanceEntries(scoped(false)), models)(pick)).toBe(
    true,
  );
  expect(available({ instanceId, model: "missing" })).toBe(false);
  expect(available({ instanceId, model: "second" })).toBe(false);
  expect(available({ ...pick, options: [{ id: "effort", value: "low" }] })).toBe(false);
  expect(available({ ...pick, instanceId: ProviderInstanceId.make("other") })).toBe(false);
  expect(
    newBotModelAvailability(
      entries.map((entry) => ({ ...entry, enabled: false })),
      models,
    )(pick),
  ).toBe(false);
  expect(newBotModelAvailability(entries, new Map())(pick)).toBe(false);

  const unisolated = { ...provider, supportsBotToolIsolation: false };
  expect(newBotProvidersForCwd([unisolated], null, { requireBotToolIsolation: true })).toEqual([]);
  expect(newBotProvidersForCwd([unisolated], null, { requireBotToolIsolation: false })).toEqual([
    unisolated,
  ]);
});

it("prefers antigravity gemini-helium at medium thinking for new bots unless unavailable or overridden", () => {
  const codexId = ProviderInstanceId.make("codex");
  const agyId = ProviderInstanceId.make("antigravity");
  const existingFallback = { instanceId: codexId, model: "gpt-5" };
  const antigravity = (
    overrides?: Partial<ServerProvider>,
    models?: ServerProvider["models"],
  ): ServerProvider => ({
    instanceId: agyId,
    driver: ProviderDriverKind.make("antigravity"),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    version: null,
    skills: [],
    slashCommands: [],
    models: models ?? [
      {
        slug: "gemini-helium",
        name: "Gemini Helium",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              type: "select",
              id: "thought_level",
              role: "reasoning",
              label: "Thinking",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
            },
          ],
        },
      },
    ],
    ...overrides,
  });

  const live = antigravity();
  const entries = deriveProviderInstanceEntries([live]);
  const modelMap = new Map([[agyId, live.models]]);
  const preferred = newBotFallbackModel(entries, modelMap, existingFallback);
  expect(preferred).toEqual({
    instanceId: agyId,
    model: "gemini-helium",
    options: [{ id: "thought_level", value: "medium" }],
  });

  // When no custom default is saved, newBotModelPick resolves to gemini-helium.
  const scope = { environmentId: EnvironmentId.make("local"), projectId: null };
  expect(
    newBotModelPick(null, { ...scope, revision: 0, selection: null, available: true }, preferred),
  ).toEqual({ selection: preferred, revision: null });

  // When the user saved a custom default or picked manually, their choice wins.
  const saved = { instanceId: codexId, model: "gpt-5" };
  const manual = { instanceId: codexId, model: "gpt-5-mini" };
  expect(
    newBotModelPick(null, { ...scope, revision: 2, selection: saved, available: true }, preferred),
  ).toEqual({ selection: saved, revision: 2 });
  expect(
    newBotModelPick(manual, { ...scope, revision: 0, selection: null, available: true }, preferred),
  ).toEqual({ selection: manual, revision: null });

  // Without a medium option, gemini-helium still wins without forcing an invalid option.
  const noMedium = antigravity(undefined, [
    { slug: "gemini-helium", name: "Gemini Helium", isCustom: false, capabilities: null },
  ]);
  expect(
    newBotFallbackModel(
      deriveProviderInstanceEntries([noMedium]),
      new Map([[agyId, noMedium.models]]),
      existingFallback,
    ),
  ).toEqual({ instanceId: agyId, model: "gemini-helium" });

  // When antigravity or gemini-helium is unavailable, the existing fallback is preserved.
  expect(
    newBotFallbackModel(
      deriveProviderInstanceEntries([antigravity({ enabled: false })]),
      modelMap,
      existingFallback,
    ),
  ).toEqual(existingFallback);
  expect(
    newBotFallbackModel(
      deriveProviderInstanceEntries([antigravity({ auth: { status: "unauthenticated" } })]),
      modelMap,
      existingFallback,
    ),
  ).toEqual(existingFallback);
  expect(newBotFallbackModel(entries, new Map(), existingFallback)).toEqual(existingFallback);

  // A default whose provider isn't set up gives way to a model that can run here.
  const other = antigravity(undefined, [
    { slug: "gemini-first", name: "Gemini First", isCustom: false, capabilities: null },
    {
      slug: "gemini-usual",
      name: "Gemini Usual",
      isCustom: false,
      isDefault: true,
      capabilities: null,
    },
  ]);
  expect(
    newBotFallbackModel(
      deriveProviderInstanceEntries([other]),
      new Map([[agyId, other.models]]),
      existingFallback,
    ),
  ).toEqual({ instanceId: agyId, model: "gemini-usual" });
});

it("exposes TraitsPicker effort controls for Antigravity, Codex, and Claude and saves option-only bot updates", () => {
  const antigravity = ProviderInstanceId.make("antigravity");
  const claude = ProviderInstanceId.make("claudeAgent");
  const agModels = [
    {
      slug: "gemini-4-neon",
      name: "Gemini 4 Neon",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "thought_level",
            label: "Thinking Level",
            type: "select" as const,
            role: "reasoning" as const,
            currentValue: "high",
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
              { id: "high", label: "High", isDefault: true },
              { id: "xhigh", label: "Extra High" },
            ],
          },
        ],
      },
    },
    {
      slug: "gemini-4-carbon",
      name: "Gemini 4 Carbon",
      isCustom: false,
      capabilities: null,
    },
  ];
  const codexModels = [
    {
      slug: "gpt-5.4",
      name: "GPT-5.4",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "reasoningEffort",
            label: "Reasoning Effort",
            type: "select" as const,
            options: [
              { id: "low", label: "Low" },
              { id: "medium", label: "Medium" },
              { id: "high", label: "High" },
            ],
          },
        ],
      },
    },
  ];
  const claudeModels = [
    {
      slug: "claude-opus-4-6",
      name: "Claude Opus 4.6",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "effort",
            label: "Effort",
            type: "select" as const,
            options: [
              { id: "low", label: "Low" },
              { id: "high", label: "High" },
              { id: "max", label: "Max" },
              { id: "ultrathink", label: "Ultrathink" },
            ],
            promptInjectedValues: ["ultrathink"],
          },
        ],
      },
    },
  ];

  expect(
    getTraitsSectionVisibility({
      provider: ProviderDriverKind.make("antigravity"),
      models: agModels,
      model: "gemini-4-neon",
      modelOptions: [{ id: "thought_level", value: "xhigh" }],
      allowPromptInjectedEffort: false,
    }),
  ).toMatchObject({ showEffort: true, effort: "xhigh", hasAnyControls: true });

  expect(
    getTraitsSectionVisibility({
      provider: ProviderDriverKind.make("codex"),
      models: codexModels,
      model: "gpt-5.4",
      modelOptions: [{ id: "reasoningEffort", value: "high" }],
      allowPromptInjectedEffort: false,
    }),
  ).toMatchObject({ showEffort: true, effort: "high", hasAnyControls: true });

  expect(
    getTraitsSectionVisibility({
      provider: ProviderDriverKind.make("claudeAgent"),
      models: claudeModels,
      model: "claude-opus-4-6",
      modelOptions: [{ id: "effort", value: "max" }],
      allowPromptInjectedEffort: false,
    }),
  ).toMatchObject({ showEffort: true, effort: "max", hasAnyControls: true });

  const bot = {
    providerInstanceId: antigravity,
    model: "gemini-4-neon",
    options: [{ id: "thought_level", value: "high" }],
  };
  expect(
    botModelSelectionAction(bot, {
      instanceId: antigravity,
      model: "gemini-4-neon",
      options: [{ id: "thought_level", value: "xhigh" }],
    }),
  ).toBe("save");
  expect(
    switchBotModelSelection(
      { instanceId: antigravity, model: "gemini-4-neon", options: bot.options },
      antigravity,
      "gemini-4-carbon",
      undefined,
    ),
  ).toEqual({ instanceId: antigravity, model: "gemini-4-carbon" });
  expect(
    botModelSelectionAction(bot, {
      instanceId: claude,
      model: "claude-opus-4-6",
    }),
  ).toBe("confirm-account");
});
