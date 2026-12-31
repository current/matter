import {
  botModelSelectionAction,
  switchBotModelSelection,
} from "@t3tools/client-runtime/matter/new-bot-models";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";

import {
  checkedCreatedWithDefault,
  checkedNewBotModel,
  newBotRequests,
} from "../api/matterNewBotModel";
import {
  newBotCatalog,
  newBotEffort,
  newBotOption,
  resolveNewBotModel,
  withNewBotEffort,
} from "./newBotModel.logic";

const environmentId = EnvironmentId.make("office");
const projectId = ProjectId.make("studio");
const instanceId = ProviderInstanceId.make("work");
const personal = ProviderInstanceId.make("personal");
const options = [
  { id: "thought_level", value: "high" },
  { id: "fastMode", value: false },
];
const selection = { instanceId, model: "writer", options };
const review = { environmentId, projectId, revision: 7, selection, available: true };
const provider = {
  instanceId,
  driver: "codex",
  displayName: "Studio",
  installed: true,
  enabled: true,
  auth: { status: "authenticated" },
  status: "ready",
  models: [
    {
      slug: "writer",
      name: "Writer",
      aliases: ["alias"],
      subProvider: "Studio",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "thought_level",
            type: "select",
            role: "reasoning",
            label: "Thinking",
            options: ["low", "high", "prompt"].map((id) => ({ id, label: id })),
            promptInjectedValues: ["prompt"],
          },
          { id: "fastMode", type: "boolean", label: "Fast" },
        ],
      },
    },
  ],
};
function catalog(account = provider) {
  return newBotCatalog(
    {
      providers: [{ ...provider, instanceId: personal }, account],
    } as unknown as ServerConfig,
    projectId,
    null,
  );
}

it("uses only the reviewed default for guarded creation, preserving manual picks across a late review", () => {
  const models = catalog();
  const other = { instanceId: personal, model: "writer" };
  expect(resolveNewBotModel(models, null, undefined).selection).toBeNull();
  expect(resolveNewBotModel(models, null, null).selection).toEqual(other);
  expect(resolveNewBotModel(models, null, { ...review, selection: null }).selection).toEqual(other);
  expect(resolveNewBotModel(models, null, review)).toMatchObject({
    selection,
    available: true,
    expectedRevision: 7,
  });
  const unavailable = { ...review, available: false };
  expect(resolveNewBotModel(models, null, unavailable)).toMatchObject({
    selection,
    available: false,
    expectedRevision: null,
  });
  expect(resolveNewBotModel(models, other, unavailable)).toMatchObject({
    selection: other,
    available: true,
    expectedRevision: null,
  });
  const manual = models.choices.find((item) => item.selection.instanceId === instanceId)!.selection;
  expect(resolveNewBotModel(models, manual, review)).toMatchObject({
    selection: manual,
    expectedRevision: null,
  });
  expect(manual.options).toBeUndefined();
});

it("keeps other options on effort changes and refuses unavailable options, providers and project overrides", () => {
  const models = catalog();
  const option = newBotOption(models, { ...selection, model: "alias" })!;
  const effort = newBotEffort(option)!;
  expect(effort.choices.map((item) => item.id)).toEqual(["low", "high"]);
  const picked = withNewBotEffort(selection, effort.id, "low");
  expect(picked.options).toEqual([options[1], { id: "thought_level", value: "low" }]);
  expect(withNewBotEffort(picked, effort.id, null).options).toEqual([options[1]]);
  expect(newBotOption(models, withNewBotEffort(selection, effort.id, "prompt"))).toBeNull();
  expect(newBotOption(catalog({ ...provider, enabled: false }), selection)).toBeNull();
  const config = {
    providers: [{ ...provider, subProviders: [{ name: "Studio", unavailableReason: "offline" }] }],
  } as unknown as ServerConfig;
  expect(newBotCatalog(config, projectId, null).choices).toHaveLength(0);
  const scoped = {
    providers: [provider],
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: { [instanceId]: { driver: "codex", enabled: true } },
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      },
    },
  } as unknown as ServerConfig;
  expect(newBotCatalog(scoped, null, null).choices).toHaveLength(1);
  expect(newBotCatalog(scoped, projectId, null).choices).toHaveLength(0);
});

