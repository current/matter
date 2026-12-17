const fs = require("node:fs");
const path = require("node:path");

const {
  IOSConfig,
  WarningAggregator,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins");

// Voice Mode's Live Activity and Control Center control live in a lean WidgetKit extension with
// no pods. Its Swift is referenced in place from the voice runtime module, so edits there need no
// prebuild; new files join on the next one. The App Intents in ios-shared and ios-app compile into
// the app target itself, where intent metadata extraction finds them.
const TARGET_NAME = "MatterVoiceActivity";
const GROUP_NAME = "MatterVoice";
const DEPLOYMENT_TARGET = "18.0";
const EMBED_PHASE_NAME = "Embed Foundation Extensions";
// PBXCopyFilesBuildPhase destination "PlugIns".
const PLUGINS_SUBFOLDER_SPEC = 13;
const MODULE_DIR = "modules/t3-voice-runtime";
const SOURCE_DIRS = {
  widget: `${MODULE_DIR}/ios-widget`,
  shared: `${MODULE_DIR}/ios-shared`,
  app: `${MODULE_DIR}/ios-app`,
};

const quote = (value) => {
  const text = String(value);
  return /^[A-Za-z0-9_$/:.-]+$/.test(text) ? text : `"${text.replace(/(["\\])/g, "\\$1")}"`;
};
const unquote = (value) => (typeof value === "string" ? value.replace(/^"(.*)"$/, "$1") : value);

const filesIn = (dir, extension) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(extension))
        .toSorted()
    : [];
// The languages ios-shared's String Catalog carries, matching the mobile app's GT catalogs.
const CATALOG_REGIONS = ["de", "es", "fr", "ja", "ko", "pl", "pt-BR", "ru", "sv", "zh-Hans"];

function sections(project) {
  return project.hash.project.objects;
}

function deleteObject(project, isa, uuid) {
  const section = sections(project)[isa];
  if (!section) return;
  delete section[uuid];
  delete section[`${uuid}_comment`];
}

function putObject(project, isa, uuid, object, comment) {
  const objects = sections(project);
  objects[isa] ??= {};
  objects[isa][uuid] = { isa, ...object };
  if (comment !== undefined) objects[isa][`${uuid}_comment`] = comment;
}

function findObject(project, uuid) {
  for (const [isa, section] of Object.entries(sections(project))) {
    if (section[uuid] && typeof section[uuid] === "object") return { isa, object: section[uuid] };
  }
  return null;
}

function nativeTargets(project) {
  return Object.entries(sections(project).PBXNativeTarget ?? {}).filter(
    ([, target]) => typeof target === "object",
  );
}

function mainGroupUuid(project) {
  return project.getFirstProject().firstProject.mainGroup;
}

