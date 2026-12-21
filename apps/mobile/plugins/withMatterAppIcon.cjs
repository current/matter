const fs = require("node:fs");
const path = require("node:path");
const { IOSConfig, withXcodeProject } = require("expo/config-plugins");

// Expo wires the primary .icon. Let actool generate both the iPhone and iPad alternate dictionaries.
module.exports = function withMatterAppIcon(config) {
  return withXcodeProject(config, (cfg) => {
    const { projectName, platformProjectRoot } = cfg.modRequest;
    const project = cfg.modResults;
    const { getApplicationNativeTarget, addResourceFileToGroup, getBuildConfigurationsForListId } =
      IOSConfig.XcodeUtils;
    const { uuid, target } = getApplicationNativeTarget({ project, projectName });
    const alternates = ["MatterDarkQuartz", "MatterLight", "MatterLightInk"];
    for (const name of alternates) {
      const filepath = projectName + "/" + name + ".icon";
      fs.cpSync(
        path.resolve(__dirname, "../../../assets/matter", name + ".icon"),
        path.join(platformProjectRoot, filepath),
        { recursive: true },
      );
      addResourceFileToGroup({
        filepath,
        groupName: projectName,
        project,
        targetUuid: uuid,
        isBuildFile: true,
      });
    }
    for (const [, configuration] of getBuildConfigurationsForListId(
      project,
      target.buildConfigurationList,
    )) {
      configuration.buildSettings.ASSETCATALOG_COMPILER_ALTERNATE_APPICON_NAMES = alternates;
    }
    return cfg;
  });
};
