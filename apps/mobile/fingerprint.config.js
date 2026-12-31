// @ts-check
const fs = require("node:fs");
const path = require("node:path");

// Include the major version, which Expo ignores, to prevent OTAs reaching older store binaries.
const appConfig = fs.readFileSync(path.join(__dirname, "app.config.ts"), "utf8");
const version =
  process.env.T3CODE_MOBILE_VERSION ??
  appConfig.match(/^ {2}version: repoEnv\.T3CODE_MOBILE_VERSION \?\? "([^"]+)"/m)?.[1];
const majorVersion = version?.match(/^(\d+)\./)?.[1];
if (!majorVersion) {
  throw new Error("fingerprint.config.js could not read the app version from app.config.ts");
}

module.exports = {
  nativeModuleSourceType: "files",
  extraSources: [
    { type: "contents", id: "appMajorVersion", contents: majorVersion },
    // Expo skips symlinks when hashing local modules.
    {
      type: "file",
      filePath: "../../native/apple-speech/AppleSpeechEngine.swift",
      reasons: ["appleSpeech"],
    },
<<<<<<< refs/up/ours
    // Voice Mode's Live Activity sources, compiled into the app and its extension, not the pod.
    ...["ios-shared", "ios-app", "ios-widget"].map((dir) => ({
      type: /** @type {const} */ ("dir"),
      filePath: `modules/t3-voice-runtime/${dir}`,
      reasons: ["voiceLiveActivity"],
    })),
||||||| refs/up/base
=======
    // Read by withAndroidBaselineProfile at prebuild, so Expo doesn't see it as a plugin source.
    {
      type: "file",
      filePath: "plugins/android-baseline-prof.txt",
      reasons: ["androidBaselineProfile"],
    },
>>>>>>> refs/up/theirs
  ],
};
