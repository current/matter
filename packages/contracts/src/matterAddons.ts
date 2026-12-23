import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * Matter add-on registry: the source of truth for optional features. Enablement (persisted, the
 * user's choice) is separate from runtime status (whether an enabled add-on is actually usable).
 */

export type KnownAddonId =
  | "matter-bots"
  | "matter-email"
  | "matter-slack"
  | "matter-telegram"
  | "matter-discord"
  | "grok-bot"
  | "devin-bot"
  | "voice-assistant"
  | "claude-cloud"
  | "aside"
  | "matter-design"
  | "matter-phone";
export type AddonId = KnownAddonId | (string & {});

export const AddonIdSchema = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[a-z][a-z0-9-]{1,47}$/),
);

export const AddonCategory = Schema.Literals(["bots", "assistant", "cloud", "design"]);
export type AddonCategory = typeof AddonCategory.Type;

export const AddonSurface = Schema.Literals(["desktop", "web", "mobile"]);
export type AddonSurface = typeof AddonSurface.Type;

export const AddonPlatformRequirements = Schema.Struct({
  surfaces: Schema.Array(AddonSurface),
  /** Host OSes the server must run on, when the add-on needs a local app or OS service. */
  hostOs: Schema.optionalKey(Schema.Array(Schema.Literals(["darwin", "win32", "linux"]))),
  /** A local application the add-on talks to, shown when it is missing. */
  requiresLocalApp: Schema.optionalKey(TrimmedNonEmptyString),
});
export type AddonPlatformRequirements = typeof AddonPlatformRequirements.Type;

export const AddonContribution = Schema.Literals([
  "settings",
  "sidebar-section",
  "routes",
  "commands",
  "overlay",
  "background-service",
  "microphone",
  "network",
  "bots-provider",
  "agent-tools",
]);
export type AddonContribution = typeof AddonContribution.Type;

export const AddonOnboarding = Schema.Struct({
  prompt: TrimmedNonEmptyString,
  enableLabel: TrimmedNonEmptyString,
  skipLabel: TrimmedNonEmptyString,
});
export type AddonOnboarding = typeof AddonOnboarding.Type;

export const AddonManifest = Schema.Struct({
  id: AddonIdSchema,
  displayName: TrimmedNonEmptyString,
  description: TrimmedNonEmptyString,
  /** A generic icon token the client maps to its own icon set. */
  icon: TrimmedNonEmptyString,
  category: AddonCategory,
  platformRequirements: AddonPlatformRequirements,
  dependencies: Schema.Array(AddonIdSchema),
  defaultEnabled: Schema.Boolean,
  onboarding: AddonOnboarding,
  /** Client route that configures the add-on, with an optional hash target. */
  settingsRoute: TrimmedNonEmptyString,
  contributions: Schema.Array(AddonContribution),
  /** Relies on an unofficial or reverse-engineered integration path. */
  experimental: Schema.Boolean,
});
export type AddonManifest = typeof AddonManifest.Type;

export const AddonRuntimeStatusKind = Schema.Literals([
  "disabled",
  "enabled_unconfigured",
  "app_unavailable",
  "connecting",
  "connected",
  "disconnected",
  "auth_required",
  "incompatible_version",
  "error",
]);
export type AddonRuntimeStatusKind = typeof AddonRuntimeStatusKind.Type;

export const AddonStatusActionKind = Schema.Literals([
  "configure",
  "open-app",
  "sign-in",
  "retry",
  "update",
]);
export type AddonStatusActionKind = typeof AddonStatusActionKind.Type;

