import { BRAND_ASSET_PATHS } from "../scripts/lib/brand-assets.ts";
import { interfaceFontFiles } from "../packages/client-runtime/src/matter/interfaceFont.ts";
import { BUILD_ENV } from "./build-env.mjs";

// Fork-only mobile config: Matter branding and free Apple ID ("Personal Team") signing, applied
// on top of upstream's app.config.ts so upstream merges stay a three-line conflict at most.

type AppVariant = "development" | "preview" | "production";
type Env = Record<string, string | undefined>;

// Structural stand-in for ExpoConfig: `expo` is a dependency of apps/mobile only, not of this folder.
interface MobileConfigShape {
  readonly plugins?: ReadonlyArray<unknown>;
  readonly ios?: { readonly entitlements?: object } & object;
  readonly android?: object;
  readonly web?: object;
  readonly updates?: object;
  readonly extra?: unknown;
}

const fromRepoRoot = (relativePath: string) => `../../${relativePath}`;

const MATTER_APP_ICON = fromRepoRoot(BRAND_ASSET_PATHS.nightlyIosIconPng);
const MATTER_IOS_ICON = fromRepoRoot("assets/matter/MatterDark.icon");
const MATTER_SPLASH_LIGHT = fromRepoRoot("assets/matter/splash-light.png");
const MATTER_SPLASH_DARK = fromRepoRoot("assets/matter/splash-dark.png");

const PERSONAL_TEAM_CAPABILITIES_PLUGIN = "./plugins/withoutIosPersonalTeamCapabilities.cjs";
const VOICE_ACTIVITY_PLUGIN = "./plugins/withVoiceLiveActivity.cjs";

const PERSONAL_TEAM_BUNDLE_IDENTIFIERS: Record<AppVariant, string> = {
  development: "com.current.antimatter.mobile.dev",
  preview: "com.current.antimatter.mobile.preview",
  production: "com.current.antimatter.mobile",
};

export function resolveMatterPersonalTeamBundleIdentifier(env: Env, appVariant: AppVariant) {
  return (
    env.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID?.trim() ||
    BUILD_ENV.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID?.trim() ||
    PERSONAL_TEAM_BUNDLE_IDENTIFIERS[appVariant]
  );
}

export function rebrandMatterMobileText(text: string): string {
  return text
    .replace(/\bT3(\s+)Connect\b/g, "Matter$1Connect")
    .replace(/\bT3(\s+)Code(?! for GitHub)/g, "Matter")
    .replace(/\bT3(\s+)Chat\b/g, "Matter$1Chat")
    .replace(/\bT3([’'])s\b/g, "Matter$1s")
    .replace(
      /\bT3(\s+)(Accounts?|accounts?|team|threads?|[Ss]erver|home|desktop|tools?)\b/g,
      "Matter$1$2",
    );
}

// The iOS app's Interface Font faces, embedded so text draws in them from the first frame.
function withInterfaceFonts(options: unknown) {
  const record = (options !== null && typeof options === "object" ? options : {}) as Record<
    string,
    unknown
  >;
  const ios = (record.ios !== null && typeof record.ios === "object" ? record.ios : {}) as Record<
    string,
    unknown
  >;
  const fonts = Array.isArray(ios.fonts) ? (ios.fonts as unknown[]) : [];
  return { ...record, ios: { ...ios, fonts: [...fonts, ...interfaceFontFiles()] } };
}

function rebrandDeep<T>(value: T): T {
  if (typeof value === "string") return rebrandMatterMobileText(value) as T;
  if (Array.isArray(value)) return value.map(rebrandDeep) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, rebrandDeep(entry)]),
    ) as T;
  }
  return value;
}

