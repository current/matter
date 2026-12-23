import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

// oxlint-disable-next-line t3code/no-global-process-runtime -- Clang targets the actual host; this script has no Effect runtime.
const hostArch = process.arch;
// oxlint-disable-next-line t3code/no-global-process-runtime -- AppKit exists only in the macOS SDK.
const hostPlatform = process.platform;

const { values } = NodeUtil.parseArgs({
  options: { output: { type: "string" }, arch: { type: "string", default: hostArch } },
});
// Packaging passes --output and must not ship without the guide; without it a dev build only opens
// System Settings.
const required = values.output !== undefined;
const frameworks = [
  "AppKit",
  "ApplicationServices",
  "AVFoundation",
  "CoreGraphics",
  "CoreImage",
  "QuartzCore",
];

if (hostPlatform !== "darwin") {
  if (required) throw new Error("The permission guide can only be built on macOS.");
} else {
  const targets = { arm64: ["arm64"], x64: ["x86_64"], universal: ["arm64", "x86_64"] }[
    values.arch
  ];
  if (targets === undefined) throw new Error(`Unsupported macOS architecture: ${values.arch}`);
  const script = NodeURL.fileURLToPath(import.meta.url);
  const root = NodePath.dirname(script);
  const source = NodePath.join(root, "permission_guide.m");
  const output =
    values.output ?? NodePath.join(root, "build", values.arch, "matter-permission-guide.dylib");
  const modified = (file) => NodeFS.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  if (modified(output) < Math.max(modified(source), modified(script))) {
    NodeFS.mkdirSync(NodePath.dirname(output), { recursive: true });
    const temporary = `${output}.${process.pid}.tmp`;
    try {
      NodeChildProcess.execFileSync(
        "xcrun",
        [
          "clang",
          "-dynamiclib",
          "-fobjc-arc",
          "-Os",
          "-Wall",
          "-Werror",
          "-mmacosx-version-min=13.0",
          ...targets.flatMap((target) => ["-arch", target]),
          ...frameworks.flatMap((framework) => ["-framework", framework]),
          "-install_name",
          "@rpath/matter-permission-guide.dylib",
          source,
          "-o",
          temporary,
        ],
        { stdio: "inherit" },
      );
      NodeFS.renameSync(temporary, output);
    } catch (cause) {
      if (required) throw new Error("Building the permission guide failed.", { cause });
      console.warn("Skipping the permission guide (its build failed).");
    } finally {
      NodeFS.rmSync(temporary, { force: true });
    }
  }
}