export const AddonRuntimeStatus = Schema.Struct({
  kind: AddonRuntimeStatusKind,
  /** Human-readable detail. Never contains credentials. */
  detail: Schema.optionalKey(Schema.String),
  action: Schema.optionalKey(
    Schema.Struct({
      kind: AddonStatusActionKind,
      url: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type AddonRuntimeStatus = typeof AddonRuntimeStatus.Type;

/** Where an add-on's enabled flag came from: its manifest default, the user, or a migration. */
export const AddonEnablementSource = Schema.Literals(["default", "user", "migrated"]);
export type AddonEnablementSource = typeof AddonEnablementSource.Type;

export const AddonConfig = Schema.Record(Schema.String, Schema.Unknown);
export type AddonConfig = typeof AddonConfig.Type;

export const AddonState = Schema.Struct({
  id: AddonIdSchema,
  enabled: Schema.Boolean,
  enablementSource: AddonEnablementSource,
  updatedAt: Schema.NullOr(Schema.String),
  status: AddonRuntimeStatus,
});
export type AddonState = typeof AddonState.Type;

export const AddonEntry = Schema.Struct({
  manifest: AddonManifest,
  state: AddonState,
});
export type AddonEntry = typeof AddonEntry.Type;

export const AddonListResponse = Schema.Struct({
  addons: Schema.Array(AddonEntry),
});
export type AddonListResponse = typeof AddonListResponse.Type;

export const AddonSetEnabledRequest = Schema.Struct({
  id: AddonIdSchema,
  enabled: Schema.Boolean,
  source: Schema.optionalKey(Schema.Literals(["user", "migrated"])),
});
export type AddonSetEnabledRequest = typeof AddonSetEnabledRequest.Type;

export const AddonConfigResponse = Schema.Struct({
  id: AddonIdSchema,
  config: AddonConfig,
});
export type AddonConfigResponse = typeof AddonConfigResponse.Type;

export const AddonUpdateConfigRequest = Schema.Struct({
  id: AddonIdSchema,
  config: AddonConfig,
});
export type AddonUpdateConfigRequest = typeof AddonUpdateConfigRequest.Type;

/** Restarts an enabled add-on's connection now, instead of waiting for its retry backoff. */
export const AddonReconnectRequest = Schema.Struct({ id: AddonIdSchema });
export type AddonReconnectRequest = typeof AddonReconnectRequest.Type;

/** Config keys that look like credentials. Add-on config is non-secret; secrets go to secret storage. */
export const ADDON_SECRET_CONFIG_KEY_PATTERN =
  /(token|secret|password|passwd|api[-_]?key|cookie|credential|bearer|session|private[-_]?key)/i;

export const MATTER_ADDON_MANIFESTS: ReadonlyArray<AddonManifest> = [
  {
    id: "matter-bots",
    displayName: "Matter Bots",
    description:
      "Run persistent teammates on this environment with their own memory and automations.",
    icon: "bot",
    category: "bots",
    platformRequirements: { surfaces: ["desktop", "web", "mobile"] },
    dependencies: [],
    defaultEnabled: false,
    onboarding: {
      prompt: "Run Matter Bots on this environment?",
      enableLabel: "Enable Matter Bots",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-matter-bots",
    contributions: [
      "settings",
      "sidebar-section",
      "routes",
      "agent-tools",
      "bots-provider",
      "background-service",
    ],
    experimental: false,
  },
  {
    id: "matter-email",
    displayName: "Bot Email",
    description:
      "Give Matter Bots their own AgentMail inbox: mail arrives in the bot's chat, and nothing is sent without your approval.",
    icon: "mail",
    category: "bots",
    platformRequirements: { surfaces: ["desktop", "web", "mobile"] },
    dependencies: ["matter-bots"],
    defaultEnabled: false,
    onboarding: {
      prompt: "Give your Matter Bots their own email inboxes through AgentMail?",
      enableLabel: "Enable Bot Email",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-matter-email",
    contributions: ["settings", "routes", "agent-tools", "background-service", "network"],
    experimental: false,
  },
  {
    id: "matter-slack",
    displayName: "Bot Slack",
    description:
      "Talk to Matter Bots from Slack: mention the Slack app in a channel or DM it, and the bot answers in the thread or the DM.",
    icon: "message-square",
    category: "bots",
    platformRequirements: { surfaces: ["desktop", "web", "mobile"] },
    dependencies: ["matter-bots"],
    defaultEnabled: false,
    onboarding: {
      prompt: "Talk to your Matter Bots from Slack?",
      enableLabel: "Enable Bot Slack",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-matter-slack",
    contributions: ["settings", "routes", "agent-tools", "background-service", "network"],
    experimental: false,
  },
  {
    id: "matter-telegram",
    displayName: "Bot Telegram",
    description:
      "Talk to Matter Bots from Telegram: each bot connects its own bot token and answers only senders you allow.",
    icon: "send",
    category: "bots",
    platformRequirements: { surfaces: ["desktop", "web", "mobile"] },
    dependencies: ["matter-bots"],
    defaultEnabled: false,
    onboarding: {
      prompt: "Talk to your Matter Bots from Telegram?",
      enableLabel: "Enable Bot Telegram",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-matter-telegram",
    contributions: ["settings", "routes", "agent-tools", "background-service", "network"],
    experimental: false,
  },
  {
    id: "matter-discord",
    displayName: "Bot Discord",
    description:
      "Talk to Matter Bots from Discord: each bot connects its own bot token and answers only senders you allow.",
    icon: "message-circle",
    category: "bots",
    platformRequirements: { surfaces: ["desktop", "web", "mobile"] },
    dependencies: ["matter-bots"],
    defaultEnabled: false,
    onboarding: {
      prompt: "Talk to your Matter Bots from Discord?",
      enableLabel: "Enable Bot Discord",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-matter-discord",
    contributions: ["settings", "routes", "agent-tools", "background-service", "network"],
    experimental: false,
  },
  {
    id: "grok-bot",
    displayName: "Grok Bot",
    description: "Talk to your existing Grok Bot teammates from the Matter sidebar.",
    icon: "bot",
    category: "bots",
    platformRequirements: {
      surfaces: ["desktop", "web", "mobile"],
      hostOs: ["darwin"],
      requiresLocalApp: "Grok Bot",
    },
    dependencies: [],
    defaultEnabled: false,
    onboarding: {
      prompt:
        "Do you use Grok Bot and want to interact with your existing AI teammates from this application?",
      enableLabel: "Enable Grok Bot",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-grok-bot",
    contributions: ["settings", "sidebar-section", "routes", "network", "bots-provider"],
    experimental: true,
  },
  {
    id: "devin-bot",
    displayName: "Devin Bot",
    description: "Talk to your Devin Bots and answer what they need from the Matter sidebar.",
    icon: "bot",
    category: "bots",
    platformRequirements: {
      surfaces: ["desktop", "web", "mobile"],
      hostOs: ["darwin"],
      requiresLocalApp: "Devin",
    },
    dependencies: [],
    defaultEnabled: false,
    onboarding: {
      prompt:
        "Do you use Devin Bots and want to chat with them and answer their requests from this application?",
      enableLabel: "Enable Devin Bot",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-devin-bot",
    contributions: ["settings", "sidebar-section", "routes", "network", "bots-provider"],
    experimental: true,
  },
  {
    id: "voice-assistant",
    displayName: "Voice Assistant",
    description:
      "A hands-free assistant that can summarize threads, report progress and steer your agents.",
    icon: "mic",
    category: "assistant",
    platformRequirements: { surfaces: ["desktop", "web", "mobile"] },
    dependencies: [],
    defaultEnabled: false,
    onboarding: {
      prompt:
        "Would you like an integrated, hands-free AI assistant capable of interacting with your coding agents, conversations, and tasks?",
      enableLabel: "Enable Voice Assistant",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/voice#matter-voice-assistant",
    contributions: ["settings", "commands", "overlay", "microphone", "network"],
    experimental: false,
  },
  {
    id: "claude-cloud",
    displayName: "Claude Cloud",
    description:
      "Offload heavy work to Claude Cloud VMs on your Claude subscription, send follow-ups, and pull sessions back into local worktree threads.",
    icon: "cloud",
    category: "cloud",
    platformRequirements: { surfaces: ["desktop", "web", "mobile"] },
    dependencies: [],
    defaultEnabled: false,
    onboarding: {
      prompt:
        "Do you want to run heavy work such as test suites and large refactors on Claude Cloud with your claude.ai subscription, and let your agents offload it too?",
      enableLabel: "Enable Claude Cloud",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-claude-cloud",
    contributions: ["settings", "commands", "network", "agent-tools"],
    experimental: true,
  },
  {
    id: "aside",
    displayName: "Aside",
    description:
      "Your Aside browser chats in Matter: read them live, start new ones and send follow-ups from any device.",
    icon: "globe",
    category: "assistant",
    platformRequirements: {
      surfaces: ["desktop", "web", "mobile"],
      hostOs: ["darwin"],
      requiresLocalApp: "Aside",
    },
    dependencies: [],
    defaultEnabled: false,
    onboarding: {
      prompt:
        "Do you want your Aside browser chats in Matter, so you can run them from your phone too?",
      enableLabel: "Enable Aside",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-aside",
    contributions: ["settings", "commands", "network"],
    experimental: true,
  },
  {
    id: "matter-design",
    displayName: "Matter Design",
    description:
      "A design canvas beside your chats: agents draw layouts you can edit, comment on and export. Works best in the Mac app.",
    icon: "design",
    category: "design",
    platformRequirements: { surfaces: ["desktop", "web"] },
    dependencies: [],
    defaultEnabled: false,
    onboarding: {
      prompt:
        "Do you want a design canvas beside your chats, where agents draw layouts you can edit, comment on and export?",
      enableLabel: "Enable Matter Design",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-matter-design",
    // Network only for the optional Google Fonts catalog and files, cached in the state dir.
    contributions: ["settings", "sidebar-section", "routes", "commands", "network", "agent-tools"],
    experimental: false,
  },
  {
    id: "matter-phone",
    displayName: "Phone Calls",
    description:
      "Let agents and bots place phone calls for you, with your approval for every call.",
    icon: "phone",
    category: "assistant",
    platformRequirements: { surfaces: ["desktop", "web", "mobile"] },
    dependencies: [],
    defaultEnabled: false,
    onboarding: {
      prompt:
        "Do you want your agents to place phone calls for you, such as booking or support calls, after you approve each one?",
      enableLabel: "Enable Phone Calls",
      skipLabel: "Skip",
    },
    settingsRoute: "/settings/addons#addon-matter-phone",
    contributions: ["settings", "network", "agent-tools", "background-service"],
    experimental: true,
  },
];

/** Add-ons that aren't ready to offer to everyone. Settings → Labs can list them. */
export const MATTER_HELD_BACK_ADDON_IDS: ReadonlyArray<string> = [
  "grok-bot",
  "devin-bot",
  "aside",
  "matter-phone",
];

export function findAddonManifest(id: string): AddonManifest | undefined {
  return MATTER_ADDON_MANIFESTS.find((manifest) => manifest.id === id);
}

/** Whether an add-on can run on a host with this `process.platform`. */
export function isAddonSupportedOnHostOs(
  manifest: Pick<AddonManifest, "platformRequirements">,
  platform: string,
): boolean {
  return manifest.platformRequirements.hostOs?.some((os) => os === platform) ?? true;
}

/** Grok Bot's loopback debug port lives in its non-secret add-on config under this key. */
export const GROK_BOT_CDP_PORT_CONFIG_KEY = "cdpPort";
export const GROK_BOT_DEFAULT_CDP_PORT = 9222;

const isValidPort = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65_535;

const portFromConfig = (config: AddonConfig, key: string, fallback: number): number => {
  const raw = config[key];
  const port = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  return isValidPort(port) ? port : fallback;
};

export function grokBotCdpPortFromConfig(config: AddonConfig): number {
  return portFromConfig(config, GROK_BOT_CDP_PORT_CONFIG_KEY, GROK_BOT_DEFAULT_CDP_PORT);
}

/** The command a user runs to reopen Grok Bot with its debug port; Matter never runs it. */
export function grokBotLaunchCommand(port: number = GROK_BOT_DEFAULT_CDP_PORT): string {
  return `open -a "Grok Bot" --args --remote-debugging-port=${isValidPort(port) ? port : GROK_BOT_DEFAULT_CDP_PORT}`;
}

/** Devin's loopback debug port; its default differs from Grok Bot's so both apps can run at once. */
export const DEVIN_BOT_CDP_PORT_CONFIG_KEY = "cdpPort";
export const DEVIN_BOT_DEFAULT_CDP_PORT = 9223;

export function devinBotCdpPortFromConfig(config: AddonConfig): number {
  return portFromConfig(config, DEVIN_BOT_CDP_PORT_CONFIG_KEY, DEVIN_BOT_DEFAULT_CDP_PORT);
}

/** The command a user runs to reopen Devin with a loopback-only debug port; Matter never runs it. */
export function devinBotLaunchCommand(port: number = DEVIN_BOT_DEFAULT_CDP_PORT): string {
  const safePort = isValidPort(port) ? port : DEVIN_BOT_DEFAULT_CDP_PORT;
  return `open -a "Devin" --args --remote-debugging-port=${safePort} --remote-debugging-address=127.0.0.1`;
}
