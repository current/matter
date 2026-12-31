import { describe, expect, it } from "vite-plus/test";
import { mSource, type Msg } from "gt-react";

import {
  filterAvailableSettingsSearchItems,
  getSettingsSearchTargetScope,
  isSettingsSearchScopeAvailable,
  movedSettingsPath,
  searchSettings,
  SETTINGS_NAV_LABELS,
  SETTINGS_SECTION_LABELS,
  type SettingsSearchItem,
} from "./settingsSearch";
import { settingsPageSection } from "./matterSettingsSections";

const ITEMS: ReadonlyArray<SettingsSearchItem> = [
  {
    id: "word-wrap",
    title: "Word wrap",
    to: "/settings/general",
    searchTerms: ["long lines in code previews"],
  },
  {
    id: "network-access",
    title: "Network access",
    to: "/settings/access",
    searchTerms: ["remote pairing backend"],
  },
  {
    id: "providers",
    title: "Providers",
    to: "/settings/providers",
    searchTerms: ["claude codex agents"],
  },
  {
    id: "provider-updates",
    title: "Update checks",
    to: "/settings/general",
  },
  {
    id: "automatic-updates",
    title: "Automatic updates",
    to: "/settings/general",
  },
];

describe("searchSettings", () => {
  it("keeps saved General links pointed at their new pages", () => {
    for (const [hash, page] of [
      ["matter-island", "notifications"],
      ["in-app-notifications", "notifications"],
      ["navigation-entries", "sidebar"],
      ["delete-confirmation", "confirmations"],
    ] as const) {
      expect(movedSettingsPath("/settings/general", hash)).toBe(`/settings/${page}`);
    }
    expect(movedSettingsPath("/settings/general", "language")).toBeNull();
  });

  it("matches titles, sections, and remembered setting details", () => {
    expect(searchSettings("word", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    expect(searchSettings("network", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("sharing", ITEMS).map((item) => item.id)).toEqual(["network-access"]);
    expect(searchSettings("claude", ITEMS).map((item) => item.id)).toEqual(["providers"]);
    expect(searchSettings("long lines", ITEMS).map((item) => item.id)).toEqual(["word-wrap"]);
    const spanish = (message: string | Msg) =>
      message === "Word wrap" ? "Ajuste de línea" : mSource(message);
    expect(searchSettings("ajuste", ITEMS, spanish).map((item) => item.id)).toEqual(["word-wrap"]);
    const sourceControlItems: ReadonlyArray<SettingsSearchItem> = [
      { id: "commit-style", title: "Commit style", to: "/settings/source-control" },
    ];
    for (const [section, nav] of [
      ["Versionshantering och ärenden", "Versioner och ärenden"],
      ["Page title", "Navigation: localized suffix"],
    ] as const) {
      const translate = (message: string | Msg) =>
        message === SETTINGS_NAV_LABELS["/settings/source-control"]
          ? nav
          : message === SETTINGS_SECTION_LABELS["/settings/source-control"]
            ? section
            : mSource(message);
      for (const query of [section, nav]) {
        expect(
          searchSettings(query, sourceControlItems, translate).map((item) => item.id),
          query,
        ).toEqual(["commit-style"]);
      }
    }
    for (const query of ["fallback", "fallback agent", "fallback model"]) {
      expect(searchSettings(query)[0]).toMatchObject({
        id: "fallback-model",
        to: "/settings/threads",
        scope: "environment-defaults",
      });
    }
  });

<<<<<<< refs/up/ours
  it("puts every page behind one of the sidebar's sections", () => {
    const sections = settingsNavGroups().flatMap((group) => group.paths);
    for (const path of Object.keys(SETTINGS_NAV_LABELS) as Array<
      keyof typeof SETTINGS_NAV_LABELS
    >) {
      expect(sections, path).toContain(settingsPageSection(path));
    }
  });

  it("keeps saved links to moved rows working", () => {
    for (const [from, hash, page] of [
      ["general", "color-scheme", "appearance"],
      ["threads", "auto-resume-limited-threads", "usage-limits"],
      ["threads", "new-projects", "projects"],
      ["providers", "usage-providers", "usage-limits"],
      ["sidebar", "usage-limits-show-used", "usage-limits"],
      ["appearance", "matter-usage-meters", "usage-limits"],
      ["appearance", "matter-timeline-subagents", "sidebar"],
    ] as const) {
      expect(movedSettingsPath(`/settings/${from}`, hash), hash).toBe(`/settings/${page}`);
    }
  });

  it("shows the Tools page in search only when an environment has the Labs MCP gateway on", () => {
    for (const enabled of [false, true]) {
      const searchPaths = searchSettings(
        "mcp",
        filterAvailableSettingsSearchItems({
          hasCloudPublicConfig: false,
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hasMcpGatewayEnvironment: enabled,
        }),
      ).map((item) => item.to);
      expect(searchPaths.includes("/settings/tools")).toBe(enabled);
    }
  });

||||||| refs/up/base
  it("shows the Tools page in nav and search only when an environment has the Labs MCP gateway on", () => {
    for (const enabled of [false, true]) {
      const navPaths = settingsNavGroups(false, enabled).flatMap((group) => group.paths);
      const searchPaths = searchSettings(
        "mcp",
        filterAvailableSettingsSearchItems({
          hasCloudPublicConfig: false,
          hasEnvironment: true,
          hasProviderSettingsEnvironment: true,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hasMcpGatewayEnvironment: enabled,
        }),
      ).map((item) => item.to);
      expect(navPaths.includes("/settings/tools")).toBe(enabled);
      expect(searchPaths.includes("/settings/tools")).toBe(enabled);
    }
  });

=======
>>>>>>> refs/up/theirs
  it("finds settings by the section heading they sit under", () => {
    const ids = (query: string) => searchSettings(query).map((item) => item.id);
    expect(ids("creation")).toEqual(
      expect.arrayContaining([
        "storage-worktrees-location",
        "worktree-submodules",
        "start-from-origin",
      ]),
    );
    expect(ids("confirmations")).toEqual(
      expect.arrayContaining(["unpin-confirmation", "terminal-close-confirmation"]),
    );
    expect(ids("display")).toEqual(
      expect.arrayContaining(["usage-limits-show-used", "language", "time-format"]),
    );
    expect(ids("updates")).toEqual(
      expect.arrayContaining(["provider-update-checks", "continue-threads-after-server-update"]),
    );
    const german = (message: string | Msg) =>
      mSource(message) === "Background activity" ? "Hintergrundaktivität" : mSource(message);
    for (const query of ["Background activity", "Hintergrundaktivität"]) {
      expect(searchSettings(query, undefined, german).map((item) => item.id)).toEqual([
        "background-activity",
        "keep-awake-while-agents-work",
        "git-fetch-interval",
      ]);
    }
    expect(ids("microphone shortcut")).toContain("dictation-shortcut-mode");
    expect(ids("recognition")).toEqual(
      expect.arrayContaining([
        "speech-translate-to-english",
        "speech-silence-filtering",
        "remove-filler-words",
        "speech-streaming",
        "speech-hardware",
      ]),
    );
    expect(ids("opening threads")).toEqual(["open-threads-at-last-user-message"]);
    expect(ids("checkouts")).toContain("project-overview");
    expect(ids("browsing")).toEqual(
      expect.arrayContaining([
        "browser-profiles",
        "browser-default-profile",
        "browser-link-target",
        "browser-auto-show-floating-preview",
        "browser-search-engine",
        "browser-default-viewport",
        "browser-default-zoom",
        "browser-default-appearance",
      ]),
    );
  });

  it("matches query words across fields and ranks the strongest result first", () => {
    expect(searchSettings("pairing remote", ITEMS).map((item) => item.id)).toEqual([
      "network-access",
    ]);
    expect(
      searchSettings("remote pairing")
        .slice(0, 2)
        .map((item) => item.id),
    ).toEqual(["network-access", "connections-environment"]);
  });

  it("hides settings whose controls are unavailable", () => {
    const available = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: false,
      hasEnvironment: false,
      hasProviderSettingsEnvironment: false,
      canManageLocalBackend: false,
      isWslSettingsRowVisible: false,
      hasThreadAutoSettlement: false,
    });

    const gatedIds = new Set<string>([
      "follow-change-request-templates",
      "git-fetch-interval",
      "network-access",
      "publish-agent-activity",
      "provider-health-check-interval",
      "source-control-writer-model",
      "review-guide-model",
      "review-guide-instructions",
      "source-control-writing-style",
      "t3-connect",
      "hold-webhooks-while-offline",
      "tailscale-https",
      "wsl-backend",
      "auto-settle-inactive-threads",
      "auto-settle-merged-threads",
      "days-before-auto-settle",
      "linked-environments",
<<<<<<< refs/up/ours
||||||| refs/up/base
      "agent-feedback",
=======
      "agent-feedback",
      "fold-background-updates",
>>>>>>> refs/up/theirs
    ]);
    expect(available.map((item) => item.id).filter((id) => gatedIds.has(id))).toEqual([]);
  });

  it("finds keybinding commands by label, command id, and default key", () => {
    expect(searchSettings("toggle sidebar")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("sidebar.toggle")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("mod+b")[0]?.id).toBe("keybinding-sidebar.toggle");
    expect(searchSettings("copy link")[0]).toMatchObject({
      id: "keybinding-thread.copyReference",
      to: "/settings/keybindings",
    });
  });

  it("opens Labs search results under All environments", () => {
    const labsItems = filterAvailableSettingsSearchItems({
      hasCloudPublicConfig: true,
      hasEnvironment: true,
      hasProviderSettingsEnvironment: true,
      canManageLocalBackend: true,
      isWslSettingsRowVisible: true,
      hasThreadAutoSettlement: true,
      hasPrimaryEnvironment: true,
      managedTunnelActive: true,
      hasPeerLinkHost: true,
      hasFastWorktreeCheckoutEnvironment: true,
      hasAgentFeedbackEnvironment: true,
      hasTextGeneratorsEnvironment: true,
      hasSecretProvidersEnvironment: true,
    }).filter((item) => item.to === "/settings/labs");

    const blockedInAllScope = labsItems
      .filter(
        (item) =>
          !isSettingsSearchScopeAvailable(getSettingsSearchTargetScope(item.id)!.scope, "all"),
      )
      .map((item) => item.id);

    expect(blockedInAllScope).toEqual([]);
  });

  it("follows settings that left Labs and lists its hidden one only while shown", () => {
    expect(movedSettingsPath("/settings/labs", "boring-sidebar")).toBe("/settings/general");
    expect(movedSettingsPath("/settings/labs", "worktree-fast-checkout")).toBe(
      "/settings/worktrees",
    );
    expect(movedSettingsPath("/settings/labs", "")).toBeNull();
    expect(movedSettingsPath("/settings/labs", "guest-links")).toBeNull();

    const found = (hiddenSettingsVisible: boolean) =>
      searchSettings(
        "fold background updates",
        filterAvailableSettingsSearchItems({
          hasCloudPublicConfig: false,
          hasEnvironment: false,
          hasProviderSettingsEnvironment: false,
          canManageLocalBackend: false,
          isWslSettingsRowVisible: false,
          hasThreadAutoSettlement: false,
          hiddenSettingsVisible,
        }),
      ).map((item) => item.id);
    expect(found(false)).toEqual([]);
    expect(found(true)).toEqual(["fold-background-updates"]);
  });

  it("opens commit and pull request writing targets from project and checkout scopes", () => {
    for (const id of ["source-control-writing-style", "follow-change-request-templates"]) {
      const scope = getSettingsSearchTargetScope(id)!.scope;
      expect(isSettingsSearchScopeAvailable(scope, "project")).toBe(true);
      expect(isSettingsSearchScopeAvailable(scope, "checkout")).toBe(true);
    }
  });

  it("finds Matter Voice Assistant, Gmail, side answers, and panel animation rows", () => {
    for (const [query, expectedId] of [
      ["elevenlabs api key", "matter-voice-elevenlabs-key"],
      ["deepgram api key", "matter-voice-deepgram-key"],
      ["voice speed", "matter-voice-elevenlabs-speed"],
      ["gmail", "matter-addons"],
      ["artifact custom domain", "matter-artifact-custom-domain"],
      ["animate panels", "matter-panel-animations"],
      ["while claude works", "matter-claude-side-answers"],
      ["completed replies", "matter-decision-inbox-prose"],
    ] as const) {
      expect(
        searchSettings(query).some((item) => item.id === expectedId),
        `${query} -> ${expectedId}`,
      ).toBe(true);
    }
    for (const desktopId of [
      "matter-island-enabled",
      "matter-island-shortcut",
      "matter-island-notifications",
      "matter-global-voice-shortcut",
      "matter-global-voice-target",
    ] as const) {
      expect(getSettingsSearchTargetScope(desktopId)).not.toBeNull();
    }
  });

  it("names every settings row of Matter's own from its search entry", () => {
    const sources = import.meta.glob<string>(
      [
        "./*Matter*.tsx",
        "./*.matter.tsx",
        "../../island/IslandSettingsSection.tsx",
        "!./*.test.tsx",
      ],
      { eager: true, import: "default", query: "?raw" },
    );
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    // A row with a title typed in place never reached search; use useSearchableSetting(id) instead.
    const unsearchable = Object.entries(sources).flatMap(([file, source]) =>
      [...source.matchAll(/<SettingsRow\s+title=\{(?:gt`|<T>)([^`<]+)/g)].map(
        (row) => `${file}: ${row[1]}`,
      ),
    );
    expect(unsearchable).toEqual([]);
  });

  it("answers the words people type", () => {
    for (const [query, id] of [
      ["accent color", "theme"],
      ["reduce motion", "matter-panel-animations"],
      ["pay per use", "matter-multi-provider-delegation"],
      ["gemini", "providers"],
      ["skip code blocks", "read-aloud"],
      ["custom voice id", "matter-voice-custom-id"],
    ] as const)
      expect(
        searchSettings(query).map((item) => item.id),
        query,
      ).toContain(id);
    // Not ElevenLabs, whose name only contains the page's.
    expect(searchSettings("labs")[0]?.to).toBe("/settings/labs");
  });
});
