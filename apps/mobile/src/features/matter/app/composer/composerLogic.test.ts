import type { MenuAction } from "@react-native-menu/menu";
import { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { mSource as english } from "gt-react-native";
import type { ModelOption } from "../../../../lib/modelOptions";
import {
  composerEffort,
  composerModelLabel,
  composerSecretOptions,
  ACCESSIBILITY_STEP,
  SUBHEADLINE_RAMP,
  botPillMetrics,
  buildModelMenuActions,
  buildPlusMenuActions,
  draftContextRows,
  canSendDuringDictation,
  canShowComposerMic,
  composerCircleLook,
  composerControlHeight,
  composerEditorInset,
  composerEditorMetrics,
  contentSizeStep,
  modeForAction,
  modelForAction,
  permissionsForAction,
  questionTakesChoicesOnly,
  composerRowChips,
  rampMetrics,
  resolveCircleKind,
  resolveComposerDictationNotice,
  withoutContextTokens,
  type PlusMenuPermissions,
} from "./composerLogic";

it("rests the field only while a live question takes nothing but its choices", () => {
  const choice = {
    id: "q",
    header: "Q",
    question: "Which?",
    options: [],
    multiSelect: false,
    allowCustomAnswer: false,
  };
  const request = {
    requestId: RuntimeRequestId.make("request"),
    createdAt: "2026-01-01T00:00:00.000Z",
    questions: [choice],
    responseCapability: "live",
    dismissible: false,
  } as const;
  expect(questionTakesChoicesOnly(request)).toBe(true);
  expect(questionTakesChoicesOnly(null)).toBe(false);
  expect(questionTakesChoicesOnly({ ...request, responseMode: "message" })).toBe(false);
  expect(questionTakesChoicesOnly({ ...request, responseCapability: "not_resumable" })).toBe(false);
  expect(
    questionTakesChoicesOnly({
      ...request,
      questions: [choice, { ...choice, id: "own", allowCustomAnswer: true }],
    }),
  ).toBe(false);
});

it("keeps New Chat secret actions inactive before the draft has a thread or machine", () => {
  const options = composerSecretOptions(
    {
      kind: "draft",
      environmentId: null,
      threadId: null,
      draftKey: null,
      canOperate: true,
      serverConfig: null,
    },
    true,
  );
  expect(options).toMatchObject({
    environmentId: null,
    threadId: null,
    canFill: false,
    canStore: false,
  });
});

function option(input: {
  readonly key: string;
  readonly provider: string;
  readonly label: string;
  readonly shortName?: string;
  readonly isLegacy?: boolean;
}): ModelOption {
  return {
    key: input.key,
    slug: input.key,
    label: input.label,
    ...(input.shortName ? { shortName: input.shortName } : {}),
    subtitle: "",
    providerKey: input.provider,
    providerLabel: input.provider === "claude" ? "Claude" : "Codex",
    providerDriver: input.provider,
    isDefault: false,
    isLegacy: input.isLegacy ?? false,
    capabilities: null,
    selection: { instanceId: input.provider, model: input.key } as unknown as ModelSelection,
  };
}

const opus = option({
  key: "opus",
  provider: "claude",
  label: "Claude Opus 5.5",
  shortName: "Opus 5.5",
});
const sonnet = option({ key: "sonnet", provider: "claude", label: "Claude Sonnet 5.5" });
const legacy = option({ key: "old", provider: "claude", label: "Claude 3", isLegacy: true });
const gpt = option({ key: "gpt", provider: "codex", label: "GPT-6" });

function titles(actions: ReadonlyArray<MenuAction>): string[] {
  return actions.flatMap((action) =>
    action.displayInline ? titles(action.subactions ?? []) : [action.title],
  );
}

describe("buildModelMenuActions", () => {
  it("lists one provider's models flat with the current one checked, then More Options", () => {
    const actions = buildModelMenuActions(
      {
        options: [opus, sonnet, legacy],
        currentKey: "opus",
        currentLabel: "Opus 5.5",
        canChange: true,
        hasMoreOptions: true,
      },
      english,
    );
    expect(titles(actions)).toEqual(["Opus 5.5", "Claude Sonnet 5.5", "More Options…"]);
    expect(actions[0]?.subactions?.[0]?.state).toBe("on");
    expect(actions[0]?.subactions?.[1]?.state).toBe("off");
  });

  it("keeps a legacy model only while it is the current one", () => {
    const actions = buildModelMenuActions(
      {
        options: [opus, legacy],
        currentKey: "old",
        currentLabel: "Claude 3",
        canChange: true,
        hasMoreOptions: true,
      },
      english,
    );
    expect(titles(actions)).toContain("Claude 3");
  });

  it("groups several providers into submenus that name the current model", () => {
    const actions = buildModelMenuActions(
      {
        options: [opus, sonnet, gpt],
        currentKey: "gpt",
        currentLabel: "GPT-6",
        canChange: true,
        hasMoreOptions: true,
      },
      english,
    );
    const groups = actions[0]?.subactions ?? [];
    expect(groups.map((group) => group.title)).toEqual(["Claude", "Codex"]);
    expect(groups[0]?.state).toBe("off");
    expect(groups[1]).toMatchObject({ state: "on", subtitle: "GPT-6" });
    expect(groups[1]?.subactions?.map((action) => action.title)).toEqual(["GPT-6"]);
  });

  it("disables every model when the thread can't switch", () => {
    const actions = buildModelMenuActions(
      {
        options: [opus, sonnet],
        currentKey: "opus",
        currentLabel: "Opus 5.5",
        canChange: false,
        hasMoreOptions: true,
      },
      english,
    );
    expect(actions[0]?.subactions?.every((action) => action.attributes?.disabled)).toBe(true);
  });

  it("leaves out More Options where there are no model settings", () => {
    const actions = buildModelMenuActions(
      {
        options: [opus, sonnet],
        currentKey: "opus",
        currentLabel: "Opus 5.5",
        canChange: true,
        hasMoreOptions: false,
      },
      english,
    );
    expect(actions.map((action) => action.title)).toEqual(["Opus 5.5", "Claude Sonnet 5.5"]);
  });
});

describe("modelForAction", () => {
  const model = { options: [opus, sonnet], currentKey: "opus" };
  it("picks another model and ignores the current one and other rows", () => {
    expect(modelForAction("model:sonnet", model)).toBe(sonnet);
    expect(modelForAction("model:opus", model)).toBeNull();
    expect(modelForAction("model:more", model)).toBeNull();
    expect(modelForAction("photos", model)).toBeNull();
  });
});

describe("buildPlusMenuActions", () => {
  const permissions: PlusMenuPermissions = {
    choices: [
      { mode: "approval-required", label: "Supervised", description: "Ask first" },
      { mode: "full-access", label: "Full access", description: "No prompts" },
    ],
    current: "full-access",
    canChange: true,
  };

  it("puts attachments nearest the +, then the model, then mode and permissions", () => {
    const actions = buildPlusMenuActions(
      {
        model: {
          options: [opus],
          currentKey: "opus",
          currentLabel: "Opus 5.5",
          canChange: true,
          hasMoreOptions: true,
        },
        attachmentsDisabled: false,
        supportsFiles: true,
        supportsCamera: true,
        mode: { current: "plan", canChange: true },
        permissions,
      },
      english,
    );
    expect(actions.map((section) => section.displayInline)).toEqual([true, true, true]);
    expect(titles(actions)).toEqual([
      "Photo Library",
      "Take Photo",
      "Choose Files",
      "Model",
      "Mode",
      "Permissions",
    ]);
    const model = actions[1]?.subactions?.[0];
    expect(model).toMatchObject({ subtitle: "Opus 5.5", image: "cpu" });
    const mode = actions[2]?.subactions?.[0];
    expect(mode).toMatchObject({ subtitle: "Plan", image: "checklist" });
    expect(mode?.subactions?.map((action) => action.state)).toEqual(["off", "on", "off"]);
  });

  it("puts a draft's project rows just past the attachments", () => {
    const actions = buildPlusMenuActions(
      {
        model: null,
        attachmentsDisabled: false,
        supportsFiles: false,
        supportsCamera: false,
        mode: null,
        permissions: null,
        project: [
          {
            id: "section:project",
            title: "",
            displayInline: true,
            subactions: [{ id: "project", title: "Project" }],
          },
        ],
      },
      english,
    );
    expect(titles(actions)).toEqual(["Photo Library", "Project"]);
    expect(draftContextRows(actions).map((row) => row.id)).toEqual(["project"]);
  });

  it("drops the camera and files rows where they aren't available and disables attaching", () => {
    const actions = buildPlusMenuActions(
      {
        model: null,
        attachmentsDisabled: true,
        supportsFiles: false,
        supportsCamera: false,
        mode: null,
        permissions: null,
      },
      english,
    );
    expect(titles(actions)).toEqual(["Photo Library"]);
    expect(actions[0]?.subactions?.[0]?.attributes?.disabled).toBe(true);
  });
  it("offers compacting history as a toggle beside the mode, with what the context holds", () => {
    const actions = buildPlusMenuActions(
      {
        model: null,
        attachmentsDisabled: false,
        supportsFiles: false,
        supportsCamera: false,
        mode: { current: "default", canChange: true },
        permissions: null,
        compact: { tokens: "286K", compacts: true, disabled: false },
      },
      english,
    );
    expect(titles(actions)).toEqual(["Photo Library", "Mode", "Compact Before Next Send"]);
    expect(actions[1]?.subactions?.[1]).toMatchObject({ subtitle: "286K used", state: "on" });
  });
});

describe("mode and permission actions", () => {
  it("maps mode rows to a new mode only", () => {
    expect(modeForAction("mode:plan", "default")).toBe("plan");
    expect(modeForAction("mode:plan", "plan")).toBeNull();
    expect(modeForAction("mode:other", "plan")).toBeNull();
    expect(modeForAction("photos", "plan")).toBeNull();
  });

  it("maps permission rows to an allowed, different mode only", () => {
    const permissions: PlusMenuPermissions = {
      choices: [
        { mode: "approval-required", label: "Supervised", description: "" },
        { mode: "auto", label: "Auto", description: "", disabledReason: "Managed" },
        { mode: "full-access", label: "Full access", description: "" },
      ],
      current: "full-access",
      canChange: true,
    };
    expect(permissionsForAction("permissions:approval-required", permissions)).toBe(
      "approval-required",
    );
    expect(permissionsForAction("permissions:auto", permissions)).toBeNull();
    expect(permissionsForAction("permissions:full-access", permissions)).toBeNull();
    expect(permissionsForAction("permissions:approval-required", null)).toBeNull();
  });
});

describe("resolveCircleKind", () => {
  const base = { showStop: false, showResume: false, hasContent: false, voiceModeAvailable: true };
  it("prefers stop, then resume, then send, then Voice Mode", () => {
    expect(resolveCircleKind({ ...base, showStop: true, showResume: true })).toBe("stop");
    expect(resolveCircleKind({ ...base, showResume: true })).toBe("resume");
    expect(resolveCircleKind({ ...base, hasContent: true })).toBe("send");
    expect(resolveCircleKind(base)).toBe("voice");
    expect(resolveCircleKind({ ...base, voiceModeAvailable: false })).toBe("send");
  });
});

describe("composerRowChips", () => {
  const base = {
    freeWidth: 260,
    textScale: 1,
    hasModePill: true,
    hasModelChip: true,
  };
  it("shows both chips when they fit, the mode pill first when only one does", () => {
    expect(composerRowChips(base)).toEqual({
      modePill: true,
      orchestrateChip: false,
      modelChip: true,
      compactChip: false,
    });
    expect(composerRowChips({ ...base, freeWidth: 150 })).toEqual({
      modePill: true,
      orchestrateChip: false,
      modelChip: false,
      compactChip: false,
    });
    expect(composerRowChips({ ...base, freeWidth: 150, hasModePill: false })).toEqual({
      modePill: false,
      orchestrateChip: false,
      modelChip: true,
      compactChip: false,
    });
    expect(composerRowChips({ ...base, freeWidth: 60 })).toEqual({
      modePill: false,
      orchestrateChip: false,
      modelChip: false,
      compactChip: false,
    });
  });

  it("ranks Orchestrate after the mode pill and before the model", () => {
    const orchestrating = { ...base, hasOrchestrateChip: true };
    expect(composerRowChips({ ...orchestrating, freeWidth: 340 })).toEqual({
      modePill: true,
      orchestrateChip: true,
      modelChip: true,
      compactChip: false,
    });
    expect(composerRowChips({ ...orchestrating, freeWidth: 240 })).toEqual({
      modePill: true,
      orchestrateChip: true,
      modelChip: false,
      compactChip: false,
    });
  });

  it("drops the context count before the model", () => {
    const fits = composerRowChips({
      ...base,
      hasModePill: false,
      freeWidth: 200,
      compactWidth: 86,
    });
    expect(fits).toEqual({
      modePill: false,
      orchestrateChip: false,
      modelChip: true,
      compactChip: true,
    });
    const tight = composerRowChips({
      ...base,
      hasModePill: false,
      freeWidth: 150,
      compactWidth: 86,
    });
    expect(tight).toEqual({
      modePill: false,
      orchestrateChip: false,
      modelChip: true,
      compactChip: false,
    });
    const roomy = composerRowChips({
      ...base,
      hasModePill: false,
      hasModelChip: false,
      freeWidth: 90,
      compactWidth: 86,
    });
    expect(roomy).toEqual({
      modePill: false,
      orchestrateChip: false,
      modelChip: false,
      compactChip: true,
    });
  });

  it("keeps them at accessibility sizes, where their text stops growing", () => {
    const largest = { ...base, textScale: 3.571 };
    expect(composerRowChips({ ...largest, freeWidth: 900 })).toEqual({
      modePill: true,
      orchestrateChip: false,
      modelChip: true,
      compactChip: false,
    });
    expect(composerRowChips({ ...largest, freeWidth: 250 })).toEqual({
      modePill: true,
      orchestrateChip: false,
      modelChip: false,
      compactChip: false,
    });
  });
});

describe("Dynamic Type metrics", () => {
  it("maps React Native's font scale to UIKit's Subheadline sizes", () => {
    expect(contentSizeStep(1)).toBe(3);
    expect(rampMetrics(SUBHEADLINE_RAMP, 1)).toEqual({ fontSize: 15, lineHeight: 20 });
    expect(rampMetrics(SUBHEADLINE_RAMP, 1.118)).toEqual({ fontSize: 17, lineHeight: 22 });
    expect(contentSizeStep(1.786)).toBe(ACCESSIBILITY_STEP);
    expect(rampMetrics(SUBHEADLINE_RAMP, 3.571)).toEqual({ fontSize: 49, lineHeight: 58 });
  });

  it("keeps the text row 44pt at default text and grows it to keep 8pt around a line", () => {
    expect(composerControlHeight(22)).toBe(44);
    expect(composerEditorInset(44, 22)).toBe(11);
    expect(composerControlHeight(64)).toBe(80);
    expect(composerEditorInset(80, 64)).toBe(8);
  });

  it("grows the editor a line at a time and scrolls once it reaches its cap", () => {
    const metrics = (contentHeight: number) =>
      composerEditorMetrics({
        lineHeight: 22,
        contentHeight,
        inset: 11,
        minHeight: 44,
        maxLines: 4,
        maxHeight: 400,
      });
    expect(metrics(0)).toEqual({ height: 44, scrollEnabled: false, frameHeight: 110 });
    expect(metrics(22)).toEqual({ height: 44, scrollEnabled: false, frameHeight: 110 });
    expect(metrics(66)).toEqual({ height: 88, scrollEnabled: false, frameHeight: 110 });
    // The native editor reports four lines for any longer text, so the cap itself scrolls.
    expect(metrics(88)).toEqual({ height: 110, scrollEnabled: true, frameHeight: 110 });
    expect(metrics(400)).toEqual({ height: 110, scrollEnabled: true, frameHeight: 110 });
  });

  it("caps the editor below its line limit when the window is short", () => {
    expect(
      composerEditorMetrics({
        lineHeight: 64,
        contentHeight: 600,
        inset: 8,
        minHeight: 80,
        maxLines: 6,
        maxHeight: 200,
      }),
    ).toEqual({ height: 200, scrollEnabled: true, frameHeight: 200 });
  });
});

describe("withoutContextTokens", () => {
  const token = (id: string, kind: "image" | "file" = "image") =>
    formatComposerContextReference({
      kind,
      contextId: ComposerContextId.make(id),
      label: `${id}.png`,
    });
  const ids = new Set(["a", "b"]);

  it("empties a draft that held only the dropped tokens", () => {
    expect(withoutContextTokens(`${token("a")} ${token("b")} `, ids)).toBe("");
  });

  it("takes one joining space with each token and keeps the rest of the text", () => {
    expect(withoutContextTokens(`Compare ${token("a")} with this`, ids)).toBe("Compare with this");
    expect(withoutContextTokens(`Look at ${token("a")}`, ids)).toBe("Look at");
  });

  it("keeps tokens it wasn't asked to drop", () => {
    const doc = token("d", "file");
    expect(withoutContextTokens(`${token("a")} ${doc}`, ids)).toBe(doc);
  });
});

describe("composerCircleLook", () => {
  const look = (input: Partial<Parameters<typeof composerCircleLook>[0]>) =>
    composerCircleLook({ kind: "send", disabled: false, busy: false, dark: false, ...input });

  it("fills a ready send with the ink, so it never reads as disabled", () => {
    expect(look({})).toEqual({ fill: "#1C1C1E", ink: "#FFFFFF", glyph: "arrow" });
    expect(look({ dark: true })).toEqual({ fill: "#F2F2F7", ink: "#000000", glyph: "arrow" });
  });

  it("greys an empty or blocked send", () => {
    expect(look({ disabled: true })).toEqual({ fill: "#E5E5EA", ink: "#AEAEB2", glyph: "arrow" });
  });

  it("keeps the ink fill while a send is in flight, with a spinner", () => {
    expect(look({ disabled: true, busy: true })).toEqual({
      fill: "#1C1C1E",
      ink: "#FFFFFF",
      glyph: "spinner",
    });
  });

  it("draws stop and resume as ink circles with their own glyphs", () => {
    expect(look({ kind: "stop" }).glyph).toBe("stop");
    expect(look({ kind: "resume" }).glyph).toBe("play");
    expect(look({ kind: "stop" }).fill).toBe(look({}).fill);
  });

  it("fills Voice Mode with the accent and a white wave, grey when unavailable", () => {
    expect(look({ kind: "voice", voice: { fill: "#0A60D0", ink: "#FFFFFF" } })).toEqual({
      fill: "#0A60D0",
      ink: "#FFFFFF",
      glyph: "wave",
    });
    expect(look({ kind: "voice", disabled: true, dark: true })).toEqual({
      fill: "#2C2C2E",
      ink: "#636366",
      glyph: "wave",
    });
  });

  it("uses an inverted monochrome circle with a waveform in the bot pill", () => {
    expect(
      look({ kind: "voice", dark: true, pill: true, voice: { fill: "#0A60D0", ink: "#FFFFFF" } }),
    ).toEqual({
      fill: "#FFFFFF",
      ink: "#000000",
      glyph: "wave",
    });
    expect(
      look({ kind: "voice", dark: false, pill: true, voice: { fill: "#0A60D0", ink: "#FFFFFF" } }),
    ).toEqual({
      fill: "#000000",
      ink: "#FFFFFF",
      glyph: "wave",
    });
    expect(look({ kind: "send", dark: true, pill: true })).toEqual({
      fill: "#FFFFFF",
      ink: "#000000",
      glyph: "arrow",
    });
    expect(look({ kind: "stop", dark: false, pill: true })).toEqual({
      fill: "#000000",
      ink: "#FFFFFF",
      glyph: "stop",
    });
    expect(look({ kind: "voice", disabled: true, dark: true, pill: true })).toEqual({
      fill: "#2C2C2E",
      ink: "#636366",
      glyph: "wave",
    });
  });

  it("themes the bot pill primary circle with the bot's avatar accent when provided", () => {
    const purpleAccent = { fill: "#804ee0", ink: "#ffffff" };
    const yellowAccent = { fill: "#ff9800", ink: "#141416" };
    expect(look({ kind: "voice", pill: true, pillAccent: purpleAccent })).toEqual({
      fill: "#804ee0",
      ink: "#ffffff",
      glyph: "wave",
    });
    expect(look({ kind: "send", pill: true, dark: true, pillAccent: yellowAccent })).toEqual({
      fill: "#ff9800",
      ink: "#141416",
      glyph: "arrow",
    });
    expect(look({ kind: "stop", pill: true, pillAccent: purpleAccent })).toEqual({
      fill: "#804ee0",
      ink: "#ffffff",
      glyph: "stop",
    });
    expect(look({ kind: "voice", disabled: true, pill: true, pillAccent: purpleAccent })).toEqual({
      fill: "#E5E5EA",
      ink: "#AEAEB2",
      glyph: "wave",
    });
  });
});

describe("botPillMetrics", () => {
  it("builds a 44pt resting capsule with concentric 28pt discs", () => {
    expect(botPillMetrics(44)).toEqual({ pad: 8, height: 44, radius: 22, disc: 28 });
    expect(botPillMetrics(56)).toEqual({ pad: 8, height: 56, radius: 28, disc: 40 });
  });
});

describe("composerModelLabel", () => {
  it("matches the desktop short name even when the version comes first", () => {
    expect(composerModelLabel({ label: "Claude Opus 5.5", shortName: "Opus 5.5" })).toBe(
      "Opus 5.5",
    );
    expect(composerModelLabel({ label: "GPT-6-Astra", shortName: "6 Astra" })).toBe("6 Astra");
    expect(composerModelLabel({ label: "gpt-6.3-astra" })).toBe("6.3 Astra");
    expect(composerModelLabel({ label: "claude-opus-5-2" })).toBe("Opus 5.2");
    expect(composerModelLabel({ label: "private/alpha-v1" })).toBe("private/alpha-v1");
    expect(composerModelLabel({ label: "GPT-6" })).toBe("GPT-6");
  });

  it("keeps the saved effort next to the model, preserves other options, and rejects stale menu picks", () => {
    const astra: ModelOption = {
      ...gpt,
      capabilities: {
        optionDescriptors: [
          { type: "boolean", id: "fastMode", label: "Fast", currentValue: false },
          {
            type: "select",
            id: "reasoningEffort",
            label: "Effort",
            options: [
              { id: "medium", label: "Medium", isDefault: true },
              { id: "high", label: "High" },
            ],
          },
        ],
      },
    };
    const selected = {
      ...astra.selection,
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "fastMode", value: true },
      ],
    };
    const reported = { ...astra.selection, options: [{ id: "reasoningEffort", value: "medium" }] };
    const effort = composerEffort(selected, astra, reported, "");
    expect(effort?.label).toBe("High");
    expect(effort?.menu?.subactions?.map((item) => item.state)).toEqual(["off", "on"]);
    const pick = effort?.menu?.subactions?.[0]?.id ?? "";
    expect(effort?.pick?.(pick)).toEqual(
      expect.arrayContaining([
        { id: "fastMode", value: true },
        { id: "reasoningEffort", value: "medium" },
      ]),
    );
    expect(composerEffort(selected, { ...astra, key: "other" }, null, "")?.pick?.(pick)).toBeNull();
    expect(composerEffort(selected, null, null, "")?.label).toBe("High");
    expect(composerEffort(selected, null, null, "")?.menu).toBeUndefined();
    expect(composerEffort(astra.selection, astra, selected, "")?.label).toBe("High");
    expect(composerEffort(astra.selection, astra, { ...selected, model: "other" }, "")?.label).toBe(
      "Medium",
    );
    expect(composerEffort(opus.selection, opus, null, "")?.label).toBeNull();
  });
});