// Removes everything an earlier run added, so prebuild without --clean rebuilds it from scratch
// and picks up added or removed Swift files.
function removeVoiceActivity(project) {
  const objects = sections(project);
  const projectObject = project.getFirstProject().firstProject;
  const removedBuildFiles = new Set();
  const removedFileRefs = new Set();

  const voiceGroupEntry = (objects.PBXGroup?.[mainGroupUuid(project)]?.children ?? []).find(
    (child) => unquote(objects.PBXGroup?.[child.value]?.name) === GROUP_NAME,
  );
  if (voiceGroupEntry) {
    const removeGroup = (uuid) => {
      for (const child of objects.PBXGroup?.[uuid]?.children ?? []) {
        if (objects.PBXGroup?.[child.value]) removeGroup(child.value);
        else {
          removedFileRefs.add(child.value);
          deleteObject(project, "PBXFileReference", child.value);
        }
      }
      deleteObject(project, "PBXGroup", uuid);
    };
    removeGroup(voiceGroupEntry.value);
    const mainGroup = objects.PBXGroup[mainGroupUuid(project)];
    mainGroup.children = mainGroup.children.filter(
      (child) => child.value !== voiceGroupEntry.value,
    );
  }

  const existing = nativeTargets(project).find(
    ([, target]) => unquote(target.name) === TARGET_NAME,
  );
  if (existing) {
    const [targetUuid, target] = existing;
    for (const phase of target.buildPhases ?? []) {
      const found = findObject(project, phase.value);
      for (const file of found?.object.files ?? []) {
        removedBuildFiles.add(file.value);
        deleteObject(project, "PBXBuildFile", file.value);
      }
      if (found) deleteObject(project, found.isa, phase.value);
    }
    const configurationList = objects.XCConfigurationList?.[target.buildConfigurationList];
    for (const configuration of configurationList?.buildConfigurations ?? []) {
      deleteObject(project, "XCBuildConfiguration", configuration.value);
    }
    deleteObject(project, "XCConfigurationList", target.buildConfigurationList);
    removedFileRefs.add(target.productReference);
    deleteObject(project, "PBXFileReference", target.productReference);
    deleteObject(project, "PBXNativeTarget", targetUuid);

    projectObject.targets = projectObject.targets.filter((entry) => entry.value !== targetUuid);
    delete projectObject.attributes?.TargetAttributes?.[targetUuid];

    for (const [dependencyUuid, dependency] of Object.entries(objects.PBXTargetDependency ?? {})) {
      if (typeof dependency !== "object" || dependency.target !== targetUuid) continue;
      deleteObject(project, "PBXContainerItemProxy", dependency.targetProxy);
      deleteObject(project, "PBXTargetDependency", dependencyUuid);
      for (const [, other] of nativeTargets(project)) {
        other.dependencies = (other.dependencies ?? []).filter(
          (entry) => entry.value !== dependencyUuid,
        );
      }
    }
  }

  // Build files in other targets' phases (the app's Sources, the embed phase) that pointed at
  // removed references.
  for (const [uuid, buildFile] of Object.entries(objects.PBXBuildFile ?? {})) {
    if (typeof buildFile === "object" && removedFileRefs.has(buildFile.fileRef)) {
      removedBuildFiles.add(uuid);
      deleteObject(project, "PBXBuildFile", uuid);
    }
  }
  for (const group of Object.values(objects.PBXGroup ?? {})) {
    if (typeof group === "object" && group.children) {
      group.children = group.children.filter((child) => !removedFileRefs.has(child.value));
    }
  }
  for (const isa of Object.keys(objects).filter((key) => key.endsWith("BuildPhase"))) {
    for (const phase of Object.values(objects[isa])) {
      if (typeof phase === "object" && phase.files) {
        phase.files = phase.files.filter((file) => !removedBuildFiles.has(file.value));
      }
    }
  }
}

function addFileReference(project, name, lastKnownFileType) {
  const uuid = project.generateUuid();
  putObject(
    project,
    "PBXFileReference",
    uuid,
    {
      lastKnownFileType,
      path: quote(name),
      sourceTree: quote("<group>"),
      ...(lastKnownFileType === "sourcecode.swift" ? { fileEncoding: 4 } : {}),
    },
    name,
  );
  return { uuid, name };
}

function addGroup(project, name, groupPath, children) {
  const uuid = project.generateUuid();
  putObject(
    project,
    "PBXGroup",
    uuid,
    {
      children: children.map((child) => ({ value: child.uuid, comment: child.name })),
      name: quote(name),
      ...(groupPath ? { path: quote(groupPath) } : {}),
      sourceTree: quote("<group>"),
    },
    name,
  );
  return { uuid, name };
}

function addBuildFile(project, fileRef, phaseName, settings) {
  const uuid = project.generateUuid();
  putObject(
    project,
    "PBXBuildFile",
    uuid,
    {
      fileRef: fileRef.uuid,
      fileRef_comment: fileRef.name,
      ...(settings ? { settings } : {}),
    },
    `${fileRef.name} in ${phaseName}`,
  );
  return { value: uuid, comment: `${fileRef.name} in ${phaseName}` };
}

function addBuildPhase(project, isa, name, files, extra = {}) {
  const uuid = project.generateUuid();
  putObject(
    project,
    isa,
    uuid,
    {
      buildActionMask: 2147483647,
      files,
      ...extra,
      runOnlyForDeploymentPostprocessing: 0,
    },
    name,
  );
  return { value: uuid, comment: name };
}

