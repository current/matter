// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  gtHashCatalogEntry,
  matterDesktopCopyPlugin,
  matterRebrandPlugin,
  matterServerCopyPlugin,
  rebrandCatalogText,
  rebrandCopy,
  rebrandServerSource,
  rebrandSource,
  rebrandTerminologyText,
  rewriteMessageTemplates,
} from "./rebrand";
import { CHAT_WORDING } from "./chatTerms";
import { OTHER_ENVIRONMENT, rebrandMachineServerText } from "./machineCopy";
import { isSearchTerms, machineTerms, translateMachineTerms } from "./machineTerms";
import { rebrandTimelineServerText } from "../packages/client-runtime/src/matter/timelineServerText";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "translations" || entry.name === "dist") {
        continue;
      }
      results.push(...walkSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function messageTemplateText(code: string, file: string, word: RegExp): string[] {
  const texts: string[] = [];
  if (!word.test(code)) return texts;
  rewriteMessageTemplates(code, file, (text) => {
    if (word.test(text)) texts.push(text);
    return text;
  });
  return texts;
}

/** Every literal piece of a catalog message, plural branches included, never a value's name. */
function messageTexts(node: unknown): string[] {
  if (typeof node === "string") return [node];
  if (Array.isArray(node)) {
    return node.flatMap((item) => {
      if (!Array.isArray(item)) return messageTexts(item);
      const [, kind, branches] = item as unknown[];
      return typeof kind === "string"
        ? Object.values(branches as object).flatMap(messageTexts)
        : [];
    });
  }
  if (typeof node !== "object" || node === null || "v" in node) return [];
  const { c, d } = node as { c?: unknown; d?: { b?: object } };
  return [...messageTexts(c), ...Object.values(d?.b ?? {}).flatMap(messageTexts)];
}

const OLD_WORDS = [
  ["de", /umgebung/i],
  ["es", /entorno/i],
  ["fr", /environnement/i],
  ["ja", /環境/],
  ["ko", /환경/],
  ["pl", /środowisk/i],
  ["pt-BR", /ambiente/i],
  ["ru", /окружени/i],
  ["sv", /miljö/i],
  ["zh", /环境/],
] as const;
/** The same word where English keeps "environment": variables, and an executable's own. */
const OTHER_SENSES =
  /Umgebungsvariable\p{L}*|Argumente und Umgebung|variables? de entorno|argumentos y su entorno|variables? d’environnement|arguments et son environnement|環境変数|引数と環境|환경\s*변수|인수와 환경|zmienn\p{L}* środowiskow\p{L}*|argumenty i środowisko|variáve(?:l|is) de ambiente|argumentos e o ambiente|переменн\p{L}* окружения|аргументы и окружение|miljövariab\p{L}*|argument och miljö|环境变量|参数和环境/giu;

describe("Wrapped", () => {
  it("is always Matter Wrapped, in every place upstream names it", () => {
    expect(rebrandCopy("Open Wrapped 2026")).toBe("Open Matter Wrapped 2026");
    expect(rebrandCopy("Open your T3 Code Wrapped 2026")).toBe("Open your Matter Wrapped 2026");
    expect(rebrandCopy(rebrandCopy("Wrapped 2026"))).toBe("Matter Wrapped 2026");
    expect(rebrandCatalogText("Dein T3 Code Wrapped 2026 öffnen")).toBe(
      "Dein Matter Wrapped 2026 öffnen",
    );
  });
});

describe("matter/rebrand", () => {
  it("rewrites before GT's compiler, whose transform is ordered pre and hashes message templates", () => {
    const plugin = matterRebrandPlugin();
    // Vite runs every order: "pre" transform before unordered ones, whatever `enforce` says.
    expect(plugin.enforce).toBe("pre");
    expect(plugin.transform).toMatchObject({ order: "pre" });
  });

  it("rebrands product and project file names without breaking ids or GitHub App name", () => {
    expect(rebrandCopy("Open T3 Code and T3 Connect")).toBe("Open Matter and Matter Connect");
    expect(rebrandCopy("T3 CONNECT")).toBe("MATTER CONNECT");
    expect(rebrandCopy("Install T3 Code for GitHub")).toBe("Install T3 Code for GitHub");
    expect(rebrandCopy("Link T3 Chat Pro")).toBe("Link Matter Chat Pro");
    expect(rebrandCopy("Open T3 Account to sign in to your T3 account")).toBe(
      "Open Matter Account to sign in to your Matter account",
    );
    expect(rebrandCopy("Send this report to the T3 team?")).toBe(
      "Send this report to the Matter team?",
    );
    expect(rebrandCopy("Use at your own risk. T3 Tools’ liability is limited.")).toBe(
      "Use at your own risk. Matter’s liability is limited.",
    );
    expect(rebrandCopy("Open pages in T3's browser and T3’s home directory")).toBe(
      "Open pages in Matter's browser and Matter’s home directory",
    );
    expect(rebrandCopy("Open T3 to refresh; Tap to connect in T3; Start T3 to finish")).toBe(
      "Open Matter to refresh; Tap to connect in Matter; Start Matter to finish",
    );
    expect(rebrandCopy("You confirm the link on t3.chat. https://t3.chat/settings")).toBe(
      "You confirm the link on Matter Chat. https://t3.chat/settings",
    );
    expect(rebrandCopy("[T3: While you were busy]")).toBe("[Matter: While you were busy]");
    expect(rebrandCopy("Listing T3 threads and Reading a T3 thread")).toBe(
      "Listing Matter threads and Reading a Matter thread",
    );
    expect(
      rebrandCopy(
        "Use T3 desktop, T3 server, T3 Server, T3 home, T3 process, T3 tool, T3 tools, T3 feedback, T3 environment, T3 runtime, T3 backend, T3 worktree, T3 relay, T3 capability",
      ),
    ).toBe(
      "Use Matter desktop, Matter server, Matter Server, Matter home, Matter process, Matter tool, Matter tools, Matter feedback, Matter environment, Matter runtime, Matter backend, Matter worktree, Matter relay, Matter capability",
    );
    expect(rebrandCopy("https://poke.com/integrations/new?name=T3%20Code&url=x")).toBe(
      "https://poke.com/integrations/new?name=Matter&url=x",
    );
    expect(rebrandCopy("T3 requests zero data retention; T3 could not ask")).toBe(
      "Matter requests zero data retention; Matter could not ask",
    );
    expect(rebrandCopy('Read t3.json and label: "t3.json"')).toBe(
      'Read matter.json and label: "matter.json"',
    );
    expect(rebrandCopy('const id = "t3.json";')).toBe('const id = "t3.json";');
    expect(rebrandCopy("T3-Mode-Limit and T3.workflow and @t3tools/contracts")).toBe(
      "T3-Mode-Limit and T3.workflow and @t3tools/contracts",
    );
    expect(
      rebrandCopy("https://github.com/pingdotgg/t3code/blob/main/docs/user/workflows.md"),
    ).toBe("https://github.com/current/matter/blob/main/docs/user/workflows.md");
    expect(rebrandCopy("https://t3.codes/docs/custom-frontends")).toBe(
      "https://github.com/current/matter/blob/main/docs/user/custom-frontends.md",
    );
    expect(rebrandCopy("https://t3.codes/terms-of-service#liability")).toBe(
      "https://github.com/current/matter/blob/main/LICENSE",
    );
    // `npx t3` and the t3.codes installers fetch T3 Code, not Matter.
    expect(rebrandCopy("npx t3 triage, npx t3@${target.version} pair")).toBe("t3 triage, t3 pair");
    expect(rebrandCopy("Use \\`npx t3@latest\\` if \\`t3\\` is missing or outdated")).toBe(
      "Use the \\`t3\\` that comes with Matter",
    );
    expect(rebrandCopy("https://t3.codes/schema/t3.json and https://app.t3.codes")).toBe(
      "https://t3.codes/schema/t3.json and https://app.t3.codes",
    );
  });

  it("rebrands file-specific client previews, theme label, and widget placeholders", () => {
    const themePalettes = rebrandSource(
      'export const T3_CHAT_THEME = { id: "t3-chat", label: "T3 Chat" };',
      "/repo/packages/shared/src/themePalettes.ts",
    );
    expect(themePalettes).toContain('id: "t3-chat"');
    expect(themePalettes).toContain('label: "Rose"');

    const machineLoad = rebrandSource(
      '<span className="shrink-0 text-3xs text-muted-foreground">T3</span>',
      "/repo/apps/web/src/components/chat/ThreadDetailsMachineLoad.tsx",
    );
    expect(machineLoad).toContain(">Matter</span>");

    const fontPreview = rebrandSource(
      '"\\x1b[1;32m→\\x1b[0m \\x1b[1;36mt3code\\x1b[0m "',
      "/repo/apps/web/src/components/settings/SettingsFontPreviews.tsx",
    );
    expect(fontPreview).toContain("\\x1b[1;36mmatter\\x1b[0m");

    const previewThreads = rebrandSource(
      'project("preview-project-app", "t3code", "T3", "blue")',
      "/repo/packages/client-runtime/src/threadRowPreviewThreads.ts",
    );
    expect(previewThreads).toBe('project("preview-project-app", "matter", "M", "blue")');

    const widgetSnapshot = rebrandSource(
      'refresh: resolve(msg`Open ${{ app: "T3" }} to refresh`),',
      "/repo/apps/mobile/src/widgets/subscriptionUsageSnapshot.ts",
    );
    expect(widgetSnapshot).toContain('app: "Matter"');
  });

  it("chain-renames thread archive to hide and settle to archive", () => {
    expect(rebrandTerminologyText("Settle thread")).toBe("Archive thread");
    expect(rebrandTerminologyText("Un-settle thread")).toBe("Unarchive thread");
    expect(rebrandTerminologyText("Un-settling...")).toBe("Unarchiving...");
    expect(rebrandTerminologyText("Auto-settle behavior")).toBe("Auto-archive behavior");
    expect(rebrandTerminologyText("Settled")).toBe("Archived");
    expect(rebrandTerminologyText("Thread: Settle")).toBe("Thread: Archive");
    expect(rebrandTerminologyText("Run in the thread's worktree when the thread settles")).toBe(
      "Run in the thread's worktree when the thread is archived",
    );
    expect(
      rebrandTerminologyText(
        "Remove worktrees this many days after their thread settles. Set 0 days to remove them at the next cleanup.",
      ),
    ).toBe(
      "Remove worktrees this many days after their thread is archived. Set 0 days to remove them at the next cleanup.",
    );
    expect(
      rebrandTerminologyText(
        "{count, plural, one {{settled}/{count} agent} other {{settled}/{count} agents}}",
      ),
    ).toBe("{count, plural, one {{settled}/{count} agent} other {{settled}/{count} agents}}");
    expect(
      rebrandTerminologyText(
        "disk storage automatic delete deleted archived threads old inactive merged settled unchanged worktrees retention days project inherit off custom",
      ),
    ).toBe(
      "disk storage automatic delete deleted hidden threads old inactive merged archived unchanged worktrees retention days project inherit off custom",
    );

    expect(rebrandTerminologyText("Archive thread")).toBe("Hide thread");
    expect(rebrandTerminologyText("Archived threads")).toBe("Hidden threads");
    expect(rebrandTerminologyText("Unarchive")).toBe("Unhide");
    expect(rebrandTerminologyText("Archive confirmation")).toBe("Hide confirmation");
    expect(rebrandTerminologyText("Confirm thread archiving")).toBe("Confirm thread hiding");
    expect(rebrandTerminologyText("Archive", { isSettingsNavTitle: true })).toBe("Hidden");
    expect(rebrandTerminologyText("Failed to archive project")).toBe("Failed to archive project");
    expect(rebrandTerminologyText("Failed to unarchive project")).toBe(
      "Failed to unarchive project",
    );
  });

  it("calls scheduled tasks and bot routines automations, and leaves board tasks alone", () => {
    expect(rebrandTerminologyText("Scheduled Tasks")).toBe("Automations");
    expect(rebrandTerminologyText("Open a scheduled task form first.")).toBe(
      "Open an automation form first.",
    );
    expect(rebrandTerminologyText("Supported providers approve routine actions")).toBe(
      "Supported providers approve routine actions",
    );
    const editor = `<T>New task</T>; gt\`Delete task\`; gt\`This routine changed.\``;
    expect(
      rebrandSource(editor, "/repo/apps/web/src/components/settings/ScheduledTasksSettings.tsx"),
    ).toBe(`<T>New automation</T>; gt\`Delete automation\`; gt\`This automation changed.\``);
    expect(rebrandSource(editor, "/repo/apps/web/src/components/tasks/TasksPage.tsx")).toBe(
      `<T>New task</T>; gt\`Delete task\`; gt\`This automation changed.\``,
    );
  });

  it("gives a renamed message a translation that uses the new word", () => {
    const translations = NodePath.join(REPO_ROOT, "apps/web/src/i18n/translations");
    const translated = (catalog: Record<string, unknown>, source: string) =>
      catalog[gtHashCatalogEntry({ source, dataFormat: "MESSAGE_TREE" })];
    for (const [locale, word] of [
      ["de", "Automatisierungen"],
      ["ru", "Автоматизации"],
      ["ja", "自動化"],
    ] as const) {
      const file = NodePath.join(translations, `${locale}.json`);
      const catalog = JSON.parse(rebrandSource(NodeFS.readFileSync(file, "utf8"), file));
      expect(translated(catalog, "Automations")).toBe(word);
      const isNew = translated(catalog, "New automation");
      expect(isNew).toBeTypeOf("string");
      expect(isNew).not.toMatch(/Aufgabe|задач|タスク/);
    }
  });

  it("calls upstream's environments machines, and leaves the word's other senses alone", () => {
    const shown = (text: string) => rebrandTerminologyText(rebrandCopy(text));
    for (const [upstream, matter] of [
      ["Add an environment before creating a task.", "Add a machine before creating a task."],
      ["This environment is not connected.", "This machine is not connected."],
      ["Choose a project in this environment.", "Choose a project on this machine."],
      [
        "Update this provider on the environment's machine.",
        "Update this provider on the machine.",
      ],
      ["Switch it on again in Environments.", "Switch it on again in Machines."],
      ["Environment variables override these settings.", undefined],
      ["Remove CURSOR_API_KEY from this provider's environment.", undefined],
      ["Hello {environment}", undefined],
      ["Turn off local environment?", "Turn off agents on this machine?"],
    ] as const) {
      expect(shown(upstream)).toBe(matter ?? upstream);
    }
    const source = `const environment = env.environment; gt({ context: "environment name" })\`On \${{ environment }}, an environment\`;`;
    expect(rebrandSource(source, "/repo/apps/web/src/components/Any.tsx")).toBe(
      `const environment = env.environment; gt({ context: "environment name" })\`On \${{ environment }}, a machine\`;`,
    );
    expect(
      rebrandMachineServerText(
        "The linked environment refused it. conda environment base: an environment variable is unset in this environment.",
      ),
    ).toBe(
      "The linked machine refused it. conda environment base: an environment variable is unset on this machine.",
    );
    for (const [server, shown] of [
      [
        "Install it in this environment's provider settings.",
        "Install it in this machine's provider settings.",
      ],
      [
        "Run `claude auth login` on this environment's machine.",
        "Run `claude auth login` on this machine.",
      ],
      ["The environment refused this operation (x).", "The machine refused this operation (x)."],
      ["error: the environment is externally managed", undefined],
    ] as const) {
      expect(rebrandMachineServerText(server)).toBe(shown ?? server);
    }
  });

  it.each(["web", "mobile", "desktop"])(
    "shows no message in the %s catalog that still says environment for a machine",
    (app) => {
      const translations = NodePath.join(REPO_ROOT, `apps/${app}/src/i18n/translations`);
      const english = Object.entries(
        JSON.parse(NodeFS.readFileSync(NodePath.join(translations, "en.json"), "utf8")),
      );
      // A new upstream sentence lands here with its key: give machineCopy.ts a rule, or
      // machineTerms.ts its own wording.
      const left = (text: string) =>
        /(?<!\{)\benvironments?\b(?!\})/i.test(
          rebrandTerminologyText(rebrandCopy(text)).replace(OTHER_ENVIRONMENT, ""),
        ) && !isSearchTerms(text);
      const renamed: string[] = [];
      const leftovers = english.flatMap(([key, message]) => {
        const texts = messageTexts(message);
        if (texts.some((text) => machineTerms(rebrandCopy(text)) !== null)) renamed.push(key);
        return texts.filter(left).map((text) => `${key}: ${text}`);
      });
      expect(leftovers).toEqual([]);
      expect(renamed.length).toBeGreaterThan(0);

      for (const [locale, word] of OLD_WORDS) {
        const file = NodePath.join(translations, `${locale}.json`);
        if (!NodeFS.existsSync(file)) continue;
        const catalog = JSON.parse(NodeFS.readFileSync(file, "utf8")) as Record<string, unknown>;
        const stale = renamed.flatMap((key) =>
          messageTexts(catalog[key])
            .map((text) => translateMachineTerms(locale, text))
            .filter((text) => word.test(text.replace(OTHER_SENSES, "")))
            .map((text) => `${locale} ${key}: ${text}`),
        );
        expect(stale).toEqual([]);
      }
    },
  );

  it("translates a renamed message across the values in it", () => {
    const translations = NodePath.join(REPO_ROOT, "apps/web/src/i18n/translations");
    const translated = (locale: string, source: unknown) => {
      const file = NodePath.join(translations, `${locale}.json`);
      const catalog = JSON.parse(rebrandSource(NodeFS.readFileSync(file, "utf8"), file));
      return catalog[gtHashCatalogEntry({ source, dataFormat: "MESSAGE_TREE" })];
    };
    const notConnected = ["Machine ", ["environmentId"], " is not connected."];
    expect(translated("es", notConnected)).toEqual([
      "La máquina ",
      ["environmentId"],
      " no está conectada.",
    ]);
    expect(translated("ru", notConnected)).toEqual([
      "Компьютер ",
      ["environmentId"],
      " не подключён.",
    ]);
    expect(translated("de", "Turn off agents on this machine?")).toBe(
      "Agenten auf diesem Rechner ausschalten?",
    );
  });

  it("keeps the translations of the sheets that say chat on the phone", () => {
    const file = NodePath.join(REPO_ROOT, "apps/mobile/src/i18n/translations/de.json");
    const catalog = JSON.parse(rebrandSource(NodeFS.readFileSync(file, "utf8"), file));
    for (const { en, translations } of Object.values(CHAT_WORDING)) {
      const shown = (["MESSAGE_TREE", "JSX"] as const).map(
        (dataFormat) => catalog[gtHashCatalogEntry({ source: en, dataFormat })],
      );
      expect(shown).toContain(translations!.de);
    }
  });

  it("words Matter Connect for people, also where JSX wraps a sentence", () => {
    const source = (path: string) => {
      const file = NodePath.join(REPO_ROOT, "apps/web/src", path);
      const code = NodeFS.readFileSync(file, "utf8");
      const shown = rebrandSource(code, file);
      expect(shown.split("\n")).toHaveLength(code.split("\n").length);
      return shown.replace(/\s+/g, " ");
    };
    const linking = source("../../../packages/client-runtime/src/cloudLink.ts");
    expect(linking).not.toMatch(/relay client[^"]*\."/i);
    const remove = source("components/clerk/RemoveT3ConnectEnvironmentDialog.tsx");
    expect(remove).toContain("keeps its place there. Remove it in");
    expect(remove).not.toMatch(/Deregister|host space/);
    const account = source("components/clerk/T3ConnectUserProfilePage.tsx");
    expect(account).toContain("Your other devices can no longer reach it through Matter Connect.");
    expect(account).not.toMatch(/managed tunnel|host space/i);
    const access = source("components/settings/ConnectionsSettings.tsx");
    expect(access).not.toMatch(/\b(?:this|your) computer/i);

    const empty = source("components/HostedEmptyState.tsx");
    expect(empty).toContain("<T>No machine connected</T>");
    const file = NodePath.join(REPO_ROOT, "apps/web/src/i18n/translations/fr.json");
    const french = JSON.parse(rebrandSource(NodeFS.readFileSync(file, "utf8"), file));
    const off = gtHashCatalogEntry({ source: "This machine is off", dataFormat: "JSX" });
    expect(french[off]).toBe("Cette machine est éteinte");
  });

  it("rewords upstream copy that reads badly, with its translations", () => {
    const shown = (text: string) => rebrandTerminologyText(rebrandCopy(text));
    expect(shown('Delete thread "this thread"?')).toBe("Delete this thread?");
    expect(shown('Unpin thread "this thread"?')).toBe("Unpin this thread?");
    expect(shown(" settled hidden)")).toBe(" archived)");
    const file = NodePath.join(REPO_ROOT, "apps/web/src/i18n/translations/de.json");
    const catalog = JSON.parse(rebrandSource(NodeFS.readFileSync(file, "utf8"), file));
    for (const source of [
      "Delete this thread?",
      "Unpin this thread?",
      "This prompt had hidden characters and may be malicious",
    ]) {
      expect(catalog[gtHashCatalogEntry({ source, dataFormat: "MESSAGE_TREE" })]).toBeTypeOf(
        "string",
      );
    }
  });

  it("rewrites source copy without touching identifiers, keys, routes, ZIP copy, or project archive copy", () => {
    const undoNotice = rebrandSource(
      `const SHORT_SUMMARY = {
  Settled: msg("{count, plural, =1 {Settled,} other {Settled {count},}}"),
  Archived: msg("{count, plural, =1 {Archived,} other {Archived {count},}}"),
};`,
      "/repo/apps/web/src/components/sidebar/SidebarThreadUndoNotice.tsx",
    );
    expect(undoNotice).toContain(
      'Settled: msg("{count, plural, =1 {Archived,} other {Archived {count},}}")',
    );
    expect(undoNotice).toContain(
      'Archived: msg("{count, plural, =1 {Hidden,} other {Hidden {count},}}")',
    );

    const settingsNav = rebrandSource(
      `const LABELS = {\n  "/settings/archived": msg("Archive"),\n};`,
      "/repo/apps/web/src/components/settings/settingsSearch.ts",
    );
    expect(settingsNav).toContain('"/settings/archived": msg("Hidden")');
    expect(
      rebrandSource(
        `title: m(msg("Archive")),`,
        "/repo/apps/mobile-nitro/src/features/settings/SettingsScreen.tsx",
      ),
    ).toBe(`title: m(msg("Hidden")),`);
    expect(rebrandTerminologyText("Loading archive...")).toBe("Loading hidden threads...");

    const archivedPanel = rebrandSource(
      `<T>\n  Archived <RelativeTime timestamp={thread.archivedAt ?? thread.createdAt} />\n  {" · Created "}\n  <RelativeTime timestamp={thread.createdAt} />\n</T>`,
      "/repo/apps/web/src/components/settings/ArchivedThreadsPanel.tsx",
    );
    expect(archivedPanel).toContain("Hidden <RelativeTime timestamp={thread.archivedAt");

    const projectSettings = rebrandSource(
      `gt({ context: "verb, archives a project" })\`Archive\`; gt\`Unarchive\`;`,
      "/repo/apps/web/src/components/settings/ProjectSettingsPanel.tsx",
    );
    expect(projectSettings).toBe(
      `gt({ context: "verb, archives a project" })\`Archive\`; gt\`Unarchive\`;`,
    );

    const projectState = rebrandSource(
      `gt({ context: "project state" })\`Archived\``,
      "/repo/apps/web/src/components/settings/SettingsScopeNotice.tsx",
    );
    expect(projectState).toBe(`gt({ context: "project state" })\`Archived\``);

    const zipViewer = rebrandSource(
      `gt\`Archive contents\`; gt\`Back to archive\`; msg("Archive");`,
      "/repo/apps/web/src/components/files/BinaryViewer.tsx",
    );
    expect(zipViewer).toBe(`gt\`Archive contents\`; gt\`Back to archive\`; msg("Archive");`);

    const designCopy = `gt({ context: "section of archived design canvases" })\`Archive\`; gt\`Canvas archived\`; <T>Restore this design from Archive to chat about it.</T>`;
    expect(
      rebrandSource(designCopy, "/repo/apps/web/src/components/matterDesign/CanvasLibraryView.tsx"),
    ).toBe(designCopy);

    // A bot room's Archive stops its work and keeps it restorable, so it is not a thread's Hide.
    const roomCopy = `gt\`Archive room\`; gt\`Archived rooms\`; <T>This room is archived. Restore it to send messages.</T>`;
    for (const file of [
      "components/bots/matter/MatterBotRoomPage.tsx",
      "components/bots/matter/MatterBotArchivedRooms.tsx",
      "components/sidebar/matter/MatterCrewRooms.tsx",
    ])
      expect(rebrandSource(roomCopy, `/repo/apps/web/src/${file}`)).toBe(roomCopy);

    // Aside's Archive is Aside's own: the chat leaves Aside's list and stays restorable there.
    const asideCopy = `gt({ context: "verb, archives the chat" })\`Archive\`; gt\`Archived in Aside\`; gt\`Couldn't archive the chat\`;`;
    for (const file of [
      "components/aside/AsideChatView.tsx",
      "addons/AsideAddonSettings.tsx",
      "components/sidebar/matter/MatterAsideCrew.tsx",
    ])
      expect(rebrandSource(asideCopy, `/repo/apps/web/src/${file}`)).toBe(asideCopy);

    // A Claude Cloud session's Archive is claude.ai's: it stops the session's VM and stays readable.
    const cloudCopy = `gt({ context: "verb, archives a cloud session" })\`Archive\`; gt\`This session is archived\`;`;
    expect(rebrandSource(cloudCopy, "/repo/apps/web/src/components/cloud/claudeCloudCopy.ts")).toBe(
      cloudCopy,
    );

    const streamAnimations = rebrandSource(
      `name: msg({ context: "streaming text animation" })\`Rise & Settle\`,\ndescription: msg({ context: "streaming text animation" })\`New words settle in from a soft blur, with a caret\`,`,
      "/repo/apps/web/src/matterStreamAnimation.ts",
    );
    expect(streamAnimations).toContain("`Rise & Settle`");
    expect(streamAnimations).toContain("`New words settle in from a soft blur, with a caret`");
  });

  it("rewrites every GT v12 message form, never code in holes or keys", () => {
    const path = "/repo/apps/web/src/hooks/showThreadUndoNotice.ts";
    expect(rebrandSource("gt`Settle thread`; msg`Archive thread`;", path)).toBe(
      "gt`Archive thread`; msg`Hide thread`;",
    );
    expect(
      rebrandSource(
        'gt({ context: "thread action" })`Archive`; msg({\n  context: "settle a thread",\n})`Settle`;',
        path,
      ),
    ).toBe(
      'gt({ context: "thread action" })`Hide`; msg({\n  context: "settle a thread",\n})`Archive`;',
    );

    const summary = `const SUMMARY = {
  Settled: ({ count }: { count: number }) =>
    msg\`Settled \${plural(
      { count },
      {
        one: part\`\${{ count }} thread\`,
        other: part\`\${{ count }} threads\`,
      },
    )}\`,
  Archived: ({ count }: { count: number }) =>
    msg\`Undid archive of \${plural({ count }, { one: "one thread", other: part\`\${{ count }} threads\` })}\`,
};`;
    const rewritten = rebrandSource(summary, path);
    expect(rewritten).toContain("Settled: ({ count }");
    expect(rewritten).toContain("msg`Archived ${plural(");
    expect(rewritten).toContain("Archived: ({ count }");
    expect(rewritten).toContain("msg`Undid hide of ${plural(");

    expect(
      rebrandSource(
        'gt`${plural({ settled }, { "=0": "Nothing settled", one: part`${{ settled }} settled agent`, other: `Settled agents` })}`',
        path,
      ),
    ).toBe(
      'gt`${plural({ settled }, { "=0": "Nothing archived", one: part`${{ settled }} archived agent`, other: `Archived agents` })}`',
    );
    expect(
      rebrandSource(
        'gt`State: ${select({ state }, { settled: "Settled", archived: "Archived", other: "Unarchive" })}`',
        path,
      ),
    ).toBe(
      'gt`State: ${select({ state }, { settled: "Archived", archived: "Hidden", other: "Unhide" })}`',
    );
    expect(
      rebrandSource(
        'gt`Archived ${{ archivedAt: thread.archivedAt ?? "archived" }} by ${{ settled: settle("settled") }}`',
        path,
      ),
    ).toBe(
      'gt`Hidden ${{ archivedAt: thread.archivedAt ?? "archived" }} by ${{ settled: settle("settled") }}`',
    );
    expect(
      rebrandSource(
        'gt({ context: "project list" })`${plural({ count }, { one: "Archived project", other: part`${{ count }} archived` })}`',
        path,
      ),
    ).toBe(
      'gt({ context: "project list" })`${plural({ count }, { one: "Archived project", other: part`${{ count }} archived` })}`',
    );
    expect(rebrandSource("gt`Archived ${{ count }} projects`", path)).toBe(
      "gt`Archived ${{ count }} projects`",
    );

    const code = [
      "// A `gt` tag in a comment is not a message: `archive` stays.",
      "const route = `/settings/archived`;",
      "const label = css`archived`;",
      'const status = settled ? "settled" : "archived";',
    ].join("\n");
    expect(rebrandSource(code, path)).toBe(code);
  });

  it("names the settings nav entry Hidden in both msg forms", () => {
    const path = "/repo/apps/web/src/components/settings/settingsSearch.ts";
    expect(
      rebrandSource('const LABELS = {\n  "/settings/archived": msg`Archive`,\n};', path),
    ).toContain('"/settings/archived": msg`Hidden`');
    expect(rebrandSource("const LABELS = { other: msg`Archive` };", path)).toContain("msg`Hide`");
  });

  it("rebrands server-emitted timeline summaries, notices, and errors at display time", () => {
    expect(rebrandTimelineServerText("T3 Code restarted and resumed this turn")).toBe(
      "Matter restarted and resumed this turn",
    );
    expect(rebrandTimelineServerText("T3 Code restarted and stopped background work")).toBe(
      "Matter restarted and stopped background work",
    );
    expect(
      rebrandTimelineServerText(
        "T3 Code stopped watching pull request #12 because the T3 Code server cannot use the host.",
      ),
    ).toBe(
      "Matter stopped watching pull request #12 because the Matter server cannot use the host.",
    );
    expect(
      rebrandTimelineServerText("T3 Code could not start this turn. Install T3 Code for GitHub."),
    ).toBe("Matter could not start this turn. Install T3 Code for GitHub.");
    expect(rebrandTimelineServerText("The agent runtime exited and stopped background work")).toBe(
      "The agent runtime exited and stopped background work",
    );
  });

  it("injects server error rebranding into translatable.ts", () => {
    const translatablePath = NodePath.join(
      REPO_ROOT,
      "packages/client-runtime/src/errors/translatable.ts",
    );
    const source = NodeFS.readFileSync(translatablePath, "utf8");
    const transformed = rebrandSource(source, translatablePath);
    expect(transformed).toContain("function __matterRebrandServerError");
    expect(transformed).toContain("return __matterMachineText(result);");
    expect(transformed).toContain("? __matterRebrandServerError(error.message)");
    expect(transformed).toContain(
      "return text === undefined ? __matterRebrandServerError(error.message) : resolveMarkedText(text, resolve);",
    );
  });

  it("leaves no user-facing 'settle' copy across client source files", () => {
    const roots = [
      NodePath.join(REPO_ROOT, "apps/web/src"),
      NodePath.join(REPO_ROOT, "packages/client-runtime/src"),
      NodePath.join(REPO_ROOT, "packages/shared/src"),
    ];
    const i18nCall = /\b(?:msg|gt)\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
    const jsxT = /<T(?:\s[^>]*)?>([\s\S]*?)<\/T>/g;
    const remaining: string[] = [];

    for (const root of roots) {
      for (const file of walkSourceFiles(root)) {
        // Streaming text animation copy uses "Rise & Settle" / "settle in", not thread settlement.
        if (/\/(matterStreamAnimation\.ts|MatterStreamAnimationSetting\.tsx)$/.test(file)) {
          continue;
        }
        const raw = NodeFS.readFileSync(file, "utf8");
        const transformed = rebrandSource(raw, file);

        for (const match of transformed.matchAll(i18nCall)) {
          const text = match[1]!.slice(1, -1).replaceAll("{settled}", "");
          if (/\bsettl/i.test(text)) {
            remaining.push(`${NodePath.relative(REPO_ROOT, file)}: ${text}`);
          }
        }
        for (const text of messageTemplateText(transformed, file, /\bsettl/i)) {
          remaining.push(`${NodePath.relative(REPO_ROOT, file)}: ${text}`);
        }
        if (file.endsWith(".tsx")) {
          for (const match of transformed.matchAll(jsxT)) {
            const plain = match[1]!.replace(/<[^>]*>/g, " ").replace(/\{[^}]*\}/g, " ");
            if (/\bsettl/i.test(plain)) {
              remaining.push(`${NodePath.relative(REPO_ROOT, file)}: <T>${plain.trim()}</T>`);
            }
          }
        }
      }
    }

    expect(remaining).toEqual([]);
  });

  it("leaves no un-rebranded user-facing T3 product copy across client, mobile, and desktop sources", () => {
    const roots = [
      NodePath.join(REPO_ROOT, "apps/web/src"),
      NodePath.join(REPO_ROOT, "apps/desktop/src"),
      NodePath.join(REPO_ROOT, "apps/mobile/src"),
      NodePath.join(REPO_ROOT, "apps/mobile-nitro/src"),
      NodePath.join(REPO_ROOT, "packages/client-runtime/src"),
      NodePath.join(REPO_ROOT, "packages/shared/src"),
    ];
    const i18nCall = /\b(?:msg|gt)\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
    const jsxT = /<T(?:\s[^>]*)?>([\s\S]*?)<\/T>/g;
    // The real GitHub App keeps its external registration name.
    const stripAllowedExternalNames = (text: string) => text.replace(/\bT3 Code for GitHub\b/g, "");
    const remaining: string[] = [];

    for (const root of roots) {
      for (const file of walkSourceFiles(root)) {
        const raw = NodeFS.readFileSync(file, "utf8");
        const transformed = rebrandSource(raw, file);

        for (const match of transformed.matchAll(i18nCall)) {
          const text = stripAllowedExternalNames(match[1]!.slice(1, -1));
          if (/\bT3\b/.test(text)) {
            remaining.push(`${NodePath.relative(REPO_ROOT, file)}: ${match[1]!.slice(1, -1)}`);
          }
        }
        for (const text of messageTemplateText(transformed, file, /\bT3\b/)) {
          if (/\bT3\b/.test(stripAllowedExternalNames(text))) {
            remaining.push(`${NodePath.relative(REPO_ROOT, file)}: ${text}`);
          }
        }
        if (file.endsWith(".tsx")) {
          for (const match of transformed.matchAll(jsxT)) {
            const plain = match[1]!.replace(/<[^>]*>/g, " ").replace(/\{[^}]*\}/g, " ");
            if (/\bT3\b/.test(stripAllowedExternalNames(plain))) {
              remaining.push(`${NodePath.relative(REPO_ROOT, file)}: <T>${plain.trim()}</T>`);
            }
          }
        }
      }
    }

    expect(remaining).toEqual([]);
  });
});

