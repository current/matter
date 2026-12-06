import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { compileModsAsync, IOSConfig } from "expo/config-plugins";
import { afterEach, describe, expect, it } from "vite-plus/test";

import withVoiceLiveActivity from "./withVoiceLiveActivity.cjs";

const TEMPLATE = NodePath.join(
  NodePath.dirname(NodeModule.createRequire(import.meta.url).resolve("expo/package.json")),
  "template.tgz",
);
const projectRoots: string[] = [];

afterEach(() => {
  for (const root of projectRoots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

function makeProject(sources: Record<string, string[]>) {
  const projectRoot = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "voice-activity-"));
  projectRoots.push(projectRoot);
  // The bare template prebuild starts from, so the app target looks like the real one.
  NodeChildProcess.execFileSync("tar", [
    "-xzf",
    TEMPLATE,
    "-C",
    projectRoot,
    "--strip-components=1",
    "package/ios/HelloWorld.xcodeproj/project.pbxproj",
    "package/ios/HelloWorld/Info.plist",
  ]);
  writeSources(projectRoot, sources);
  return projectRoot;
}

function writeSources(projectRoot: string, sources: Record<string, string[]>) {
  for (const [folder, files] of Object.entries(sources)) {
    const dir = NodePath.join(projectRoot, "modules/t3-voice-runtime", folder);
    NodeFS.mkdirSync(dir, { recursive: true });
    for (const file of files) NodeFS.writeFileSync(NodePath.join(dir, file), "");
  }
}

async function prebuild(projectRoot: string, extension: boolean) {
  const config = withVoiceLiveActivity(
    {
      name: "HelloWorld",
      slug: "hello-world",
      version: "2.4.1",
      ios: { bundleIdentifier: "com.example.hello", buildNumber: "7", appleTeamId: "TEAM123" },
    },
    { extension },
  );
  await compileModsAsync(config, { projectRoot, platforms: ["ios"] });
  const project = IOSConfig.XcodeUtils.getPbxproj(projectRoot);
  const objects = project.hash.project.objects;
  const named = (section: Record<string, any>, name: string) =>
    Object.entries(section ?? {}).filter(
      ([, value]) => typeof value === "object" && String(value.name).replace(/"/g, "") === name,
    );
  const files = (phaseOwner: any, isa: string) =>
    phaseOwner.buildPhases
      .map((phase: { value: string }) => objects[isa]?.[phase.value])
      .filter(Boolean)
      .flatMap((phase: any) => phase.files.map((file: { comment: string }) => file.comment))
      .toSorted();
  const app = named(objects.PBXNativeTarget, "HelloWorld")[0]?.[1];
  if (!app) throw new Error("The template has no HelloWorld target.");
  const extensionTargets = named(objects.PBXNativeTarget, "MatterVoiceActivity");
  const extensionTarget = extensionTargets[0]?.[1];
  return {
    projectRoot,
    extensionTargets,
    appSources: files(app, "PBXSourcesBuildPhase"),
    appEmbeds: app.buildPhases
      .map((phase: { value: string }) => objects.PBXCopyFilesBuildPhase?.[phase.value])
      .filter(Boolean),
    extensionSources: extensionTarget ? files(extensionTarget, "PBXSourcesBuildPhase") : [],
    extensionSettings: extensionTarget
      ? objects.XCConfigurationList[extensionTarget.buildConfigurationList].buildConfigurations.map(
          (entry: { value: string }) => objects.XCBuildConfiguration[entry.value].buildSettings,
        )
      : [],
    dependencies: Object.values(objects.PBXTargetDependency ?? {}).filter(
      (value) => typeof value === "object",
    ),
    fileRefs: Object.values(objects.PBXFileReference).filter((value) => typeof value === "object"),
    infoPlist: NodeFS.readFileSync(NodePath.join(projectRoot, "ios/HelloWorld/Info.plist"), "utf8"),
  };
}

const SOURCES = {
  "ios-widget": ["Widgets.swift"],
  "ios-shared": ["Shared.swift"],
  "ios-app": ["Bridge.swift"],
};

describe("withVoiceLiveActivity", () => {
  it("adds an embedded pod-free extension and the app's intent sources", async () => {
    const result = await prebuild(makeProject(SOURCES), true);

    expect(result.extensionTargets).toHaveLength(1);
    expect(result.extensionSources).toEqual([
      "Shared.swift in Sources",
      "Widgets.swift in Sources",
    ]);
    expect(result.appSources).toEqual(
      expect.arrayContaining(["Bridge.swift in Sources", "Shared.swift in Sources"]),
    );
    expect(result.appSources).not.toContain("Widgets.swift in Sources");
    expect(result.appEmbeds).toHaveLength(1);
    expect(result.appEmbeds[0]).toMatchObject({ dstSubfolderSpec: 13 });
    expect(result.appEmbeds[0].files.map((file: { comment: string }) => file.comment)).toEqual([
      "MatterVoiceActivity.appex in Embed Foundation Extensions",
    ]);
    expect(result.dependencies).toHaveLength(1);
    expect(result.extensionSettings).toHaveLength(2);
    for (const settings of result.extensionSettings) {
      expect(settings).toMatchObject({
        PRODUCT_BUNDLE_IDENTIFIER: "com.example.hello.voice-activity",
        DEVELOPMENT_TEAM: "TEAM123",
        IPHONEOS_DEPLOYMENT_TARGET: "18.0",
        APPLICATION_EXTENSION_API_ONLY: "YES",
        SKIP_INSTALL: "YES",
      });
    }
    expect(result.infoPlist).toMatch(/<key>NSSupportsLiveActivities<\/key>\s*<true\/>/);
    expect(result.infoPlist).not.toContain("NSSupportsLiveActivitiesFrequentUpdates");
    const extensionPlist = NodeFS.readFileSync(
      NodePath.join(result.projectRoot, "ios/MatterVoiceActivity/Info.plist"),
      "utf8",
    );
    expect(extensionPlist).toContain("com.apple.widgetkit-extension");
    expect(extensionPlist).toMatch(/CFBundleShortVersionString<\/key>\s*<string>2\.4\.1</);
    expect(extensionPlist).toMatch(/CFBundleVersion<\/key>\s*<string>7</);
  });

  it("rebuilds from scratch on a repeat prebuild, picking up new files", async () => {
    const projectRoot = makeProject(SOURCES);
    const once = await prebuild(projectRoot, true);
    writeSources(projectRoot, { "ios-widget": ["Control.swift"] });
    const twice = await prebuild(projectRoot, true);

    expect(twice.extensionTargets).toHaveLength(1);
    expect(twice.extensionSources).toEqual([
      "Control.swift in Sources",
      "Shared.swift in Sources",
      "Widgets.swift in Sources",
    ]);
    expect(twice.appSources).toEqual(once.appSources);
    expect(twice.appEmbeds[0].files).toHaveLength(1);
    expect(twice.dependencies).toHaveLength(1);
    expect(twice.fileRefs).toHaveLength(once.fileRefs.length + 1);
  });

  it("keeps only the app side when the extension is off, also after it was on", async () => {
    const projectRoot = makeProject(SOURCES);
    await prebuild(projectRoot, true);
    const result = await prebuild(projectRoot, false);

    expect(result.extensionTargets).toHaveLength(0);
    expect(result.appSources).toEqual(
      expect.arrayContaining(["Bridge.swift in Sources", "Shared.swift in Sources"]),
    );
    expect(result.appEmbeds.flatMap((phase: { files: unknown[] }) => phase.files)).toEqual([]);
    expect(result.dependencies).toHaveLength(0);
    expect(result.infoPlist).toMatch(/<key>NSSupportsLiveActivities<\/key>\s*<true\/>/);
    expect(NodeFS.existsSync(NodePath.join(projectRoot, "ios/MatterVoiceActivity"))).toBe(false);
  });
});