it("rejects wrong hosts, projects, revisions and substituted options before accepting write receipts", async () => {
  const save = { environmentId, projectId, expectedRevision: 6, selection };
  expect(checkedNewBotModel(save, review)).toEqual(review);
  expect(
    checkedNewBotModel({ ...save, selection: null }, { ...review, selection: null }).selection,
  ).toBeNull();
  expect(() =>
    checkedNewBotModel(
      { ...save, selection: null },
      { ...review, selection: null, available: false },
    ),
  ).toThrow();
  expect(() => checkedNewBotModel(save, { ...review, projectId: null })).toThrow();
  expect(() => checkedNewBotModel(save, { ...review, revision: 6 })).toThrow();
  expect(() =>
    checkedNewBotModel(save, { ...review, selection: { ...selection, options: [] } }),
  ).toThrow();
  const id = "6bade60d-2d1d-4f59-b17b-b76237ec2620";
  const bot = {
    id,
    name: "Kit",
    rolePrompt: "Write",
    avatar: { kind: "mascot", shape: 2, color: "blue" },
    providerInstanceId: instanceId,
    model: selection.model,
    options,
    projectId,
    enabled: true,
    grants: { createBots: false, delegate: false, browser: false, messageBots: false },
    handle: "kit",
    usageCap: null,
    createdAt: "2026-01-01",
    createdBy: "user",
    archivedAt: null,
    mainThreadId: matterBotMainThreadId(id),
  } as const;
  const request = { environmentId, expectedRevision: 7, bot };
  const receipt = { environmentId, revision: 7, bot: { ...bot, avatar: { ...bot.avatar } } };
  const scope = { signal: new AbortController().signal, allowed: () => true };
  const api = newBotRequests("/bots", async (_, { path, allowed }) => {
    expect(allowed()).toBe(true);
    expect(allowed()).toBe(false);
    if (path === "/bots") return { bot };
    if (path === "/bots/host/model-default/create") return receipt;
    throw new Error("unexpected create path");
  });
  expect(await api.create(environmentId, bot, scope, 7)).toEqual(bot);
  expect(await api.create(environmentId, bot, scope, null)).toEqual(bot);
  expect(() =>
    checkedCreatedWithDefault(request, { ...receipt, environmentId: "other" }),
  ).toThrow();
  expect(() => checkedCreatedWithDefault(request, { ...receipt, revision: 8 })).toThrow();
  expect(() =>
    checkedCreatedWithDefault(request, {
      ...receipt,
      bot: { ...bot, grants: { ...bot.grants, delegate: true } },
    }),
  ).toThrow();
  expect(() =>
    checkedCreatedWithDefault(request, {
      ...receipt,
      bot: { ...bot, grants: { ...bot.grants, email: true } },
    }),
  ).toThrow();
  expect(() =>
    checkedCreatedWithDefault(request, {
      ...receipt,
      bot: { ...bot, providerInstanceId: personal },
    }),
  ).toThrow();
  expect(() =>
    checkedCreatedWithDefault(request, { ...receipt, bot: { ...bot, options: [] } }),
  ).toThrow();
});

it("allows a legacy host only on confirmed status and discards a response after access changes", async () => {
  let current = true;
  const scope = { signal: new AbortController().signal, allowed: () => current };
  const api = newBotRequests("/bots", async (_, { path, allowed }) => {
    if (path === "/bots/host/status") return { writable: true, desktop: "unsupported" };
    current = false;
    expect(allowed()).toBe(false);
    return review;
  });
  expect(await api.review({ environmentId, projectId }, scope)).toBeNull();
  await expect(
    api.set({ environmentId, projectId, expectedRevision: 6, selection }, scope),
  ).rejects.toThrow();
  const interrupted = newBotRequests("/bots", async () => {
    throw new Error("forbidden");
  });
  current = true;
  await expect(interrupted.review({ environmentId, projectId }, scope)).rejects.toThrow(
    "forbidden",
  );
});