describe("matter/rebrand desktop copy", () => {
  const transformDesktop = (code: string, path: string) => {
    const vitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      return matterDesktopCopyPlugin().transform(code, path)?.code ?? code;
    } finally {
      process.env.VITEST = vitest;
    }
  };

  it("rewrites msg templates and plain user-facing desktop copy while preserving legacy profile and shim markers", () => {
    const path = "/repo/apps/desktop/src/window/DesktopApplicationMenu.ts";
    expect(
      transformDesktop(
        'm(msg`T3 Code ${{ version: "1.0" }} is available.`); m(msg({ context: "quits T3 Code" })`Quit T3 Code`); m(msg("T3 Code could not start"));',
        path,
      ),
    ).toBe(
      'm(msg`Matter ${{ version: "1.0" }} is available.`); m(msg({ context: "quits Matter" })`Quit Matter`); m(msg("Matter could not start"));',
    );

    for (const file of [
      "window/DesktopApplicationMenu.ts",
      "backend/DesktopHomeOwner.ts",
      "snapShot/DesktopSnapShot.ts",
      "updates/DesktopUpdates.ts",
      "backend/DesktopBackendManager.ts",
    ]) {
      const source = NodePath.join(REPO_ROOT, "apps/desktop/src", file);
      const transformed = transformDesktop(NodeFS.readFileSync(source, "utf8"), source);
      expect(transformed).not.toMatch(/\bT3 Code\b/);
    }

    // Legacy profile directory lookups and CLI shim marker stay untouched for upgrade interop.
    const legacyPath = NodePath.join(
      REPO_ROOT,
      "apps/desktop/src/app/DesktopLegacyLocalStorage.ts",
    );
    expect(transformDesktop(NodeFS.readFileSync(legacyPath, "utf8"), legacyPath)).toContain(
      '"T3 Code (Alpha)"',
    );
    const shimPath = NodePath.join(REPO_ROOT, "apps/desktop/src/app/DesktopCliShim.ts");
    const transformedShim = transformDesktop(NodeFS.readFileSync(shimPath, "utf8"), shimPath);
    expect(transformedShim).toContain(
      'export const MARKER = "Written by T3 Code: runs the desktop app\'s bundled t3 CLI.";',
    );
    expect(transformedShim).toContain(
      'const MOVED = "Matter has moved or been removed. Open the app once to update this command.";',
    );
  });

  it("names the desktop's own session Matter Desktop in Authorized clients", () => {
    const path = NodePath.join(
      REPO_ROOT,
      "apps/desktop/src/backend/DesktopLocalEnvironmentAuth.ts",
    );
    const vitest = process.env.VITEST;
    delete process.env.VITEST;
    try {
      const result = matterDesktopCopyPlugin().transform(NodeFS.readFileSync(path, "utf8"), path);
      expect(result?.code).toContain('label: "Matter Desktop"');
      expect(result?.code).not.toContain('"T3 Code Desktop"');
    } finally {
      process.env.VITEST = vitest;
    }
  });

  it("rebrands server, CLI, contracts, and provider copy while preserving technical identifiers", () => {
    const transformServer = (code: string, path: string) => {
      const vitest = process.env.VITEST;
      delete process.env.VITEST;
      try {
        return matterServerCopyPlugin().transform(code, path)?.code ?? code;
      } finally {
        process.env.VITEST = vitest;
      }
    };

    const callbackPath = NodePath.join(
      REPO_ROOT,
      "apps/server/src/provider/codexAuthCallback.raw.html",
    );
    const callbackCode = rebrandServerSource(
      NodeFS.readFileSync(callbackPath, "utf8"),
      callbackPath,
    );
    expect(callbackCode).toContain('<div class="brand"><strong>Matter</strong></div>');
    expect(callbackCode).not.toMatch(/\bT3 Code\b/);

    const binCliPath = NodePath.join(REPO_ROOT, "apps/server/src/binCli.ts");
    const binCliCode = transformServer(NodeFS.readFileSync(binCliPath, "utf8"), binCliPath);
    expect(binCliCode).not.toMatch(/\bT3 Code\b|\bT3 Connect\b|\bT3 team\b|\bT3's\b/);
    expect(binCliCode).toContain("`t3 up`");
    expect(binCliCode).toContain("`t3 pair`");

    const mcpPath = NodePath.join(REPO_ROOT, "apps/server/src/mcp/McpHttpServer.ts");
    const mcpCode = transformServer(NodeFS.readFileSync(mcpPath, "utf8"), mcpPath);
    expect(mcpCode).toContain('name: "Matter"');
    expect(mcpCode).toContain("T3-Mode-Limit");

    // Clients show the server's label as it comes, so it has to say what theirs say.
    for (const file of [
      "orchestration-v2/Adapters/ClaudeAdapter.ts",
      "provider/CodexMcpElicitation.ts",
    ]) {
      const path = NodePath.join(REPO_ROOT, "apps/server/src", file);
      expect(rebrandServerSource(NodeFS.readFileSync(path, "utf8"), path)).toContain(
        `"${rebrandTerminologyText("Always allow this session")}"`,
      );
    }

    const policyPath = NodePath.join(REPO_ROOT, "apps/server/src/policy/policyTemplates.ts");
    const policyCode = transformServer(NodeFS.readFileSync(policyPath, "utf8"), policyPath);
    expect(policyCode).toContain('label: "Remote: phones, other computers, web app"');
    expect(policyCode).toContain("T3Tools.Policies.T3Code");

    const projectFilePath = NodePath.join(REPO_ROOT, "packages/contracts/src/t3ProjectFile.ts");
    const projectFileCode = rebrandServerSource(
      NodeFS.readFileSync(projectFilePath, "utf8"),
      projectFilePath,
    );
    expect(projectFileCode).toContain(
      'T3_PROJECT_FILE_SCHEMA_URL = "https://t3.codes/schema/t3.json"',
    );
    expect(projectFileCode).not.toContain("See https://t3.codes for documentation.");
    expect(projectFileCode).not.toMatch(/\bT3 Code\b/);
  });

  it.each(["web", "mobile"])("tells Hide from Archive in every language of the %s app", (app) => {
    const directory = NodePath.join(REPO_ROOT, `apps/${app}/src/i18n/translations`);
    for (const name of NodeFS.readdirSync(directory)) {
      if (name === "en.json") continue;
      const path = NodePath.join(directory, name);
      const catalog = JSON.parse(rebrandSource(NodeFS.readFileSync(path, "utf8"), path)) as Record<
        string,
        unknown
      >;
      const shown = (source: string) =>
        catalog[gtHashCatalogEntry({ source, dataFormat: "MESSAGE_TREE" })];
      for (const [hide, archive] of [
        ["Hide", "Archive"],
        ["Hidden", "Archived"],
        // Web has no "Settled threads" message, so nothing there reads "Archived threads".
        ...(app === "mobile" ? ([["Hidden threads", "Archived threads"]] as const) : []),
      ] as const) {
        expect(shown(hide), `${name}: ${hide}`).toBeTypeOf("string");
        expect(shown(archive), `${name}: ${archive}`).toBeTypeOf("string");
        expect(shown(hide), `${name}: ${hide}`).not.toBe(shown(archive));
      }
    }
  });

  it("keeps German translations resolvable and T3-free across web, desktop, and mobile catalogs", () => {
    expect(rebrandCatalogText("Der T3-Code-Server und das T3-Team (T3 Code for GitHub)")).toBe(
      "Der Matter-Server und das Matter-Team (T3 Code for GitHub)",
    );

    const webDePath = NodePath.join(REPO_ROOT, "apps/web/src/i18n/translations/de.json");
    const webDeRaw = NodeFS.readFileSync(webDePath, "utf8");
    const webDe = JSON.parse(rebrandSource(webDeRaw, webDePath)) as Record<string, unknown>;

    // T3 Code -> Matter (MESSAGE_TREE)
    const cliKey = gtHashCatalogEntry({
      source: "Run Matter's CLI as `t3` from any terminal.",
      dataFormat: "MESSAGE_TREE",
    });
    expect(webDe[cliKey]).toBe("Die CLI von Matter als `t3` in jedem Terminal ausführen.");

    // T3 Code -> Matter in a context changes the key of text that never named the product.
    const environmentKey = gtHashCatalogEntry({
      source: "Machine",
      context: "a Matter server to pick",
      dataFormat: "MESSAGE_TREE",
    });
    expect(webDe[environmentKey]).toBe("Rechner");

    // T3 Code -> Matter (JSX <T>)
    const phoneKey = gtHashCatalogEntry({
      source: "Use Matter on your phone",
      dataFormat: "JSX",
    });
    expect(typeof webDe[phoneKey]).toBe("string");
    expect(webDe[phoneKey]).toContain("Matter");
    expect(webDe[phoneKey]).not.toBe("Use Matter on your phone");

    // Settle -> Archive (MESSAGE_TREE, both plain and context-scoped)
    const autoArchiveKey = gtHashCatalogEntry({
      source: "Auto-archive behavior",
      dataFormat: "MESSAGE_TREE",
    });
    expect(webDe[autoArchiveKey]).toMatch(/archivier/i);

    const settleActionKey = gtHashCatalogEntry({
      source: "Archive",
      context: "verb, settle the thread",
      dataFormat: "MESSAGE_TREE",
    });
    expect(webDe[settleActionKey]).toBe("Archivieren");

    // Non-English catalogs leave zero standalone T3 brand leaks in values.
    for (const catalogPath of [
      webDePath,
      NodePath.join(REPO_ROOT, "apps/mobile/src/i18n/translations/de.json"),
      NodePath.join(REPO_ROOT, "apps/desktop/src/i18n/translations/de.json"),
    ]) {
      const rebranded = JSON.parse(
        rebrandSource(NodeFS.readFileSync(catalogPath, "utf8"), catalogPath),
      ) as Record<string, unknown>;
      const valuesText = JSON.stringify(Object.values(rebranded)).replace(
        /\bT3 Code for GitHub\b/g,
        "",
      );
      expect(valuesText).not.toMatch(/\bT3\b/);
    }

    // Desktop catalog: T3 Code -> Matter
    const desktopDePath = NodePath.join(REPO_ROOT, "apps/desktop/src/i18n/translations/de.json");
    const desktopDeRaw = NodeFS.readFileSync(desktopDePath, "utf8");
    const desktopDe = JSON.parse(transformDesktop(desktopDeRaw, desktopDePath)) as Record<
      string,
      unknown
    >;
    const desktopStartKey = gtHashCatalogEntry({
      source: "Matter could not start",
      dataFormat: "MESSAGE_TREE",
    });
    expect(desktopDe[desktopStartKey]).toBe("Matter konnte nicht starten");
  });

  it("has renamed the phones' Wrapped bundle, which no build plugin reads", () => {
    const bundle = NodePath.join(
      REPO_ROOT,
      "apps/mobile/src/features/wrapped/wrappedWebBundle.generated.json",
    );
    expect(NodeFS.readFileSync(bundle, "utf8")).not.toContain("T3 Code");
  });
});