export function withMatterMobileConfig<Config extends MobileConfigShape>(
  config: Config,
  options: {
    readonly env: Env;
    readonly isIosPersonalTeamBuild: boolean;
    readonly iosBundleIdentifier: string;
  },
): Config {
  const { extra, ...rest } = config;
  const extraRecord = (extra !== null && typeof extra === "object" ? extra : {}) as Record<
    string,
    unknown
  >;
  const existingRelay = (
    extraRecord.relay !== null && typeof extraRecord.relay === "object" ? extraRecord.relay : {}
  ) as Record<string, unknown>;
  const existingClerk = (
    extraRecord.clerk !== null && typeof extraRecord.clerk === "object" ? extraRecord.clerk : {}
  ) as Record<string, unknown>;
  const existingEas = (
    extraRecord.eas !== null && typeof extraRecord.eas === "object" ? extraRecord.eas : {}
  ) as Record<string, unknown>;
  const existingObserve = (
    existingEas.observe !== null && typeof existingEas.observe === "object"
      ? existingEas.observe
      : {}
  ) as Record<string, unknown>;
  const relayUrl =
    (typeof existingRelay.url === "string" && existingRelay.url.trim()) ||
    BUILD_ENV.T3CODE_RELAY_URL ||
    null;
  const mergedExtra = {
    ...extraRecord,
    relay: {
      ...existingRelay,
      url: relayUrl,
    },
    clerk: {
      ...existingClerk,
      publishableKey:
        (typeof existingClerk.publishableKey === "string" && existingClerk.publishableKey.trim()) ||
        BUILD_ENV.T3CODE_CLERK_PUBLISHABLE_KEY ||
        null,
      jwtTemplate:
        (typeof existingClerk.jwtTemplate === "string" && existingClerk.jwtTemplate.trim()) ||
        BUILD_ENV.T3CODE_CLERK_JWT_TEMPLATE ||
        null,
    },
    observability: {
      tracesUrl: null,
      tracesDataset: null,
      tracesToken: null,
    },
    eas: {
      ...existingEas,
      observe: {
        ...existingObserve,
        endpointUrl: "https://observe.invalid",
      },
    },
  };
  const branded = { ...rebrandDeep(rest), extra: mergedExtra };

  // Voice Mode keeps listening and speaking with the screen locked; the composer takes photos.
  const audioPlugins = branded.plugins?.map((plugin) =>
    !Array.isArray(plugin)
      ? plugin
      : plugin[0] === "expo-audio"
        ? [
            plugin[0],
            { ...plugin[1], enableBackgroundPlayback: true, enableBackgroundRecording: true },
          ]
        : plugin[0] === "expo-font"
          ? [plugin[0], withInterfaceFonts(plugin[1])]
          : plugin[0] === "expo-camera"
            ? [
                plugin[0],
                {
                  ...plugin[1],
                  cameraPermission:
                    "Allow Matter to use your camera to scan pairing QR codes and capture photos and videos for your messages.",
                },
              ]
            : plugin[0] === "expo-splash-screen"
              ? [
                  plugin[0],
                  {
                    backgroundColor: "#ffffff",
                    image: MATTER_SPLASH_LIGHT,
                    imageWidth: 120,
                    resizeMode: "contain",
                    dark: {
                      backgroundColor: "#000000",
                      image: MATTER_SPLASH_DARK,
                    },
                  },
                ]
              : plugin,
  );
  // The Live Activity and widget extension. First in the list, its Xcode mod runs after every other
  // (expo-widgets' embed phase included). Every build includes it; `T3CODE_IOS_VOICE_ACTIVITY=0`
  // leaves it out for a Personal Team short of App IDs. The app-side sources stay in every build.
  const voicePlugins = [
    [VOICE_ACTIVITY_PLUGIN, { extension: options.env.T3CODE_IOS_VOICE_ACTIVITY !== "0" }],
    "./plugins/withMatterAppIcon.cjs",
    ...(audioPlugins ?? []),
  ];
  // Mods run in reverse plugin order. Upstream lists the capability stripper last, so it runs
  // before expo-notifications adds `aps-environment` and Personal Team signing fails; first in
  // the list it runs after every other entitlements mod.
  const plugins =
    options.isIosPersonalTeamBuild && voicePlugins.includes(PERSONAL_TEAM_CAPABILITIES_PLUGIN)
      ? [
          PERSONAL_TEAM_CAPABILITIES_PLUGIN,
          ...voicePlugins.filter((plugin) => plugin !== PERSONAL_TEAM_CAPABILITIES_PLUGIN),
        ]
      : voicePlugins;

  const { appleTeamId, associatedDomains, ...ios } = (branded.ios ?? {}) as Record<
    string,
    unknown
  > & {
    entitlements?: object;
  };
  const personalTeamId =
    options.env.T3CODE_IOS_APPLE_TEAM_ID?.trim() ||
    BUILD_ENV.T3CODE_IOS_APPLE_TEAM_ID?.trim() ||
    "";
  if (options.isIosPersonalTeamBuild && !personalTeamId) {
    throw new Error(
      "Set T3CODE_IOS_APPLE_TEAM_ID to your Apple Team ID (in the environment, .env.local, or ~/.antimatter/build.env) when T3CODE_IOS_PERSONAL_TEAM=1.",
    );
  }
  const infoPlist = (ios.infoPlist ?? {}) as Record<string, unknown>;

  return {
    ...branded,
    icon: MATTER_APP_ICON,
    plugins,
    ios: {
      ...ios,
      icon: MATTER_IOS_ICON,
      infoPlist: {
        ...infoPlist,
        // Either half of an iPhone Duo can rest on the table: with the top half down the device
        // is upside down, and the app must turn with it.
        UISupportedInterfaceOrientations: [
          ...((infoPlist.UISupportedInterfaceOrientations as ReadonlyArray<string> | undefined) ??
            []),
          "UIInterfaceOrientationPortraitUpsideDown",
        ],
        // On-device Apple Speech is Voice Mode's fallback when the server has no Deepgram key.
        NSSpeechRecognitionUsageDescription:
          "Allow Matter to transcribe your voice on this device when your server can't.",
      },
      entitlements: {
        ...ios.entitlements,
        "keychain-access-groups": [`$(AppIdentifierPrefix)${options.iosBundleIdentifier}`],
      },
      ...(options.isIosPersonalTeamBuild
        ? { appleTeamId: personalTeamId }
        : { appleTeamId, associatedDomains }),
    },
    android: { ...branded.android, icon: MATTER_APP_ICON },
    web: { ...branded.web, favicon: MATTER_APP_ICON },
    // Local Personal Team builds must never fetch upstream's OTA bundles.
    ...(options.isIosPersonalTeamBuild ? { updates: { ...branded.updates, enabled: false } } : {}),
  } as unknown as Config;
}