it("filters out providers without bot tool isolation for general bots while keeping them for project bots", () => {
  const unisolated = { ...provider, supportsBotToolIsolation: false };
  const general = newBotCatalog({ providers: [unisolated] } as unknown as ServerConfig, null, null);
  expect(general.choices).toEqual([]);
  const project = newBotCatalog(
    { providers: [unisolated] } as unknown as ServerConfig,
    projectId,
    null,
  );
  expect(project.choices).toHaveLength(1);
});

it("defaults new bots to antigravity gemini-helium at medium thinking unless unavailable or overridden", () => {
  const agyId = ProviderInstanceId.make("antigravity");
  const antigravity = {
    instanceId: agyId,
    driver: "antigravity",
    displayName: "Antigravity",
    installed: true,
    enabled: true,
    auth: { status: "authenticated" },
    status: "ready",
    models: [
      {
        slug: "gemini-helium",
        name: "Gemini Helium",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "thought_level",
              type: "select",
              role: "reasoning",
              label: "Thinking",
              options: ["low", "medium", "high"].map((id) => ({ id, label: id })),
            },
          ],
        },
      },
    ],
  };
  const withHelium = newBotCatalog(
    { providers: [provider, antigravity] } as unknown as ServerConfig,
    projectId,
    null,
  );
  const expectedHelium = {
    instanceId: agyId,
    model: "gemini-helium",
    options: [{ id: "thought_level", value: "medium" }],
  };

  // No saved default -> prefers gemini-helium at medium thinking.
  expect(resolveNewBotModel(withHelium, null, { ...review, selection: null })).toMatchObject({
    selection: expectedHelium,
    available: true,
    expectedRevision: null,
  });
  expect(resolveNewBotModel(withHelium, null, null)).toMatchObject({
    selection: expectedHelium,
    available: true,
    expectedRevision: null,
  });

  // Saved custom default and manual picks always win.
  expect(resolveNewBotModel(withHelium, null, review)).toMatchObject({
    selection,
    available: true,
    expectedRevision: 7,
  });
  const manual = { instanceId, model: "writer" };
  expect(resolveNewBotModel(withHelium, manual, { ...review, selection: null })).toMatchObject({
    selection: manual,
    available: true,
    expectedRevision: null,
  });

  // When antigravity is disabled or unavailable, existing fallback works unchanged.
  const disabledHelium = newBotCatalog(
    { providers: [provider, { ...antigravity, enabled: false }] } as unknown as ServerConfig,
    projectId,
    null,
  );
  expect(resolveNewBotModel(disabledHelium, null, { ...review, selection: null })).toMatchObject({
    selection: { instanceId, model: "writer" },
    available: true,
    expectedRevision: null,
  });
});

