// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  gtHashCatalogEntry,
  matterDesktopCopyPlugin,
  matterRebrandPlugin,
  rebrandCopy,
  rebrandSource,
  rebrandTerminologyText,
  rewriteMessageTemplates,
} from "./rebrand";
import { rebrandTimelineServerText } from "../apps/web/src/components/chat/matterRebrandTimelineText";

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

describe("matter/rebrand", () => {
  it("rewrites before GT's compiler, whose transform is ordered pre and hashes message templates", () => {
    const plugin = matterRebrandPlugin();
    // Vite runs every order: "pre" transform before unordered ones, whatever `enforce` says.
    expect(plugin.enforce).toBe("pre");
    expect(plugin.transform).toMatchObject({ order: "pre" });
  });

  it("rebrands product and project file names without breaking ids or GitHub App name", () => {
    expect(rebrandCopy("Open T3 Code and T3 Connect")).toBe("Open Matter and Matter Connect");
    expect(rebrandCopy("Install T3 Code for GitHub")).toBe("Install T3 Code for GitHub");
    expect(rebrandCopy("Link T3 Chat Pro")).toBe("Link T3 Chat Pro");
    expect(rebrandCopy("Listing T3 threads and Reading a T3 thread")).toBe(
      "Listing Matter threads and Reading a Matter thread",
    );
    expect(
      rebrandCopy(
        "Use T3 desktop, T3 server, T3 Server, T3 home, T3 process, T3 tool, T3 tools, T3 feedback",
      ),
    ).toBe(
      "Use Matter desktop, Matter server, Matter Server, Matter home, Matter process, Matter tool, Matter tools, Matter feedback",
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
    expect(
      rebrandSource(cloudCopy, "/repo/apps/web/src/components/cloud/ClaudeCloudSessionView.tsx"),
    ).toBe(cloudCopy);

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

  it("leaves no un-rebranded user-facing T3 product copy across client and desktop sources", () => {
    const roots = [
      NodePath.join(REPO_ROOT, "apps/web/src"),
      NodePath.join(REPO_ROOT, "apps/desktop/src"),
      NodePath.join(REPO_ROOT, "packages/client-runtime/src"),
      NodePath.join(REPO_ROOT, "packages/shared/src"),
    ];
    const i18nCall = /\b(?:msg|gt)\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
    const jsxT = /<T(?:\s[^>]*)?>([\s\S]*?)<\/T>/g;
    // Third-party/external product names that must stay intact for interop.
    const stripAllowedExternalNames = (text: string) =>
      text
        .replace(/\bT3 Code for GitHub\b/g, "")
        .replace(/\bT3 Chat\b/g, "")
        .replace(/\bT3 team\b/g, "")
        // The company behind the Terms of Service a page links to, not product copy.
        .replace(/\bT3 Tools\b/g, "");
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

  it("rewrites msg templates, not the code around them", () => {
    const path = "/repo/apps/desktop/src/window/DesktopApplicationMenu.ts";
    expect(
      transformDesktop(
        'const dir = `T3 Code`; m(msg`T3 Code ${{ version: "T3 Code" }} is available.`); m(msg({ context: "quits T3 Code" })`Quit T3 Code`); m(msg("T3 Code could not start"));',
        path,
      ),
    ).toBe(
      'const dir = `T3 Code`; m(msg`Matter ${{ version: "T3 Code" }} is available.`); m(msg({ context: "quits T3 Code" })`Quit Matter`); m(msg("Matter could not start"));',
    );

    for (const file of ["window/DesktopApplicationMenu.ts", "backend/DesktopHomeOwner.ts"]) {
      const source = NodePath.join(REPO_ROOT, "apps/desktop/src", file);
      const transformed = transformDesktop(NodeFS.readFileSync(source, "utf8"), source);
      expect(messageTemplateText(transformed, source, /\bT3 Code\b/)).toEqual([]);
    }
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

  it("keeps German translations resolvable after build-time product and terminology rebranding", () => {
    const webDePath = NodePath.join(REPO_ROOT, "apps/web/src/i18n/translations/de.json");
    const webDeRaw = NodeFS.readFileSync(webDePath, "utf8");
    const webDe = JSON.parse(rebrandSource(webDeRaw, webDePath)) as Record<string, unknown>;

    // T3 Code -> Matter (MESSAGE_TREE)
    const cliKey = gtHashCatalogEntry({
      source: "Run Matter's CLI as `t3` from any terminal.",
      dataFormat: "MESSAGE_TREE",
    });
    expect(webDe[cliKey]).toBe("Die CLI von Matter als `t3` in jedem Terminal ausführen.");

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
    expect(webDe[autoArchiveKey]).toBe("Verhalten beim automatischen Erledigen");

    const settleActionKey = gtHashCatalogEntry({
      source: "Archive",
      context: "verb, settle the thread",
      dataFormat: "MESSAGE_TREE",
    });
    expect(webDe[settleActionKey]).toBe("Erledigen");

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
});