describe("composer dictation helpers", () => {
  it("hides the mic when Voice Mode is active or dictation is unavailable", () => {
    expect(canShowComposerMic({ voiceHere: false, isAvailable: true })).toBe(true);
    expect(canShowComposerMic({ voiceHere: true, isAvailable: true })).toBe(false);
    expect(canShowComposerMic({ voiceHere: false, isAvailable: false })).toBe(false);
  });

  it("offers send-while-dictating only during non-raw-audio recording when sending is allowed", () => {
    const base = {
      phase: "recording" as const,
      canSendAfterDictation: true,
      sendPending: false,
      rawAudio: false,
    };
    expect(canSendDuringDictation(base)).toBe(true);
    expect(canSendDuringDictation({ ...base, phase: "preparing" })).toBe(false);
    expect(canSendDuringDictation({ ...base, phase: "transcribing" })).toBe(false);
    expect(canSendDuringDictation({ ...base, canSendAfterDictation: false })).toBe(false);
    expect(canSendDuringDictation({ ...base, sendPending: true })).toBe(false);
    expect(canSendDuringDictation({ ...base, rawAudio: true })).toBe(false);
  });

  it("classifies silence notes separately from actionable errors", () => {
    expect(
      resolveComposerDictationNotice({
        state: { phase: "idle", error: null, errorAction: null },
        isAvailable: true,
        suggestionsOpen: false,
      }),
    ).toBeNull();

    expect(
      resolveComposerDictationNotice({
        state: {
          phase: "error",
          error: "Didn't catch that.",
          errorAction: null,
          errorCode: "no-speech",
        },
        isAvailable: true,
        suggestionsOpen: false,
      }),
    ).toEqual({ kind: "silence", message: "Didn't catch that.", action: null });

    expect(
      resolveComposerDictationNotice({
        state: {
          phase: "error",
          error: "Didn't catch that.",
          errorAction: null,
          errorCode: "no-speech",
        },
        isAvailable: true,
        suggestionsOpen: true,
      }),
    ).toBeNull();

    expect(
      resolveComposerDictationNotice({
        state: {
          phase: "error",
          error: "Microphone denied.",
          errorAction: "settings",
        },
        isAvailable: true,
        suggestionsOpen: false,
      }),
    ).toEqual({ kind: "error", message: "Microphone denied.", action: "settings" });

    expect(
      resolveComposerDictationNotice({
        state: {
          phase: "error",
          error: "No model installed.",
          errorAction: null,
          errorCode: "unavailable",
        },
        isAvailable: false,
        suggestionsOpen: false,
      }),
    ).toEqual({ kind: "error", message: "No model installed.", action: "voice-settings" });
  });
});