it("exposes effort controls for Antigravity thought_level, Codex reasoningEffort, and Claude effort, and handles model switches cleanly", () => {
  const antigravity = ProviderInstanceId.make("antigravity");
  const codex = ProviderInstanceId.make("codex");
  const claude = ProviderInstanceId.make("claudeAgent");
  const thoughtLevelDescriptor = {
    id: "thought_level",
    type: "select" as const,
    role: "reasoning" as const,
    label: "Thinking Level",
    options: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High", isDefault: true },
      { id: "xhigh", label: "Extra High" },
    ],
  };
  const reasoningEffortDescriptor = {
    id: "reasoningEffort",
    type: "select" as const,
    label: "Reasoning Effort",
    options: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "xhigh", label: "Extra High" },
    ],
  };
  const claudeEffortDescriptor = {
    id: "effort",
    type: "select" as const,
    label: "Effort",
    options: [
      { id: "low", label: "Low" },
      { id: "medium", label: "Medium" },
      { id: "high", label: "High" },
      { id: "max", label: "Max" },
      { id: "ultrathink", label: "Ultrathink" },
    ],
    promptInjectedValues: ["ultrathink"],
  };
  const multi = newBotCatalog(
    {
      providers: [
        {
          ...provider,
          instanceId: antigravity,
          driver: "antigravity",
          displayName: "Antigravity",
          models: [
            {
              slug: "gemini-4-neon",
              name: "Gemini 4 Neon",
              isCustom: false,
              capabilities: { optionDescriptors: [thoughtLevelDescriptor] },
            },
            {
              slug: "gemini-4-hydrogen",
              name: "Gemini 4 Hydrogen",
              isCustom: false,
              capabilities: { optionDescriptors: [thoughtLevelDescriptor] },
            },
            {
              slug: "gemini-4-carbon",
              name: "Gemini 4 Carbon",
              isCustom: false,
            },
          ],
        },
        {
          ...provider,
          instanceId: codex,
          driver: "codex",
          displayName: "Codex",
          models: [
            {
              slug: "gpt-5.4",
              name: "GPT-5.4",
              isCustom: false,
              capabilities: { optionDescriptors: [reasoningEffortDescriptor] },
            },
          ],
        },
        {
          ...provider,
          instanceId: claude,
          driver: "claudeAgent",
          displayName: "Claude",
          models: [
            {
              slug: "claude-opus-4-6",
              name: "Claude Opus 4.6",
              isCustom: false,
              capabilities: { optionDescriptors: [claudeEffortDescriptor] },
            },
          ],
        },
      ],
    } as unknown as ServerConfig,
    projectId,
    null,
  );

  const agOption = newBotOption(multi, {
    instanceId: antigravity,
    model: "gemini-4-neon",
    options: [{ id: "thought_level", value: "xhigh" }],
  })!;
  expect(newBotEffort(agOption)).toEqual({
    id: "thought_level",
    choices: thoughtLevelDescriptor.options,
  });

  const codexOption = newBotOption(multi, {
    instanceId: codex,
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "high" }],
  })!;
  expect(newBotEffort(codexOption)).toEqual({
    id: "reasoningEffort",
    choices: reasoningEffortDescriptor.options,
  });

  const claudeOption = newBotOption(multi, {
    instanceId: claude,
    model: "claude-opus-4-6",
    options: [{ id: "effort", value: "max" }],
  })!;
  expect(newBotEffort(claudeOption)?.choices.map((c) => c.id)).toEqual([
    "low",
    "medium",
    "high",
    "max",
  ]);

  const bot = {
    providerInstanceId: antigravity,
    model: "gemini-4-neon",
    options: [{ id: "thought_level", value: "high" }],
  };
  expect(
    botModelSelectionAction(
      bot,
      withNewBotEffort(
        { instanceId: antigravity, model: "gemini-4-neon", options: bot.options },
        "thought_level",
        "xhigh",
      ),
    ),
  ).toBe("save");
  expect(
    botModelSelectionAction(bot, {
      instanceId: antigravity,
      model: "gemini-4-neon",
      options: [{ id: "thought_level", value: "high" }],
    }),
  ).toBe("none");
  expect(
    botModelSelectionAction(bot, {
      instanceId: codex,
      model: "gpt-5.4",
    }),
  ).toBe("confirm-account");

  // Switching models keeps compatible options and resets incompatible ones.
  const current = {
    instanceId: antigravity,
    model: "gemini-4-neon",
    options: [
      { id: "thought_level", value: "xhigh" },
      { id: "agent", value: "plan" },
    ],
  };
  expect(
    switchBotModelSelection(current, antigravity, "gemini-4-hydrogen", [
      thoughtLevelDescriptor,
      {
        id: "agent",
        type: "select",
        role: "mode",
        label: "Agent",
        options: [{ id: "plan", label: "Plan" }],
      },
    ]),
  ).toEqual({
    instanceId: antigravity,
    model: "gemini-4-hydrogen",
    options: [{ id: "thought_level", value: "xhigh" }],
  });
  expect(switchBotModelSelection(current, antigravity, "gemini-4-carbon", undefined)).toEqual({
    instanceId: antigravity,
    model: "gemini-4-carbon",
  });
  expect(switchBotModelSelection(current, codex, "gpt-5.4", [reasoningEffortDescriptor])).toEqual({
    instanceId: codex,
    model: "gpt-5.4",
  });
});