function extensionBuildSettings({ bundleIdentifier, appleTeamId, version, buildNumber, debug }) {
  return {
    APPLICATION_EXTENSION_API_ONLY: "YES",
    CLANG_ENABLE_MODULES: "YES",
    CODE_SIGN_STYLE: "Automatic",
    CURRENT_PROJECT_VERSION: quote(buildNumber),
    ...(appleTeamId ? { DEVELOPMENT_TEAM: quote(appleTeamId) } : {}),
    DEBUG_INFORMATION_FORMAT: debug ? "dwarf" : quote("dwarf-with-dsym"),
    GENERATE_INFOPLIST_FILE: "NO",
    INFOPLIST_FILE: quote(`${TARGET_NAME}/Info.plist`),
    CODE_SIGN_ENTITLEMENTS: quote(`${TARGET_NAME}/${TARGET_NAME}.entitlements`),
    IPHONEOS_DEPLOYMENT_TARGET: DEPLOYMENT_TARGET,
    LD_RUNPATH_SEARCH_PATHS: [
      quote("$(inherited)"),
      quote("@executable_path/Frameworks"),
      quote("@executable_path/../../Frameworks"),
    ],
    MARKETING_VERSION: quote(version),
    PRODUCT_BUNDLE_IDENTIFIER: quote(bundleIdentifier),
    PRODUCT_NAME: quote("$(TARGET_NAME)"),
    SKIP_INSTALL: "YES",
    // Shared sources compile into the app too; this tells them which side they are on.
    SWIFT_ACTIVE_COMPILATION_CONDITIONS: quote(
      debug ? "DEBUG $(inherited) MATTER_VOICE_EXTENSION" : "$(inherited) MATTER_VOICE_EXTENSION",
    ),
    SWIFT_EMIT_LOC_STRINGS: "YES",
    SWIFT_OPTIMIZATION_LEVEL: quote(debug ? "-Onone" : "-O"),
    SWIFT_VERSION: "5.0",
    TARGETED_DEVICE_FAMILY: quote("1,2"),
  };
}

function extensionInfoPlist({ version, buildNumber }) {
  const escape = (text) =>
    String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const entries = [
    ["CFBundleDevelopmentRegion", "$(DEVELOPMENT_LANGUAGE)"],
    ["CFBundleDisplayName", "Matter"],
    ["CFBundleExecutable", "$(EXECUTABLE_NAME)"],
    ["CFBundleIdentifier", "$(PRODUCT_BUNDLE_IDENTIFIER)"],
    ["CFBundleInfoDictionaryVersion", "6.0"],
    ["CFBundleName", "$(PRODUCT_NAME)"],
    ["CFBundlePackageType", "$(PRODUCT_BUNDLE_PACKAGE_TYPE)"],
    ["CFBundleShortVersionString", version],
    ["CFBundleVersion", buildNumber],
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${entries.map(([key, value]) => `\t<key>${key}</key>\n\t<string>${escape(value)}</string>`).join("\n")}
\t<key>NSExtension</key>
\t<dict>
\t\t<key>NSExtensionPointIdentifier</key>
\t\t<string>com.apple.widgetkit-extension</string>
\t</dict>
</dict>
</plist>
`;
}

// The app's own keychain group: the agent widgets read the snapshot the app writes there, since a
// Personal Team can't sign an App Group.
function extensionEntitlements(appBundleIdentifier) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>keychain-access-groups</key>
\t<array>
\t\t<string>$(AppIdentifierPrefix)${appBundleIdentifier}</string>
\t</array>
</dict>
</plist>
`;
}

function appTarget(project, projectName) {
  const found = nativeTargets(project).find(
    ([, target]) =>
      unquote(target.name) === projectName &&
      unquote(target.productType) === "com.apple.product-type.application",
  );
  if (!found) throw new Error(`withVoiceLiveActivity: no application target named ${projectName}.`);
  return { uuid: found[0], target: found[1] };
}

function phaseOf(project, target, isa, predicate = () => true) {
  const section = sections(project)[isa] ?? {};
  const entry = (target.buildPhases ?? []).find(
    (phase) => section[phase.value] && predicate(section[phase.value]),
  );
  return entry ? { uuid: entry.value, phase: section[entry.value] } : null;
}

function addVoiceActivity(project, config, { extension }) {
  const { platformProjectRoot, projectRoot, projectName } = config.modRequest;
  const app = appTarget(project, projectName);
  const objects = sections(project);
  const relative = (dir) => path.relative(platformProjectRoot, path.join(projectRoot, dir));

  const sourceGroup = (dir) => {
    const files = filesIn(path.join(projectRoot, dir), ".swift").map((name) =>
      addFileReference(project, name, "sourcecode.swift"),
    );
    // String Catalogs, which the app and the extension each compile into their own bundle.
    const catalogs = filesIn(path.join(projectRoot, dir), ".xcstrings").map((name) =>
      addFileReference(project, name, "text.json.xcstrings"),
    );
    const group = addGroup(project, path.basename(dir), relative(dir), [...files, ...catalogs]);
    return { files, catalogs, group };
  };
  const shared = sourceGroup(SOURCE_DIRS.shared);
  const appOnly = sourceGroup(SOURCE_DIRS.app);
  const widget = sourceGroup(SOURCE_DIRS.widget);

  const appSources = phaseOf(project, app.target, "PBXSourcesBuildPhase");
  if (!appSources) throw new Error("withVoiceLiveActivity: the app target has no Sources phase.");
  appSources.phase.files.push(
    ...[...shared.files, ...appOnly.files].map((file) => addBuildFile(project, file, "Sources")),
  );
  const appResources = phaseOf(project, app.target, "PBXResourcesBuildPhase");
  if (!appResources)
    throw new Error("withVoiceLiveActivity: the app target has no Resources phase.");
  appResources.phase.files.push(
    ...shared.catalogs.map((file) => addBuildFile(project, file, "Resources")),
  );
  const projectObject = project.getFirstProject().firstProject;
  projectObject.knownRegions = [
    ...new Set([...(projectObject.knownRegions ?? []).map(unquote), ...CATALOG_REGIONS]),
  ].map(quote);

  const groups = [shared.group, appOnly.group];
  const buildExtension = extension && widget.files.length > 0;
  if (extension && !buildExtension) {
    WarningAggregator.addWarningIOS(
      "withVoiceLiveActivity",
      `${SOURCE_DIRS.widget} has no Swift files, so the ${TARGET_NAME} extension was skipped.`,
    );
  }
  const targetDir = path.join(platformProjectRoot, TARGET_NAME);
  fs.rmSync(targetDir, { recursive: true, force: true });
  if (buildExtension) {
    const version = IOSConfig.Version.getVersion(config);
    const buildNumber = IOSConfig.Version.getBuildNumber(config);
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(
      path.join(targetDir, "Info.plist"),
      extensionInfoPlist({ version, buildNumber }),
    );
    fs.writeFileSync(
      path.join(targetDir, `${TARGET_NAME}.entitlements`),
      extensionEntitlements(config.ios?.bundleIdentifier),
    );
    const infoPlist = addFileReference(project, "Info.plist", "text.plist.xml");
    const entitlements = addFileReference(
      project,
      `${TARGET_NAME}.entitlements`,
      "text.plist.entitlements",
    );
    groups.unshift(
      addGroup(project, TARGET_NAME, TARGET_NAME, [infoPlist, entitlements]),
      widget.group,
    );

    const productName = `${TARGET_NAME}.appex`;
    const product = { uuid: project.generateUuid(), name: productName };
    putObject(
      project,
      "PBXFileReference",
      product.uuid,
      {
        explicitFileType: quote("wrapper.app-extension"),
        includeInIndex: 0,
        path: quote(productName),
        sourceTree: "BUILT_PRODUCTS_DIR",
      },
      productName,
    );
    objects.PBXGroup[projectObject.productRefGroup].children.push({
      value: product.uuid,
      comment: productName,
    });

    const settings = {
      bundleIdentifier: `${config.ios?.bundleIdentifier}.voice-activity`,
      appleTeamId: config.ios?.appleTeamId,
      version,
      buildNumber,
    };
    const configurations = ["Debug", "Release"].map((name) => {
      const uuid = project.generateUuid();
      putObject(
        project,
        "XCBuildConfiguration",
        uuid,
        { buildSettings: extensionBuildSettings({ ...settings, debug: name === "Debug" }), name },
        name,
      );
      return { value: uuid, comment: name };
    });
    const configurationListUuid = project.generateUuid();
    const configurationListComment = `Build configuration list for PBXNativeTarget "${TARGET_NAME}"`;
    putObject(
      project,
      "XCConfigurationList",
      configurationListUuid,
      {
        buildConfigurations: configurations,
        defaultConfigurationIsVisible: 0,
        defaultConfigurationName: "Release",
      },
      configurationListComment,
    );

    const targetUuid = project.generateUuid();
    putObject(
      project,
      "PBXNativeTarget",
      targetUuid,
      {
        buildConfigurationList: configurationListUuid,
        buildConfigurationList_comment: configurationListComment,
        buildPhases: [
          addBuildPhase(
            project,
            "PBXSourcesBuildPhase",
            "Sources",
            [...widget.files, ...shared.files].map((file) =>
              addBuildFile(project, file, "Sources"),
            ),
          ),
          addBuildPhase(project, "PBXFrameworksBuildPhase", "Frameworks", []),
          addBuildPhase(
            project,
            "PBXResourcesBuildPhase",
            "Resources",
            shared.catalogs.map((file) => addBuildFile(project, file, "Resources")),
          ),
        ],
        buildRules: [],
        dependencies: [],
        name: TARGET_NAME,
        productName: TARGET_NAME,
        productReference: product.uuid,
        productReference_comment: productName,
        productType: quote("com.apple.product-type.app-extension"),
      },
      TARGET_NAME,
    );
    projectObject.targets.push({ value: targetUuid, comment: TARGET_NAME });
    projectObject.attributes.TargetAttributes ??= {};
    projectObject.attributes.TargetAttributes[targetUuid] = {
      CreatedOnToolsVersion: "16.0",
      ProvisioningStyle: "Automatic",
    };

    const proxyUuid = project.generateUuid();
    putObject(
      project,
      "PBXContainerItemProxy",
      proxyUuid,
      {
        containerPortal: project.getFirstProject().uuid,
        containerPortal_comment: "Project object",
        proxyType: 1,
        remoteGlobalIDString: targetUuid,
        remoteInfo: TARGET_NAME,
      },
      "PBXContainerItemProxy",
    );
    const dependencyUuid = project.generateUuid();
    putObject(
      project,
      "PBXTargetDependency",
      dependencyUuid,
      {
        target: targetUuid,
        target_comment: TARGET_NAME,
        targetProxy: proxyUuid,
        targetProxy_comment: "PBXContainerItemProxy",
      },
      "PBXTargetDependency",
    );
    app.target.dependencies ??= [];
    app.target.dependencies.push({ value: dependencyUuid, comment: "PBXTargetDependency" });

    // Shares expo-widgets' embed phase when it exists; two extensions in one phase is fine.
    let embed = phaseOf(
      project,
      app.target,
      "PBXCopyFilesBuildPhase",
      (phase) => Number(phase.dstSubfolderSpec) === PLUGINS_SUBFOLDER_SPEC,
    );
    if (!embed) {
      const entry = addBuildPhase(project, "PBXCopyFilesBuildPhase", EMBED_PHASE_NAME, [], {
        dstPath: quote(""),
        dstSubfolderSpec: PLUGINS_SUBFOLDER_SPEC,
        name: quote(EMBED_PHASE_NAME),
      });
      const resources = app.target.buildPhases.findIndex(
        (phase) => objects.PBXResourcesBuildPhase?.[phase.value],
      );
      app.target.buildPhases.splice(resources + 1, 0, entry);
      embed = { uuid: entry.value, phase: objects.PBXCopyFilesBuildPhase[entry.value] };
    }
    const embedName = unquote(embed.phase.name) ?? EMBED_PHASE_NAME;
    embed.phase.files.push(
      addBuildFile(project, product, embedName, { ATTRIBUTES: ["RemoveHeadersOnCopy"] }),
    );
  }

  const voiceGroup = addGroup(project, GROUP_NAME, null, groups);
  objects.PBXGroup[mainGroupUuid(project)].children.push({
    value: voiceGroup.uuid,
    comment: GROUP_NAME,
  });
}

/**
 * @param {import("expo/config").ExpoConfig} config
 * @param {{ extension?: boolean }} [options] `extension: false` keeps only the app-side sources
 *   (a Personal Team build that can't spare the extra App ID) and claims no Live Activities.
 */
module.exports = function withVoiceLiveActivity(config, options = {}) {
  const extension = options.extension ?? true;
  // Without the extension ActivityKit refuses every request, so the app must not claim support.
  config = withInfoPlist(config, (modConfig) => {
    if (extension) modConfig.modResults.NSSupportsLiveActivities = true;
    else delete modConfig.modResults.NSSupportsLiveActivities;
    return modConfig;
  });
  return withXcodeProject(config, (modConfig) => {
    removeVoiceActivity(modConfig.modResults);
    addVoiceActivity(modConfig.modResults, modConfig, { extension });
    return modConfig;
  });
};
